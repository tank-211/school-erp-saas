import prisma from "../prisma/index.js";
import AppError from "../utils/AppError.js";



// Lead statuses the LEAD backend and UI use. The database does not constrain
// lead.follow_up_status (verified in Neon), so this list is the only guard.
// Covers the backend's words and the UI's filter words (new/qualified/converted/lost).
export const LEAD_STATUSES = [
  "new", "pending", "contacted", "interested", "qualified",
  "converted", "admitted", "inactive", "lost"
];
const allowedStatus = LEAD_STATUSES;

const resolveBranch = async (schoolId, branchId) => {
  if (!branchId) return null;
  if (!/^\d+$/.test(String(branchId))) throw new AppError("Invalid school branch",400);
  const rows = await prisma.$queryRaw`SELECT id FROM public.school_branch WHERE school_id = ${BigInt(schoolId)} AND id = ${BigInt(branchId)} AND active = true`;
  if (!rows.length) throw new AppError("School branch not found",400);
  return rows[0].id;
};

// Status words that mean the same stage (the UI and backend grew different
// vocabularies). Stats and the pipeline count them together.
export const STATUS_GROUPS = {
  new: ["new", "pending"],
  contacted: ["contacted"],
  qualified: ["interested", "qualified"],
  admitted: ["admitted", "converted"],
  lost: ["inactive", "lost", "not-interested"],
};

/* =========================
   CREATE LEAD
========================= */
 const createLeadService = async (data, userId) => {
  const first_name = data.studentFirstName?.trim();
  const last_name = data.studentLastName?.trim();
  const fatherName = data.fatherName || "Unknown";
  const phone = data.fatherPhone?.trim();

  if (!first_name || !last_name) {
    throw new AppError("Student name is required", 400);
  }

  if (!fatherName || !phone) {
    throw new AppError("Father details are required", 400);
  }

  const academicYear = await prisma.academic_year.findFirst({
    where: {
      school_id: BigInt(data.schoolId),
      OR: [{ status: "active" }, { is_active: true }],
    }
  });

  if (!academicYear) {
    throw new AppError("No active academic year found. An admin can set one in School Setup.", 400);
  }

  // The owner must be an active user of the same school
  let owner = String(userId);
  if (data.assignedTo !== undefined && data.assignedTo !== null && data.assignedTo !== "") {
    const user = /^\d+$/.test(String(data.assignedTo))
      ? await prisma.user.findFirst({
          where: { id: BigInt(data.assignedTo), school_id: BigInt(data.schoolId), status: "active" },
          select: { id: true },
        })
      : null;
    if (!user) {
      throw new AppError("Assigned counselor not found in this school", 400);
    }
    owner = String(user.id);
  }

  const branchId = await resolveBranch(data.schoolId, data.branchId);
  // Details without a column of their own go into the notes, so nothing typed is lost
  const details = [
    ["Father", [data.fatherName, data.fatherOccupation, data.fatherCompany].filter(Boolean).join(", ")],
    ["Mother", [data.motherName, data.motherOccupation, data.motherCompany].filter(Boolean).join(", ")],
    ["Mother phone", data.motherPhone],
    ["Mother email", data.motherEmail],
    ["Current school", data.currentSchool],
    ["Date of birth", data.dob ? String(data.dob).slice(0, 10) : ""],
    ["Gender", data.gender],
  ].filter(([, v]) => v && String(v).trim() && String(v).trim() !== "Unknown");
  const notes = [data.notes, details.map(([k, v]) => `${k}: ${v}`).join("\n")].filter(Boolean).join("\n\n") || null;

  const lead = await prisma.lead.create({
  data: {
      school: {
        connect: {
          id: BigInt(data.schoolId)
        }
      },

      academic_year: {
        connect: {
          id: academicYear.id
        }
      },

      branch_id: branchId,
      first_name: data.studentFirstName,
      last_name: data.studentLastName,
      phone: data.fatherPhone,
      email: data.fatherEmail,
      desired_class: data.grade,
      source: data.source,
      notes,
      follow_up_status:
        allowedStatus.includes(data.status) ? data.status : "pending",
      assigned_to: owner,
      created_by: String(userId)
    }
});

  // ✅ ONLY PLACE THIS EXISTS
  const settings = await prisma.settings.findFirst({
     where: { schoolId: Number(data.schoolId)} 
  });
  if (settings?.newLead) {
    await prisma.notification.create({
      
      data: {
        userId: Number(userId),
        schoolId: Number(data.schoolId),
        title: "New Lead Assigned",
        message: `Lead ${lead.first_name} ${lead.last_name} created`,
        isRead: false
      }
    });
  }

  await prisma.activity.create({
    data: {
      lead_id: lead.id,
      activity_type: "LEAD_CREATED",
      created_by: BigInt(userId)
    }
  });

  return lead;

};



/* =========================
   GET ALL LEADS
========================= */
 const getAllLeadsService = async (filters, schoolId) => {
  const { page = 1, limit = 6, status, source, counselor, date, search, grade, branchId } = filters;

  const where = { school_id: BigInt(schoolId) };

  if (status) {
    // Filter by the whole stage, e.g. "lost" also finds "inactive" leads
    const group = Object.values(STATUS_GROUPS).find((g) => g.includes(status));
    where.follow_up_status = group ? { in: group } : status;
  }
  if (branchId === "unassigned") where.branch_id = null;
  else if (branchId && /^\d+$/.test(String(branchId))) where.branch_id = BigInt(branchId);
  if (source) where.source = source;
  if (grade) where.desired_class = grade;
  if (counselor) where.assigned_to = counselor;
  if (date === "This Week") where.created_at = { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) };
  if (date === "This Month") where.created_at = { gte: new Date(new Date().setMonth(new Date().getMonth() - 1)) };

  if (search) {
    where.OR = [
      { first_name: { contains: search, mode: "insensitive" } },
      { last_name: { contains: search, mode: "insensitive" } },
      { phone: { contains: search } },
    ];
  }

  const skip = (page - 1) * limit;

  const total = await prisma.lead.count({ where });

  const leads = await prisma.lead.findMany({
    where,
    skip: Number(skip),
    take: Number(limit),
    orderBy: { created_at: "desc" },
  });

  return {
    leads,
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / limit),
    },
  };
};

/* =========================
   GET LEAD BY ID
========================= */
 const getLeadByIdService = async (id, schoolId) => {
  const lead = await prisma.lead.findFirst({
    where: { id: BigInt(id) ,
    school_id: BigInt(schoolId)
    }
  });

  if (!lead) {
    throw new AppError("Lead not found", 404);
  }

  return lead;
};

/* =========================
   UPDATE LEAD
========================= */
 const updateLeadService = async (id, data, schoolId, actorId) => {
  if (!/^\d+$/.test(String(id ?? ""))) throw new AppError("Invalid lead id", 400);
  const existingLead = await prisma.lead.findFirst({ where: { id: BigInt(id), school_id: BigInt(schoolId) } });
  if (!existingLead) throw new AppError("Lead not found", 404);
  const detailFields = {
    "Father": [data.fatherName, data.fatherOccupation, data.fatherCompany].some(v => v !== undefined) ? [data.fatherName, data.fatherOccupation, data.fatherCompany].filter(Boolean).join(", ") : undefined,
    "Mother": [data.motherName, data.motherOccupation, data.motherCompany].some(v => v !== undefined) ? [data.motherName, data.motherOccupation, data.motherCompany].filter(Boolean).join(", ") : undefined,
    "Mother phone": data.motherPhone,
    "Mother email": data.motherEmail,
    "Current school": data.currentSchool,
    "Date of birth": data.dob !== undefined ? (data.dob ? String(data.dob).slice(0, 10) : "") : undefined,
    "Gender": data.gender,
  };
  // Merge partial updates into the structured details stored in notes.
  // Omitted fields retain their existing values instead of being erased.
  const detailLabels = Object.keys(detailFields);
  const oldLines = String(existingLead.notes || "").split(/\r?\n/);
  const existingDetails = new Map();
  const freeTextLines = [];
  for (const line of oldLines) {
    const match = line.match(/^([^:]+):\s*(.*)$/);
    if (match && detailLabels.includes(match[1])) existingDetails.set(match[1], match[2]);
    else freeTextLines.push(line);
  }
  for (const [label, value] of Object.entries(detailFields)) {
    if (value !== undefined) {
      const normalized = String(value ?? "").trim();
      if (normalized) existingDetails.set(label, normalized);
      else existingDetails.delete(label);
    }
  }
  const notes = data.notes !== undefined
    ? String(data.notes || "").trim()
    : freeTextLines.join("\n").trim();
  const combinedNotes = [
    notes,
    ...detailLabels.filter((label) => existingDetails.has(label))
      .map((label) => `${label}: ${existingDetails.get(label)}`),
  ].filter(Boolean).join("\n\n") || null;
  let assignedTo = undefined;
  if (data.assignedTo !== undefined) {
    if (data.assignedTo === null || data.assignedTo === "") assignedTo = null;
    else {
      if (!/^\d+$/.test(String(data.assignedTo))) throw new AppError("Invalid counselor", 400);
      const assignee = await prisma.user.findFirst({
        where: { id: BigInt(data.assignedTo), school_id: BigInt(schoolId), status: "active" },
        select: { id: true },
      });
      if (!assignee) throw new AppError("Counselor not found in this school", 400);
      assignedTo = String(assignee.id);
    }
  }
  const branchId = data.branchId===undefined?undefined:await resolveBranch(schoolId,data.branchId);
  const updatedLead = await prisma.lead.update({ where: { id: existingLead.id }, data: {
    ...(branchId!==undefined && {branch_id:branchId}),
    ...(data.studentFirstName !== undefined && { first_name: data.studentFirstName.trim() }),
    ...(data.studentLastName !== undefined && { last_name: data.studentLastName.trim() }),
    ...(data.fatherPhone !== undefined && { phone: data.fatherPhone.trim() }),
    ...(data.fatherEmail !== undefined && { email: data.fatherEmail.trim() || null }),
    ...(data.grade !== undefined && { desired_class: data.grade.trim() || null }),
    ...(data.source !== undefined && { source: data.source || null }),
    ...(data.status !== undefined && { follow_up_status: data.status }),
    ...(data.assignedTo !== undefined && { assigned_to: assignedTo }),
    ...(data.notes !== undefined || Object.values(detailFields).some(v => v !== undefined) ? { notes: combinedNotes } : {}),
    updated_at: new Date(),
  }});
  await prisma.activity.create({ data: { lead_id: updatedLead.id, activity_type: "LEAD_UPDATED", created_by: /^\d+$/.test(String(actorId ?? "")) ? BigInt(actorId) : null } });
  return updatedLead;
};
/* =========================
   DELETE LEAD
========================= */
 const deleteLeadService = async (id, schoolId) => {
  const existingLead = await prisma.lead.findFirst({
    where: {
      id: BigInt(id),
      school_id: BigInt(schoolId)
    }
  });

  if (!existingLead) {
    throw new AppError("Lead not found", 404);
  }

  await prisma.lead.delete({
    where: { id: BigInt(id) },
  });

  return { message: "Lead deleted successfully" };
};

/* =========================
   BULK CREATE
========================= */
/* =========================
   BULK CREATE
   rows: [{ studentFirstName, studentLastName, fatherPhone, fatherEmail,
            grade, source, status }]
   Everything is created in the caller's school and its active academic year.
========================= */
const bulkCreateLeadsService = async (rows, schoolId, actorId) => {
  if (!rows.length) {
    return { count: 0 };
  }

  const sid = BigInt(schoolId);
  const academicYear = await prisma.academic_year.findFirst({
    where: { school_id: sid, OR: [{status:"active"},{is_active:true}] },
    select: { id: true },
  });

  if (!academicYear) {
    throw new AppError("No active academic year found for this school", 400);
  }

  const [users,branches] = await Promise.all([prisma.user.findMany({where:{school_id:sid,status:"active"},select:{id:true}}),prisma.$queryRaw`SELECT id,name FROM public.school_branch WHERE school_id=${sid} AND active=true`]);
  const userIds = new Set(users.map(u=>String(u.id)));
  const byName = new Map(branches.map(b=>[b.name.toLowerCase(),b.id]));
  const errors=[];
  const valid = rows.filter(row=>{
    if(row.assignedTo && !userIds.has(row.assignedTo)){errors.push({row:row.importRow,reason:"Counselor is not an active user in this school"});return false;}
    if(row.branchName && !byName.has(row.branchName.toLowerCase())){errors.push({row:row.importRow,reason:"Branch not found in this school"});return false;}
    return true;
  });
  const data = valid.map((row) => ({
    school_id: sid,
    academic_year_id: academicYear.id,
    first_name: row.studentFirstName,
    last_name: row.studentLastName || null,
    phone: row.fatherPhone,
    email: row.fatherEmail || null,
    desired_class: row.grade || null,
    source: row.source || "bulk_upload",
    follow_up_status: allowedStatus.includes(row.status) ? row.status : "new",
    branch_id: row.branchName ? byName.get(row.branchName.toLowerCase()) : null,
    assigned_to: row.assignedTo || String(actorId),
    notes: [row.notes, [["Father",[row.fatherName,row.fatherOccupation,row.fatherCompany].filter(Boolean).join(", ")],["Mother",[row.motherName,row.motherOccupation,row.motherCompany].filter(Boolean).join(", ")],["Mother phone",row.motherPhone],["Mother email",row.motherEmail],["Current school",row.currentSchool],["Date of birth",row.dob],["Gender",row.gender]].filter(([,v])=>v).map(([k,v])=>k+": "+v).join("\n")].filter(Boolean).join("\n\n") || null,
    created_by: String(actorId),
  }));

  const result = data.length ? await prisma.lead.createMany({data}) : {count:0};
  return {...result,errors};
};

 const getLeadStatsService = async (schoolId) => {
    const sid = BigInt(schoolId);

    const [total, pending, contacted, qualified, admitted, inactive] =
      await Promise.all([
        prisma.lead.count({
          where: {
            school_id: sid
          }
        }),

        prisma.lead.count({
          where: {
            school_id: sid,
            follow_up_status: { in: STATUS_GROUPS.new }
          }
        }),

        prisma.lead.count({
          where: {
            school_id: sid,
            follow_up_status: { in: STATUS_GROUPS.contacted }
          }
        }),

        prisma.lead.count({
          where: {
            school_id: sid,
            follow_up_status: { in: STATUS_GROUPS.qualified }
          }
        }),

        prisma.lead.count({
          where: {
            school_id: sid,
            follow_up_status: { in: STATUS_GROUPS.admitted }
          }
        }),

        prisma.lead.count({
          where: {
            school_id: sid,
            follow_up_status: { in: STATUS_GROUPS.lost }
          }
        })
      ]);

    return {
      total,
      pending,
      contacted,
      qualified,
      admitted,
      inactive
    };
  };

export const getLeadDetailsService = async (leadId, schoolId) => {
  return prisma.lead.findFirst({
    where: {
      id: BigInt(leadId),
      school_id: BigInt(schoolId),
    },
    include: {
      application: true,
      tasks: true,
      lead_activity: true,
    },
  });
};

export const assignLeadService = async (
  leadId,
  assigneeId,
  schoolId,
  actorId
) => {
  const isId = (v) => /^\d+$/.test(String(v ?? ""));
  if (!isId(leadId) || !isId(assigneeId)) {
    throw new AppError("Valid lead and assignee are required", 400);
  }

  const lead = await prisma.lead.findFirst({
    where: {
      id: BigInt(leadId),
      school_id: BigInt(schoolId)
    }
  });

  if (!lead) {
    throw new AppError("Lead not found", 404);
  }

  // Assignee must be an active user of the same school
  const user = await prisma.user.findFirst({
    where: {
      id: BigInt(assigneeId),
      school_id: BigInt(schoolId),
      status: "active"
    }
  });

  if (!user) {
    throw new AppError("User not found", 404);
  }

  const updatedLead = await prisma.lead.update({
    where: {
      id: lead.id
    },
    data: {
      assigned_to: String(user.id),
      updated_at: new Date()
    }
  });

  await prisma.activity.create({
    data: {
      lead_id: updatedLead.id,
      activity_type: "LEAD_ASSIGNED",
      notes: `Assigned to ${user.name}`,
      created_by: BigInt(actorId)
    }
  });

  return updatedLead;
};

export {
  createLeadService,
  getAllLeadsService,
  getLeadByIdService,
  updateLeadService,
  deleteLeadService,
  bulkCreateLeadsService,
  getLeadStatsService
};
