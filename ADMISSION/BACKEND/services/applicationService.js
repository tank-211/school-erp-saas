import path from 'path';
import { unlink } from 'fs/promises';
import prisma from '../src/lib/prisma.js';
import { assignAdmissionFees } from './admissionFeeService.js';
import { userError, asPublicError } from '../utils/publicError.js';
import {
  VALID_APPLICATION_DOCUMENT_TYPES,
  normalizeApplicationDocumentType,
  missingMandatoryDocuments,
  documentLabel,
} from '../utils/applicationDocumentTypes.js';

const APPLICATION_PHOTO_TYPES = ['student_photo', 'passport_photos'];
const APPLICATION_DOCUMENT_TYPES = VALID_APPLICATION_DOCUMENT_TYPES;
const APPLICATION_DOCUMENT_TYPES_SQL = VALID_APPLICATION_DOCUMENT_TYPES
  .map((documentType) => `'${documentType}'`)
  .join(',\n            ');

  const toPublicFilePath = (filePathOrName) => {
    if (!filePathOrName) {
      return null;
    }

    // Never store a signed link: drop any ?exp=&sig= query string
    const filePath = String(filePathOrName).split('?')[0];
    if (filePath.startsWith('/uploads/')) {
      return filePath;
    }

    return `/uploads/${path.basename(filePath)}`;
  };

const normalizeFileRecord = (record) => {
  if (!record) {
    return null;
  }

  if (typeof record === 'string') {
    const filePath = toPublicFilePath(record);
    return {
      file_name: path.basename(record),
      file_path: filePath,
      file_url: filePath,
      file_size: null,
      mime_type: null,
      created_at: null,
      updated_at: null,
    };
  }

  if (typeof record !== 'object') {
    return null;
  }

  const filePath = record.file_path || record.file_url || record.path || record.url || null;
  const publicPath = toPublicFilePath(filePath || record.file_name);

  return {
    ...record,
    file_name: record.file_name || record.name || (filePath ? path.basename(String(filePath)) : null),
    file_path: publicPath,
    file_url: publicPath,
    document_number: record.document_number || record.documentNumber || null,
  };
};

/**
 * Create a new application from lead
 * POST /api/applications
 */
export const createApplication = async (leadId, academicYearId, schoolId) => {
  try {
    if (!leadId || !academicYearId || !schoolId) {
      throw new Error(
        `Missing required fields: leadId=${leadId}, academicYearId=${academicYearId}, schoolId=${schoolId}`
      );
    }

    console.log(
      `📝 Creating application - Lead: ${leadId}, Year: ${academicYearId}, School: ${schoolId}`
    );

    const result = await prisma.$transaction(async (tx) => {
      // Serialize application creation/submission for this school + lead.
      // The partial unique index below remains the final cross-process guard.
      const lockKey = `application:${schoolId}:${leadId}`;
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;

      // Verify lead exists for this school
      const lead = await tx.lead.findFirst({
        where: {
          id: BigInt(leadId),
          school_id: BigInt(schoolId),
        },
        select: {
          id: true, branch_id:true,
        },
      });

      if (!lead) {
        throw new Error(`Lead with ID ${leadId} not found`);
      }

      // Prevent creating a new application when a submitted
      // application already exists for this lead.
      const submittedApplication = await tx.application.findFirst({
        where: {
          school_id: BigInt(schoolId),
          lead_id: BigInt(leadId),
          status: 'submitted',
        },
        select: {
          id: true,
        },
      });

      if (submittedApplication) {
        throw new Error(
          'A submitted application already exists for this lead'
        );
      }

      // The academic year must belong to the caller's school
      const academicYear = await tx.academic_year.findFirst({
        where: {
          id: BigInt(academicYearId),
          school_id: BigInt(schoolId),
        },
        select: {
          id: true,
        },
      });

      if (!academicYear) {
        throw new Error('Academic year not found for this school');
      }

      // Verify school exists
      const school = await tx.school.findUnique({
        where: {
          id: BigInt(schoolId),
        },
        select: {
          id: true,
        },
      });

      if (!school) {
        throw new Error(`School with ID ${schoolId} not found`);
      }

      // Generate unique application number
      const appNumber = `APP-${new Date().getFullYear()}-${Date.now()}`;

      // Create application
      const application = await tx.application.create({
        data: {
          school_id: BigInt(schoolId),
          lead_id: BigInt(leadId),
          branch_id: lead.branch_id,
          academic_year_id: BigInt(academicYearId),
          application_number: appNumber,
          current_step: 1,

          // Preserve the existing application's behavior.
          // Do NOT rely on Prisma's "draft" default here.
          status: 'in_progress',
        },
        select: {
          id: true,
          current_step: true,
          status: true,
          created_at: true,
        },
      });

      console.log(
        `✅ Application created with ID: ${application.id.toString()}`
      );

      return application;
    });

    return result;
  } catch (error) {
    console.error('❌ Error creating application:', error.message);
    throw new Error(`Failed to create application: ${error.message}`);
  }
};

export const createApplicationWithoutLead = async (academicYearId, schoolId) => {
  try {
    if (!academicYearId || !schoolId) {
      throw new Error(
        `Missing required fields: academicYearId=${academicYearId}, schoolId=${schoolId}`
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      const academicYear = await tx.academic_year.findFirst({
        where: {
          id: BigInt(academicYearId),
          school_id: BigInt(schoolId),
        },
        select: {
          id: true,
        },
      });

      if (!academicYear) {
        throw new Error(
          `Academic year with ID ${academicYearId} not found`
        );
      }

      const appNumber = `APP-${new Date().getFullYear()}-${Date.now()}`;

      return tx.application.create({
        data: {
          school_id: BigInt(schoolId),
          lead_id: null,
          academic_year_id: BigInt(academicYearId),
          application_number: appNumber,
          current_step: 1,
          status: 'in_progress',
        },
        select: {
          id: true,
          lead_id: true,
          current_step: true,
          status: true,
          created_at: true,
        },
      });
    });

    return result;
  } catch (error) {
    throw new Error(`Failed to create application: ${error.message}`);
  }
};

export const getApplicationCounts = async (schoolId) => {
  const where = {
    school_id: BigInt(schoolId),
  };

  const [
    total,
    submitted,
    under_review,
    approved,
    waitlisted,
    draft,
  ] = await Promise.all([
    prisma.application.count({
      where,
    }),

    prisma.application.count({
      where: {
        ...where,
        status: 'submitted',
      },
    }),

    prisma.application.count({
      where: {
        ...where,
        status: 'under_review',
      },
    }),

    prisma.application.count({
      where: {
        ...where,
        status: 'approved',
      },
    }),

    prisma.application.count({
      where: {
        ...where,
        status: 'waitlisted',
      },
    }),

    prisma.application.count({
      where: {
        ...where,
        status: {
          in: ['in_progress', 'draft'],
        },
      },
    }),
  ]);

  return {
    total,
    submitted,
    under_review,
    approved,
    waitlisted,
    draft,
  };
};

export const getDraftApplications = async (schoolId, branch) => {
  const applications = await prisma.application.findMany({
    where: {
      school_id: BigInt(schoolId),
      ...(branch==="unassigned"?{branch_id:null}:/^\d+$/.test(String(branch))?{branch_id:BigInt(branch)}:{}),
      status: {
        in: ['in_progress', 'draft'],
      },
    },
    orderBy: {
      updated_at: 'desc',
    },
    select: {
      id: true,
      current_step: true,
      updated_at: true,
      status: true,
      application_student_info: {
        select: {
          first_name: true,
          last_name: true,
        },
      },
    },
  });

  return applications.map((application) => ({
    id: application.id.toString(),
    student_name: [
      application.application_student_info?.first_name,
      application.application_student_info?.last_name,
    ]
      .filter(Boolean)
      .join(' '),
    current_step: application.current_step,
    updated_at: application.updated_at,
    status: application.status,
  }));
};

export const getApplications = async (schoolId, options = {}) => {
  const limit =
    Number.isInteger(options.limit) && options.limit > 0
      ? options.limit
      : 100;

  const offset =
    Number.isInteger(options.offset) && options.offset >= 0
      ? options.offset
      : 0;

  // Optional status filter, only for statuses the database allows
  const APPLICATION_STATUSES = ['draft', 'in_progress', 'documents_pending', 'submitted', 'under_review', 'approved', 'rejected', 'admission_started', 'admission_completed'];
  const statusFilter = APPLICATION_STATUSES.includes(options.status) ? { status: options.status } : {};

  const applications = await prisma.application.findMany({
    where: {
      school_id: BigInt(schoolId),
      ...(options.branch==="unassigned"?{branch_id:null}:/^\d+$/.test(String(options.branch))?{branch_id:BigInt(options.branch)}:{}),
      ...statusFilter,
    },
    orderBy: {
      updated_at: 'desc',
    },
    skip: offset,
    take: limit,
    select: {
      id: true,
      application_number: true,
      status: true,
      current_step: true,
      updated_at: true,
      submitted_at: true,

      application_student_info: {
        select: {
          first_name: true,
          last_name: true,
        },
      },

      application_parent_info: {
        select: {
          primary_contact_phone: true,
          father_phone: true,
        },
      },

      application_academic_info: {
        select: {
          desired_class: true,
        },
      },

      lead: {
        select: {
          first_name: true,
          last_name: true,
          desired_class: true,
          phone: true,
        },
      },
    },
  });

  return applications.map((application) => {
    const student = application.application_student_info;
    const parent = application.application_parent_info;
    const academic = application.application_academic_info;
    const lead = application.lead;

    return {
      id: application.id.toString(),
      application_number: application.application_number,
      status: application.status,
      current_step: application.current_step,
      updated_at: application.updated_at,
      submitted_at: application.submitted_at,

      student_name: [
        student?.first_name || lead?.first_name,
        student?.last_name || lead?.last_name,
      ]
        .filter(Boolean)
        .join(' '),

      grade:
        academic?.desired_class ||
        lead?.desired_class ||
        null,

      parent_contact:
        parent?.primary_contact_phone ||
        parent?.father_phone ||
        lead?.phone ||
        null,
    };
  });
};

export const searchApplications = async (schoolId, query, options = {}) => {
  const search = String(query || '').trim();

  if (!search) {
    return [];
  }

  const applications = await prisma.application.findMany({
    where: {
      school_id: BigInt(schoolId),
      ...(options.branch==="unassigned"?{branch_id:null}:/^\d+$/.test(String(options.branch))?{branch_id:BigInt(options.branch)}:{}),
      OR: [
        {
          application_number: {
            contains: search,
            mode: 'insensitive',
          },
        },
        {
          application_student_info: {
            is: {
              first_name: {
                contains: search,
                mode: 'insensitive',
              },
            },
          },
        },
        {
          application_student_info: {
            is: {
              last_name: {
                contains: search,
                mode: 'insensitive',
              },
            },
          },
        },
        {
          application_parent_info: {
            is: {
              primary_contact_phone: {
                contains: search,
                mode: 'insensitive',
              },
            },
          },
        },
        {
          lead: {
            is: {
              first_name: {
                contains: search,
                mode: 'insensitive',
              },
            },
          },
        },
        {
          lead: {
            is: {
              last_name: {
                contains: search,
                mode: 'insensitive',
              },
            },
          },
        },
        {
          lead: {
            is: {
              phone: {
                contains: search,
                mode: 'insensitive',
              },
            },
          },
        },
      ],
    },
    orderBy: {
      updated_at: 'desc',
    },
    take: 50,
    select: {
      id: true,
      application_number: true,
      status: true,
      current_step: true,
      updated_at: true,

      application_student_info: {
        select: {
          first_name: true,
          last_name: true,
        },
      },

      application_parent_info: {
        select: {
          primary_contact_phone: true,
        },
      },

      lead: {
        select: {
          first_name: true,
          last_name: true,
          phone: true,
        },
      },
    },
  });

  return applications.map((application) => ({
    id: application.id.toString(),
    application_number: application.application_number,
    status: application.status,
    current_step: application.current_step,
    updated_at: application.updated_at,

    student_name: [
      application.application_student_info?.first_name ||
        application.lead?.first_name,
      application.application_student_info?.last_name ||
        application.lead?.last_name,
    ]
      .filter(Boolean)
      .join(' '),

    phone:
      application.application_parent_info?.primary_contact_phone ||
      application.lead?.phone ||
      null,
  }));
};

export const getEligibleLeadsForApplication = async (schoolId) => {
  const leads = await prisma.lead.findMany({
    where: {
      school_id: BigInt(schoolId),
      application: {
        none: {},
      },
    },
    orderBy: {
      created_at: 'desc',
    },
  });

  return leads.map((lead) => ({
    ...lead,
    id: lead.id.toString(),
    school_id: lead.school_id?.toString(),
    academic_year_id: lead.academic_year_id?.toString(),
  }));
};

export const getApplicationByLeadId = async (leadId, schoolId) => {
  const application = await prisma.application.findFirst({
    where: {
      lead_id: BigInt(leadId),
      school_id: BigInt(schoolId),
    },
    select: {
      id: true,
      lead_id: true,
      application_number: true,
      status: true,
      current_step: true,
      created_at: true,
      submitted_at: true,
      updated_at: true,
    },
    orderBy: {
      created_at: "desc",
    },
  });

  if (!application) {
    return null;
  }

  return {
    ...application,
    id: application.id.toString(),
    lead_id: application.lead_id?.toString(),
  };
};

export const resumeApplication = async (schoolId, applicationId) => {
  const application = await prisma.application.findFirst({
    where: {
      id: BigInt(applicationId),
      school_id: BigInt(schoolId),
      status: 'in_progress',
    },
    select: {
      id: true,
      school_id: true,
      lead_id: true,
      academic_year_id: true,
      current_step: true,
      status: true,
      updated_at: true,
    },
  });

  if (!application) {
    throw new Error('Draft application not found');
  }

  return application;
};

/**
 * Get application progress
 * GET /api/applications/:id/progress
 */
export const getApplicationProgress = async (applicationId, schoolId) => {
  try {
    if (!applicationId) {
      throw new Error('Application ID is required');
    }

    if (!schoolId) {
      throw new Error('School ID is required');
    }

    const application = await prisma.application.findFirst({
      where: {
        id: BigInt(applicationId),
        school_id: BigInt(schoolId),
      },
      select: {
        id: true,
        current_step: true,
        status: true,
      },
    });

    if (!application) {
      throw new Error('Application not found');
    }

    const currentStep = Number(application.current_step || 1);

    return {
      id: application.id.toString(),
      current_step: currentStep,
      status: application.status,

      steps: {
        student_info: currentStep > 1 ? 'completed' : 'pending',
        parent_info: currentStep > 2 ? 'completed' : 'pending',
        academic_info: currentStep > 3 ? 'completed' : 'pending',
        photos: currentStep > 4 ? 'completed' : 'pending',
        documents: currentStep > 5 ? 'completed' : 'pending',
        review:
          ['submitted', 'under_review', 'approved', 'admission_completed']
            .includes(application.status)
            ? 'completed'
            : 'pending',
      },
    };
  } catch (error) {
    throw new Error(
      `Failed to get application progress: ${error.message}`
    );
  }
};


/**
 * Save student info (Step 1)
 * POST /api/applications/:id/student-info
 */
export const saveStudentInfo = async (applicationId, data, schoolId) => {
  const {general_register_no,branch_id,...info}=data;
  const gr=String(general_register_no||"").trim().toUpperCase();
  if(!gr||gr.length>50)throw new Error("General Register No. is required (maximum 50 characters)");
  try {
    const result = await prisma.$transaction(async (tx) => {
      const application = await tx.application.findFirst({
        where: {
          id: BigInt(applicationId), school_id:BigInt(schoolId),
        },
        select: {
          id: true, school_id:true, branch_id:true,
        },
      });

      if (!application) {
        throw new Error('Application not found');
      }
      const existingStudent=await tx.student.findFirst({where:{school_id:application.school_id,general_register_no:gr},select:{id:true}});
      if(existingStudent)throw new Error("General Register No. already exists for this school");
      let branch=application.branch_id;
      if(branch_id!==undefined){
        branch=branch_id?BigInt(branch_id):null;
        if(branch!==null){const rows=await tx.$queryRaw`SELECT id FROM public.school_branch WHERE school_id=${application.school_id} AND id=${branch} AND (active=true OR id=${application.branch_id})`;if(!rows.length)throw new Error("Branch not found in this school");}
      }
      // Convert HTML date input (YYYY-MM-DD)
      // into a JavaScript Date for Prisma DateTime.
      const normalizedData = {
        ...info,
        date_of_birth: data.date_of_birth
          ? new Date(`${data.date_of_birth}T00:00:00.000Z`)
          : null,
      };

      const studentInfo = await tx.application_student_info.upsert({
        where: {
          application_id: BigInt(applicationId),
        },

        create: {
          application_id: BigInt(applicationId),
          ...normalizedData,
        },

        update: {
          ...normalizedData,
          updated_at: new Date(),
        },
      });

      await tx.application.update({
        where: {
          id: BigInt(applicationId),
        },
        data: {
          current_step: 2,
          general_register_no:gr,
          branch_id:branch,
          updated_at: new Date(),
        },
      });

      return studentInfo;
    });

    return result;
  } catch (error) {
    if(error.code==="P2002")throw new Error("General Register No. already exists for this school");
    throw new Error(
      `Failed to save student information: ${error.message}`
    );
  }
};

/**
 * Save parent info (Step 2)
 * POST /api/applications/:id/parent-info
 */
export const saveParentInfo = async (applicationId, data) => {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const application = await tx.application.findUnique({
        where: {
          id: BigInt(applicationId),
        },
        select: {
          id: true,
        },
      });

      if (!application) {
        throw new Error('Application not found');
      }

      const parentInfo = await tx.application_parent_info.upsert({
        where: {
          application_id: BigInt(applicationId),
        },
        create: {
          application_id: BigInt(applicationId),
          ...data,
        },
        update: {
          ...data,
          updated_at: new Date(),
        },
      });

      await tx.application.update({
        where: {
          id: BigInt(applicationId),
        },
        data: {
          current_step: 3,
          updated_at: new Date(),
        },
      });

      return parentInfo;
    });

    return result;
  } catch (error) {
    throw new Error(
      `Failed to save parent information: ${error.message}`
    );
  }
};

/**
 * Save academic info (Step 3)
 * POST /api/applications/:id/academic-info
 */
/**
 * Save academic info (Step 3)
 * POST /api/applications/:id/academic-info
 */
export const saveAcademicInfo = async (applicationId, schoolId, data) => {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const application = await tx.application.findFirst({
        where: {
          id: BigInt(applicationId),
          school_id: BigInt(schoolId),
        },
        select: {
          id: true,
        },
      });

      if (!application) {
        throw new Error('Application not found');
      }

      if (!data?.desired_class || !String(data.desired_class).trim()) {
        throw new Error('desired_class is required');
      }

      const academicInfo = await tx.application_academic_info.upsert({
        where: {
          application_id: BigInt(applicationId),
        },

        create: {
          application_id: BigInt(applicationId),
          desired_class: String(data.desired_class).trim(),
          previous_school: data.previous_school ?? null,
          previous_class: data.previous_class ?? null,
          marks_percentage: data.marks_percentage ?? null,
          board_name: data.board_name ?? null,
          academic_year: data.academic_year ?? null,
          additional_qualifications:
            data.additional_qualifications ?? null,
          extracurricular_activities:
            data.extracurricular_activities ?? null,
          achievements: data.achievements ?? null,
        },

        update: {
          desired_class: String(data.desired_class).trim(),
          previous_school: data.previous_school ?? null,
          previous_class: data.previous_class ?? null,
          marks_percentage: data.marks_percentage ?? null,
          board_name: data.board_name ?? null,
          academic_year: data.academic_year ?? null,
          additional_qualifications:
            data.additional_qualifications ?? null,
          extracurricular_activities:
            data.extracurricular_activities ?? null,
          achievements: data.achievements ?? null,
          updated_at: new Date(),
        },
      });

      // The year chosen on this step is the year the student is admitted and
      // billed for: keep the application's own academic year in step with it.
      const applicationUpdate = { current_step: 4, updated_at: new Date() };
      const yearName = String(data.academic_year ?? '').trim();
      if (yearName) {
        const year = await tx.academic_year.findFirst({
          where: { school_id: BigInt(schoolId), year_name: yearName },
          select: { id: true },
        });
        if (year) applicationUpdate.academic_year_id = year.id;
      }

      await tx.application.update({
        where: {
          id: BigInt(applicationId),
        },
        data: applicationUpdate,
      });

      return academicInfo;
    });

    return result;
  } catch (error) {
    throw new Error(
      `Failed to save academic information: ${error.message}`
    );
  }
};

/**
 * Save documents (Step 5)
 * POST /api/applications/:id/documents
 */
export const saveDocuments = async (applicationId, data, uploadedBy = null) => {
  try {
    const applicationIdBigInt = BigInt(applicationId);

    const application = await prisma.application.findUnique({
      where: {
        id: applicationIdBigInt,
      },
      select: {
        id: true,
      },
    });

    if (!application) {
      throw new Error('Application not found');
    }

    const photos = data?.photos || {};
    const documents = data?.documents || {};

    const records = [];

    const addDocument = (documentType, value) => {
      if (!value) return;

      const record = normalizeFileRecord(value);

      if (!record) return;

      // Nothing given for this document: neither a file nor a number
      if (!record.file_name && !record.file_path && !record.document_number) return;

      records.push({
        document_type: normalizeApplicationDocumentType(documentType).normalized,
        file_name: record.file_name || null,
        file_path: record.file_path || null,
        document_number: record.document_number || null,
        file_size:
          record.file_size !== undefined && record.file_size !== null
            ? Number(record.file_size)
            : null,
        mime_type: record.mime_type || null,
      });
    };

    // Photos are stored in application_documents as document types.
    addDocument(
      'student_photo',
      photos.student_photo || photos.studentPhoto
    );

    addDocument(
      'passport_photos',
      photos.passport_photos || photos.passportPhotos
    );

    // Regular application documents.
    for (const [documentType, value] of Object.entries(documents)) {
      addDocument(documentType, value);
    }

    const result = await prisma.$transaction(async (tx) => {
      for (const record of records) {
        await tx.application_documents.upsert({
          where: {
            application_id_document_type: {
              application_id: applicationIdBigInt,
              document_type: record.document_type,
            },
          },
          create: {
            application_id: applicationIdBigInt,
            document_type: record.document_type,
            file_name: record.file_name,
            file_path: record.file_path,
            document_number: record.document_number,
            file_size: record.file_size,
            mime_type: record.mime_type,
            uploaded_by:
              uploadedBy !== null && uploadedBy !== undefined
                ? BigInt(uploadedBy)
                : null,
            verification_status: 'pending',
          },
          update: {
            // A number entered without a new file keeps the file already saved
            ...(record.file_path || record.file_name
              ? {
                  file_name: record.file_name,
                  file_path: record.file_path,
                  file_size: record.file_size,
                  mime_type: record.mime_type,
                }
              : {}),
            document_number: record.document_number,
            uploaded_by:
              uploadedBy !== null && uploadedBy !== undefined
                ? BigInt(uploadedBy)
                : null,
            verification_status: 'pending',
            rejection_reason: null,
            verified_by: null,
            verified_at: null,
            updated_at: new Date(),
          },
        });
      }

      await tx.application.update({
        where: {
          id: applicationIdBigInt,
        },
        data: {
          current_step: 5,
          updated_at: new Date(),
        },
      });

      return tx.application_documents.findMany({
        where: {
          application_id: applicationIdBigInt,
        },
        orderBy: {
          created_at: 'desc',
        },
      });
    });

    return result;
  } catch (error) {
    throw new Error(
      `Failed to save documents: ${error.message}`
    );
  }
};

/**
 * Submit application (Step 6)
 * POST /api/applications/:id/submit
 */
export const submitApplication = async (applicationId) => {
  try {
    const id = BigInt(applicationId);

    const result = await prisma.$transaction(async (tx) => {
      const application = await tx.application.findUnique({
        where: {
          id,
        },
        select: {
          id: true,
          school_id: true,
          lead_id: true,
          general_register_no:true,
          status: true,
        },
      });

      if (!application) {
        throw new Error('Application not found');
      }

      if(!application.general_register_no)throw userError("General Register No. is required. Complete Student Information first.");
      // A lead may have drafts, but only one application per school/lead may
      // be submitted. Serialize this transition to avoid concurrent submits.
      if (application.lead_id !== null) {
        const lockKey = `application:${application.school_id}:${application.lead_id}`;
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
        const alreadySubmitted = await tx.application.findFirst({
          where: {
            school_id: application.school_id,
            lead_id: application.lead_id,
            status: 'submitted',
            id: { not: id },
          },
          select: { id: true },
        });
        if (alreadySubmitted) {
          throw userError('A submitted application already exists for this lead.');
        }
      }

      if (application.status !== 'in_progress' && application.status !== 'draft') {
        throw userError(
          `This application is already ${String(application.status).replace(/_/g, ' ')} and cannot be submitted again.`
        );
      }

      // All documents are compulsory: nothing is submitted without them
      const savedDocuments = await tx.application_documents.findMany({
        where: { application_id: id },
        select: { document_type: true, file_name: true, file_path: true, document_number: true },
      });
      const missingDocs = missingMandatoryDocuments(savedDocuments);
      if (missingDocs.length > 0) {
        throw userError(
          `These documents are still missing: ${missingDocs.map(documentLabel).join(', ')}. Add a file or the document number for each on the Documents step.`
        );
      }
      if (!savedDocuments.some((d) => d.document_type === 'student_photo' && (d.file_path || d.file_name))) {
        throw userError('The student photo is missing. Add it on the Photos step.');
      }

      const updatedApplication = await tx.application.update({
        where: {
          id,
        },
        data: {
          status: 'submitted',
          submitted_at: new Date(),
          current_step: 6,
          updated_at: new Date(),
        },
        select: {
          id: true,
          application_number: true,
          status: true,
          current_step: true,
          submitted_at: true,
          updated_at: true,
        },
      });

      return updatedApplication;
    });

    return result;
  } catch (error) {
    if (error?.isUserError) throw error;
    throw new Error(
      `Failed to submit application: ${error.message}`
    );
  }
};

export const moveApplicationToReview = async (applicationId, schoolId) => {
  try {
    const id = BigInt(applicationId);

    const application = await prisma.application.findFirst({
      where: {
        id,
        school_id: BigInt(schoolId),
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (!application) {
      throw new Error("Application not found");
    }

    if (application.status !== "submitted") {
      throw new Error(
        `Application cannot move to review from status: ${application.status}`
      );
    }

    const updatedApplication = await prisma.application.update({
      where: {
        id,
      },
      data: {
        status: "under_review",
        updated_at: new Date(),
      },
      select: {
        id: true,
        application_number: true,
        status: true,
        updated_at: true,
      },
    });

    return updatedApplication;
  } catch (error) {
    throw new Error(
      `Failed to move application to review: ${error.message}`
    );
  }
};

/**
 * Get application details for prefill
 */
export const getApplicationDetails = async (applicationId, schoolId) => {
  try {
    const id = BigInt(applicationId);

    const application = await prisma.application.findFirst({
      where: {
        id,
        ...(schoolId ? { school_id: BigInt(schoolId) } : {}),
      },
      select: {
        id: true,
        school_id: true,
        branch_id:true, general_register_no:true,
        academic_year_id: true,
        lead_id: true,
        application_number: true,
        status: true,
        current_step: true,
        assigned_to: true,
        rejection_reason: true,
        created_at: true,
        updated_at: true,
        submitted_at: true,

        academic_year: {
          select: {
            year_name: true,
          },
        },

        app_user: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },

        lead: {
          select: {
            first_name: true,
            last_name: true,
            email: true,
            phone: true,
            desired_class: true,
          },
        },

        application_student_info: true,
        application_parent_info: true,
        application_academic_info: true,

        application_documents: {
          orderBy: [
            { created_at: 'desc' },
            { id: 'desc' },
          ],
        },
      },
    });

    if (!application) {
      throw new Error('Application not found');
    }

    const documents = application.application_documents || [];

    const photoMap = {};
    const documentMap = {};

    for (const document of documents) {
      const normalized = normalizeFileRecord(document);

      if (!normalized) continue;

      if (APPLICATION_PHOTO_TYPES.includes(document.document_type)) {
        photoMap[document.document_type] = normalized;
      } else {
        documentMap[document.document_type] = normalized;
      }
    }

    return {
      application: {
        ...application,

        id: application.id?.toString(),
        school_id: application.school_id?.toString(),
        branch_id: application.branch_id?.toString() || null,
        academic_year_id: application.academic_year_id?.toString(),
        lead_id: application.lead_id?.toString(),
        assigned_to: application.assigned_to?.toString(),

        academic_year_name:
          application.academic_year?.year_name || null,

        lead_first_name:
          application.lead?.first_name || null,

        lead_last_name:
          application.lead?.last_name || null,

        lead_email:
          application.lead?.email || null,

        lead_phone:
          application.lead?.phone || null,

        lead_desired_class:
          application.lead?.desired_class || null,
      },

      student_info: application.application_student_info || {},
      parent_info: application.application_parent_info || {},
      academic_info: application.application_academic_info || {},
      photos: photoMap,
      documents: documentMap,
    };
  } catch (error) {
    throw new Error(`Failed to get application details: ${error.message}`);
  }
};

const STEP_ORDER = ['student', 'parent', 'academic', 'documents', 'review'];



const getDefaultClassAndSection = async (schoolId) => {
  const schoolClass = await prisma.school_class.findFirst({
    where: {
      school_id: BigInt(schoolId),
    },
    orderBy: {
      class_numeric_value: 'asc',
    },
    select: {
      id: true,
    },
  });

  if (!schoolClass) {
    throw new Error('No classes configured for this school');
  }

  const section = await prisma.section.findFirst({
    where: {
      class_id: schoolClass.id,
    },
    orderBy: {
      section_name: 'asc',
    },
    select: {
      id: true,
    },
  });

  if (!section) {
    throw new Error('No sections configured for default class');
  }

  return {
    classId: schoolClass.id,
    sectionId: section.id,
  };
};

export const startAdmissionApplication = async (schoolId, payload = {}) => {
  try {
    const { lead_id, academic_year_id } = payload;

    if (!schoolId || !lead_id || !academic_year_id) {
      throw new Error(
        'school_id, lead_id and academic_year_id are required'
      );
    }

    const schoolIdBigInt = BigInt(schoolId);
    const leadIdBigInt = BigInt(lead_id);
    const academicYearIdBigInt = BigInt(academic_year_id);

    const result = await prisma.$transaction(async (tx) => {
      // Check if an application already exists for this lead
      const existingApplication = await tx.application.findFirst({
        where: {
          school_id: schoolIdBigInt,
          lead_id: leadIdBigInt,
          status: {
            in: ['in_progress', 'draft'],
          },
        },
        orderBy: {
          id: 'desc',
        },
        select: {
          id: true,
          current_step: true,
          status: true,
        },
      });

      if (existingApplication) {
        return {
          application_id: existingApplication.id,
          current_step: existingApplication.current_step || 1,
          status: existingApplication.status || 'in_progress',
          resumed: true,
        };
      }

      // Verify lead belongs to this school
      const lead = await tx.lead.findFirst({
        where: {
          id: leadIdBigInt,
          school_id: schoolIdBigInt,
        },
        select: {
          id: true,
          first_name: true,
          last_name: true,
          phone: true,
          email: true,
          desired_class: true,
        },
      });

      if (!lead) {
        throw new Error('Lead not found for this school');
      }

      // Verify academic year
      const academicYear = await tx.academic_year.findFirst({
        where: {
          id: academicYearIdBigInt,
          school_id: schoolIdBigInt,
        },
        select: {
          id: true,
        },
      });

      if (!academicYear) {
        throw new Error('Academic year not found for this school');
      }

      // Create application
      const applicationNumber =
        `APP-${new Date().getFullYear()}-${Date.now()}`;

      const application = await tx.application.create({
        data: {
          school_id: schoolIdBigInt,
          lead_id: leadIdBigInt,
          academic_year_id: academicYearIdBigInt,
          application_number: applicationNumber,
          current_step: 1,
          status: 'in_progress',
        },
        select: {
          id: true,
          current_step: true,
          status: true,
        },
      });

      return {
        application_id: application.id.toString(),
        current_step: application.current_step,
        status: application.status,
        resumed: false,
      };
    });

    return result;
  } catch (error) {
    throw new Error(
      `Failed to start admission application: ${error.message}`
    );
  }
};

export const startAdmissionFromApprovedApplication = async (
  applicationId,
  schoolId,
  createdBy = null
) => {
  try {
    const applicationIdBigInt = BigInt(applicationId);
    const schoolIdBigInt = BigInt(schoolId);

    return await prisma.$transaction(async (tx) => {
      // Serialize the application-to-admission handoff. Without this lock, two
      // concurrent requests can both observe no admission and create duplicate
      // students/admissions for the same approved application.
      const lockKey = `admission:${schoolIdBigInt}:${applicationIdBigInt}`;
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;

      // 1. Find the approved application
      const application = await tx.application.findFirst({
        where: {
          id: applicationIdBigInt,
          school_id: schoolIdBigInt,
        },
        include: {
          application_student_info: true,
          application_parent_info: true,
          application_academic_info: true,
          application_documents: true,
          lead: true,
          academic_year: true,
        },
      });

      if (!application) {
        throw userError('Application not found');
      }

      // 3. Prevent duplicate admission
      const existingAdmission = await tx.admission.findFirst({
        where: {
          application_id: applicationIdBigInt,
          school_id: schoolIdBigInt,
        },
        select: {
          id: true,
          student_id: true,
          status: true,
        },
      });

      if (existingAdmission) {
        // Existing admission may have been created before
        // application documents were copied into admission documents.
        // Sync any missing application documents now.

        const applicationDocuments =
          application.application_documents || [];

        for (const document of applicationDocuments) {
          if (!document?.document_type) continue;

          const normalizedType =
            normalizeApplicationDocumentType(
              document.document_type
            ).normalized;

          const existingDocument =
            await tx.documents.findFirst({
              where: {
                admission_id: existingAdmission.id,
                document_type: normalizedType,
              },
            });

          if (!existingDocument) {
            await tx.documents.create({
              data: {
                admission_id: existingAdmission.id,
                document_type: normalizedType,
                file_name: document.file_name || 'document',
                file_path: document.file_path || '',
                document_number:
                  document.document_number || null,
                file_size:
                  document.file_size !== null &&
                  document.file_size !== undefined
                    ? Number(document.file_size)
                    : null,
                mime_type: document.mime_type || null,
                uploaded_by:
                  document.uploaded_by !== null &&
                  document.uploaded_by !== undefined
                    ? String(document.uploaded_by)
                    : null,
                upload_date: new Date(),
                created_at: new Date(),
                updated_at: new Date(),
              },
            });
          }
        }

        return {
          application_id: application.id.toString(),
          admission_id: existingAdmission.id.toString(),
          student_id: existingAdmission.student_id.toString(),
          status: 'admission_started',
          resumed: true,
        };
      }

      // 2. A new admission needs an approved application (an admission that
      // already exists was returned above, so "Continue admission" works).
      if (application.status !== 'approved') {
        throw userError(
          `Admission can only be started for an approved application. This one is "${String(application.status).replace(/_/g, ' ')}".`
        );
      }

      // 4. Get student information from the application
      const studentInfo = application.application_student_info;

      if (!studentInfo) {
        throw userError(
          'Student information is missing from the application'
        );
      }

      if (!studentInfo.first_name) {
        throw userError('Student first name is required');
      }

      // 5. Get academic information
      const academicInfo = application.application_academic_info;

      if (!academicInfo?.desired_class) {
        throw userError(
          'Desired class is required before starting admission'
        );
      }

      // 6. Find the class
      const desiredClassValue = String(
        academicInfo.desired_class ?? ""
      ).trim();

      const numericClassValue = Number(desiredClassValue);

      const classConditions = [
        {
          class_name: desiredClassValue,
        },
      ];

      if (Number.isFinite(numericClassValue)) {
        classConditions.push({
          class_numeric_value: numericClassValue,
        });
      }

      const schoolClass = await tx.school_class.findFirst({
        where: {
          school_id: schoolIdBigInt,
          OR: classConditions,
        },
        orderBy: {
          class_numeric_value: 'asc',
        },
      });

      if (!schoolClass) {
        throw userError(
          `Class "${academicInfo.desired_class}" not found for this school`
        );
      }

      // 7. Find a section for that class
      const section = await tx.section.findFirst({
        where: {
          school_id: schoolIdBigInt,
          class_id: schoolClass.id,
        },
        orderBy: {
          section_name: 'asc',
        },
      });

      if (!section) {
        throw userError(
          `No section configured for class "${schoolClass.class_name}"`
        );
      }

      // 8. Generate a unique student admission number
      const admissionNumber =
        `STU-${new Date().getFullYear()}-${Date.now()}`;

      // student.email and student.aadhar_number are unique in the database.
      // An Aadhaar number that is already used is a real conflict. An email that
      // is already used is normally the parents' address shared by a sibling:
      // it stays on the parent record and is left off this student.
      const studentAadhar = String(studentInfo.aadhar_number || '').trim() || null;
      let studentEmail = String(studentInfo.email || '').trim() || null;

      if (studentAadhar) {
        const aadharOwner = await tx.student.findFirst({
          where: { aadhar_number: studentAadhar },
          select: { id: true },
        });
        if (aadharOwner) {
          throw userError(
            'This Aadhaar number is already recorded for another student. Check the number on the application, then start the admission again.'
          );
        }
      }

      let emailNote = null;
      if (studentEmail) {
        const emailOwner = await tx.student.findFirst({
          where: { email: studentEmail },
          select: { id: true },
        });
        if (emailOwner) {
          emailNote = `The email ${studentEmail} is already used by another student, so it was saved on the parent record only.`;
          studentEmail = null;
        }
      }

      // 9. Create the student
      const student = await tx.student.create({
        data: {
          school_id: schoolIdBigInt,
          admission_number: admissionNumber,
          branch_id: application.branch_id,
          general_register_no: application.general_register_no,
          first_name: studentInfo.first_name,
          middle_name: studentInfo.middle_name || null,
          last_name: studentInfo.last_name || null,
          date_of_birth: studentInfo.date_of_birth
            ? new Date(studentInfo.date_of_birth)
            : null,
          gender: studentInfo.gender || null,
          blood_group: studentInfo.blood_group || null,
          aadhar_number: studentAadhar,
          phone: studentInfo.phone || null,
          email: studentEmail,
          status: 'active',
        },
      });

      // 10. Create parent record if parent information exists
      const parentInfo = application.application_parent_info;

      if (parentInfo) {
        await tx.parent_detail.create({
          data: {
            school_id: schoolIdBigInt,
            student_id: student.id,
            relation:
              parentInfo.primary_contact_relation ||
              'Father',
            first_name:
              parentInfo.father_name ||
              parentInfo.primary_contact_person ||
              'Parent',
            last_name: null,
            phone:
              parentInfo.primary_contact_phone ||
              parentInfo.father_phone ||
              parentInfo.mother_phone ||
              studentInfo.phone ||
              '',
            email:
              parentInfo.father_email ||
              parentInfo.mother_email ||
              studentInfo.email ||
              null,
            occupation:
              parentInfo.father_occupation || null,
            address: parentInfo.address || null,
            city: parentInfo.city || null,
            income_range:
              parentInfo.income_range || null,
          },
        });
      }

      // 11. Create admission linked to the application
      const admission = await tx.admission.create({
        data: {
          // Not complete until the admission form is confirmed
          is_completed: false,
          school_id: schoolIdBigInt,
          student_id: student.id,
          lead_id: application.lead_id || null,
          academic_year_id: application.academic_year_id,
          class_id: schoolClass.id,
          section_id: section.id,
          admission_date: new Date(),
          status: 'in_progress',
          admission_type: 'new',
          previous_school:
            academicInfo.previous_school || null,
          created_by:
            createdBy !== null && createdBy !== undefined
              ? String(createdBy)
              : null,
          application_id: application.id,
        },
      });

      // Copy application documents into the admission documents table.
      // Admission completion validates documents using admission_id.
      const applicationDocuments = application.application_documents || [];

      for (const document of applicationDocuments) {
        if (!document?.document_type) continue;

        const normalizedType =
          normalizeApplicationDocumentType(
            document.document_type
          ).normalized;

        await tx.documents.create({
          data: {
            admission_id: admission.id,
            document_type: normalizedType,
            file_name: document.file_name || 'document',
            file_path: document.file_path || '',
            document_number: document.document_number || null,
            file_size:
              document.file_size !== null &&
              document.file_size !== undefined
                ? Number(document.file_size)
                : null,
            mime_type: document.mime_type || null,
            uploaded_by:
              document.uploaded_by !== null &&
              document.uploaded_by !== undefined
                ? String(document.uploaded_by)
                : null,
            upload_date: new Date(),
            created_at: new Date(),
            updated_at: new Date(),
          },
        });
      }

      // 12. Create admission progress
      await tx.application_progress.create({
        data: {
          admission_id: admission.id,
          student_info_status: 'completed',
          parent_info_status: parentInfo
            ? 'completed'
            : 'pending',
          academic_details_status: academicInfo
            ? 'completed'
            : 'pending',
          photos_status: 'pending',
          documents_status: 'pending',
          review_status: 'pending',
        },
      });

      // 13. Update application status
      await tx.application.update({
        where: {
          id: application.id,
        },
        data: {
          status: 'admission_started',
          updated_at: new Date(),
        },
      });

            return {
                application_id: application.id.toString(),
                admission_id: admission.id.toString(),
                student_id: student.id.toString(),
                status: 'admission_started',
                resumed: false,
                note: emailNote,
              };
            },
            {
              maxWait: 10000,
              timeout: 120000,
            }
          );
  } catch (error) {
    throw asPublicError(error, 'Could not start the admission');
  }
};

export const saveAdmissionStep = async (schoolId, payload = {}) => {
  const rawAdmissionId = payload.admission_id ?? payload.application_id;
  const admissionId = BigInt(rawAdmissionId);
  const { step, data = {} } = payload;

  try {
    if (!schoolId) {
      throw new Error('Valid school_id is required');
    }

    if (admissionId <= 0n) {
      throw new Error('Valid admission_id is required');
    }

    if (!step || !STEP_ORDER.includes(step)) {
      throw new Error('Valid step is required');
    }

    const schoolIdBigInt = BigInt(schoolId);

    return await prisma.$transaction( async (tx) => {
      const admission = await tx.admission.findFirst({
        where: {
          id: admissionId,
          school_id: schoolIdBigInt,
        },
        select: {
          id: true,
          student_id: true,
          application_id: true,
          section_id: true,
          is_completed: true,
        },
      });

      if (!admission) {
        throw new Error('Admission not found');
      }

      const studentId = admission.student_id;
      const linkedApplicationId = admission.application_id;

      // STEP 1 — Student
      if (step === 'student') {
        if (!studentId) {
          throw new Error('Student not found for admission');
        }

        // student.email is unique in the database: say so instead of failing
        const newEmail = String(data.email || data.student_email || '').trim();
        if (newEmail) {
          const emailOwner = await tx.student.findFirst({
            where: { email: newEmail, NOT: { id: studentId } },
            select: { id: true },
          });
          if (emailOwner) {
            throw userError(
              'This email is already used by another student. Use a different email for the student, or leave it empty (the parent email is saved in the Parent step).'
            );
          }
        }

        await tx.student.update({
          where: {
            id: studentId,
          },
          data: {
            first_name: data.first_name || undefined,
            last_name: data.last_name || undefined,
            date_of_birth:
              data.date_of_birth || data.dob
                ? new Date(data.date_of_birth || data.dob)
                : undefined,
            gender: data.gender || undefined,
            phone:
              data.phone || data.student_phone || undefined,
            email:
              data.email || data.student_email || undefined,
            updated_at: new Date(),
          },
        });
      }
        // STEP 2 — Parent
      if (step === 'parent') {
        if (!studentId) {
          throw new Error('Student not found for admission');
        }

        const parentData = {
          relation:
            data.primary_contact_relation || 'Father',

          first_name:
            data.father_name ||
            data.fatherName ||
            data.primary_contact_person ||
            'Parent',

          last_name: null,

          phone:
            data.primary_contact_phone ||
            data.father_phone ||
            data.fatherPhone ||
            null,

          email:
            data.father_email ||
            data.fatherEmail ||
            null,

          occupation:
            data.father_occupation ||
            data.fatherOccupation ||
            null,

          address: data.address || null,
          city: data.city || null,

          income_range:
            data.income_range ||
            data.incomeRange ||
            null,

          updated_at: new Date(),
        };

        if (!parentData.phone) {
          throw userError('Enter a phone number for the parent or guardian.');
        }

        // parent_detail is linked to student, not admission.
        // student_id is not unique, so find the existing record first.
        const existingParent = await tx.parent_detail.findFirst({
          where: {
            student_id: studentId,
            school_id: schoolIdBigInt,
          },
          orderBy: {
            id: 'asc',
          },
        });
        if (existingParent) {
          await tx.parent_detail.update({
            where: {
              id: existingParent.id,
            },
            data: parentData,
          });
        } else {
          await tx.parent_detail.create({
            data: {
              school_id: schoolIdBigInt,
              student_id: studentId,
              ...parentData,
            },
          });
        }
      }

      // STEP 3 — Academic
      if (step === 'academic') {
        const targetApplicationId =
          data.application_id || linkedApplicationId;

        if (!targetApplicationId) {
          throw new Error('application_id is required for academic step');
        }

        const applicationIdBigInt = BigInt(targetApplicationId);

        const application = await tx.application.findFirst({
          where: {
            id: applicationIdBigInt,
            school_id: schoolIdBigInt,
          },
          select: {
            id: true,
          },
        });

        if (!application) {
          throw new Error('Application not found');
        }

        await tx.application_academic_info.upsert({
          where: {
            application_id: applicationIdBigInt,
          },
          create: {
            application_id: applicationIdBigInt,
            school_id: schoolIdBigInt,
            desired_class: data.desired_class,
            previous_school:
              data.previous_school || null,
            previous_class:
              data.previous_class || null,
            marks_percentage:
              data.marks_percentage ?? null,
            board_name:
              data.board_name || null,
            academic_year:
              data.academic_year || null,
            additional_qualifications:
              data.additional_qualifications || null,
            extracurricular_activities:
              data.extracurricular_activities || null,
            achievements:
              data.achievements || null,
          },
          update: {
            desired_class: data.desired_class,
            previous_school:
              data.previous_school || null,
            previous_class:
              data.previous_class || null,
            marks_percentage:
              data.marks_percentage ?? null,
            board_name:
              data.board_name || null,
            academic_year:
              data.academic_year || null,
            additional_qualifications:
              data.additional_qualifications || null,
            extracurricular_activities:
              data.extracurricular_activities || null,
            achievements:
              data.achievements || null,
            updated_at: new Date(),
          },
        });

        await tx.application.update({
          where: {
            id: applicationIdBigInt,
          },
          data: {
            current_step: 4,
            updated_at: new Date(),
          },
        });

        // Keep the admission itself in step: its class decides the fees it is
        // billed on completion. Only before completion, and only for a class
        // that exists in School Setup (matched by exact name).
        if (!admission.is_completed) {
          const admissionUpdate = {};
          if (data.admission_type) {
            admissionUpdate.admission_type = String(data.admission_type).slice(0, 50);
          }
          const schoolClass = data.desired_class
            ? await tx.school_class.findFirst({
                where: { school_id: schoolIdBigInt, class_name: String(data.desired_class).trim() },
                select: { id: true, section: { select: { id: true }, orderBy: { section_name: 'asc' } } },
              })
            : null;
          if (schoolClass) {
            admissionUpdate.class_id = schoolClass.id;
            const sectionIds = (schoolClass.section || []).map((sec) => String(sec.id));
            if (sectionIds.length && !sectionIds.includes(String(admission.section_id))) {
              // The old section belongs to another class: use this class's first section
              admissionUpdate.section_id = BigInt(sectionIds[0]);
            }
          }
          if (Object.keys(admissionUpdate).length) {
            await tx.admission.update({
              where: { id: admission.id },
              data: { ...admissionUpdate, updated_at: new Date() },
            });
          }
        }
      }

      // STEP 4 — Documents
      if (step === 'documents') {
        const photos = data.photos || {};
        const docs = data.documents || {};

        const documentRecords = [];

        const addDocument = (documentType, value) => {
          if (!value) return;

          const record = normalizeFileRecord(value);

          if (!record) return;

          const normalizedType =
            normalizeApplicationDocumentType(documentType).normalized;

          if (!record.file_path && !record.file_name) {
            return;
          }

          documentRecords.push({
            document_type: normalizedType,
            file_name:
              record.file_name ||
              path.basename(String(record.file_path || 'document')),
            file_path:
              record.file_path ||
              toPublicFilePath(record.file_name),
            document_number: record.document_number || null,
            file_size:
              record.file_size !== undefined &&
              record.file_size !== null
                ? Number(record.file_size)
                : null,
            mime_type: record.mime_type || null,
            uploaded_by: null,
          });
        };

        // Student photo
        addDocument(
          'student_photo',
          photos.student_photo || photos.studentPhoto
        );

        // Passport photos
        addDocument(
          'passport_photos',
          photos.passport_photos || photos.passportPhotos
        );

        // Other documents
        for (const [documentType, value] of Object.entries(docs)) {
          addDocument(documentType, value);
        }

        // Save documents against the ADMISSION.
        // The real Prisma model is `documents`.
        for (const record of documentRecords) {
          const existingDocument = await tx.documents.findFirst({
            where: {
              admission_id: admissionId,
              document_type: record.document_type,
            },
            orderBy: {
              id: 'asc',
            },
          });

          if (existingDocument) {
            await tx.documents.update({
              where: {
                id: existingDocument.id,
              },
              data: {
                file_name: record.file_name,
                file_path: record.file_path,
                document_number: record.document_number,
                file_size: record.file_size,
                mime_type: record.mime_type,
                uploaded_by: record.uploaded_by,
                updated_at: new Date(),
              },
            });
          } else {
            await tx.documents.create({
              data: {
                admission_id: admissionId,
                document_type: record.document_type,
                file_name: record.file_name,
                file_path: record.file_path,
                document_number: record.document_number,
                file_size: record.file_size,
                mime_type: record.mime_type,
                uploaded_by: record.uploaded_by,
              },
            });
          }
        }
      }

      // Update admission progress
      const progressUpdate = {};

      if (step === 'student') {
        progressUpdate.student_info_status = 'completed';
      }

      if (step === 'parent') {
        progressUpdate.parent_info_status = 'completed';
      }

      if (step === 'academic') {
        progressUpdate.academic_details_status = 'completed';
      }

      if (step === 'documents') {
        progressUpdate.photos_status = 'completed';
        progressUpdate.documents_status = 'completed';
      }

      if (step === 'review') {
        progressUpdate.review_status = 'completed';
      }

      await tx.application_progress.upsert({
        where: {
          admission_id: admissionId,
        },
        create: {
          admission_id: admissionId,
          student_info_status:
            step === 'student' ? 'completed' : 'pending',
          parent_info_status:
            step === 'parent' ? 'completed' : 'pending',
          academic_details_status:
            step === 'academic' ? 'completed' : 'pending',
          photos_status:
            step === 'documents' ? 'completed' : 'pending',
          documents_status:
            step === 'documents' ? 'completed' : 'pending',
          review_status:
            step === 'review' ? 'completed' : 'pending',
        },
        update: progressUpdate,
      });

      const currentIndex = STEP_ORDER.indexOf(step);

      const nextStep =
        currentIndex >= 0 &&
        currentIndex < STEP_ORDER.length - 1
          ? STEP_ORDER[currentIndex + 1]
          : step;

            return {
                  admission_id: admissionId.toString(),
                  current_step: nextStep,
                  status: 'in_progress',
                };
              },
              {
                maxWait: 10000,
                timeout: 30000,
              }
            );
  } catch (error) {
    if (error?.isUserError) throw error;
    throw new Error(`Failed to save step: ${error.message}`);
  }
};

export const getAdmissionApplicationById = async (schoolId, admissionId) => {
  try {
    const schoolIdBigInt = BigInt(schoolId);
    const admissionIdBigInt = BigInt(admissionId);

    const admission = await prisma.admission.findFirst({
      where: {
        id: admissionIdBigInt,
        school_id: schoolIdBigInt,
      },
      select: {
        id: true,
        school_id: true,
        lead_id: true,
        application_id: true,
        student_id: true,
        academic_year_id: true,
        class_id: true,
        section_id: true,
        status: true,
        created_at: true,
        updated_at: true,
        application_progress: true,
        documents: true,

        student: {
          include: {
            parent_detail: {
              take: 1,
            },
          },
        },

        application: {
          select: {
            application_academic_info: true,
            application_documents: true,
          },
        },
      },
    });

    if (!admission) {
      throw new Error('Admission not found');
    }

    const admissionDocuments = admission.documents || [];

    const applicationDocuments =
      admission.application?.application_documents || [];

    const allDocuments = [
      ...applicationDocuments,
      ...admissionDocuments,
    ];

    const photos = {};
    const documents = {};

    for (const document of allDocuments) {
      if (!document) continue;

      const record = normalizeFileRecord(document);
      if (!record) continue;

      if (APPLICATION_PHOTO_TYPES.includes(document.document_type)) {
        photos[document.document_type] = record;
      } else {
        documents[document.document_type] = record;
      }
    }

    return {
      admission: {
        id: admission.id?.toString(),
        school_id: admission.school_id?.toString(),
        lead_id: admission.lead_id?.toString(),
        application_id: admission.application_id?.toString(),
        student_id: admission.student_id?.toString(),
        academic_year_id: admission.academic_year_id?.toString(),
        class_id: admission.class_id?.toString(),
        section_id: admission.section_id?.toString(),
        status: admission.status,
        created_at: admission.created_at,
        updated_at: admission.updated_at,
      },

      student: admission.student
        ? {
            ...admission.student,
            id: admission.student.id?.toString(),
            school_id: admission.student.school_id?.toString(),
            admission_id:
              admission.student.admission_id?.toString() || null,
          }
        : null,

      parent: admission.student?.parent_detail?.[0]
        ? {
            ...admission.student.parent_detail[0],
            id: admission.student.parent_detail[0].id?.toString(),
            school_id:
              admission.student.parent_detail[0].school_id?.toString(),
            student_id:
              admission.student.parent_detail[0].student_id?.toString(),
          }
        : null,

      academic:
        admission.application?.application_academic_info || null,

      photos,

      documents,

      current_step: (() => {
        const progress = admission.application_progress;

        if (!progress) return 'student';

        if (progress.review_status === 'completed') return 'review';
        if (
          progress.photos_status === 'completed' ||
          progress.documents_status === 'completed'
        ) {
          return 'review';
        }
        if (progress.academic_details_status === 'completed') {
          return 'documents';
        }
        if (progress.parent_info_status === 'completed') {
          return 'academic';
        }
        if (progress.student_info_status === 'completed') {
          return 'parent';
        }

        return 'student';
      })(),
    };
  } catch (error) {
    throw new Error(
      `Failed to get admission application: ${error.message}`
    );
  }
};

// Submitted or under-review applications can be rejected, with a reason.
export const rejectApplication = async (applicationId, schoolId, reason) => {
  const text = String(reason || '').trim();
  if (!text) {
    throw new Error('A reason is required to reject an application');
  }
  const application = await prisma.application.findFirst({
    where: { id: BigInt(applicationId), school_id: BigInt(schoolId) },
    select: { id: true, status: true },
  });
  if (!application) {
    throw new Error('Application not found');
  }
  if (!['submitted', 'under_review', 'documents_pending'].includes(application.status)) {
    throw new Error(`Application cannot be rejected from status: ${application.status}`);
  }
  return prisma.application.update({
    where: { id: application.id },
    data: { status: 'rejected', rejection_reason: text.slice(0, 2000), updated_at: new Date() },
    select: { id: true, application_number: true, status: true, rejection_reason: true, updated_at: true },
  });
};

export const approveApplication = async (applicationId, schoolId) => {
  try {
    const id = BigInt(applicationId);
    const schoolIdBigInt = BigInt(schoolId);

    const application = await prisma.application.findFirst({
      where: {
        id,
        school_id: schoolIdBigInt,
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (!application) {
      throw new Error("Application not found");
    }

    if (application.status !== "under_review") {
      throw new Error(
        `Application cannot be approved from status: ${application.status}`
      );
    }

    return await prisma.application.update({
      where: {
        id,
      },
      data: {
        status: "approved",
        updated_at: new Date(),
      },
      select: {
        id: true,
        application_number: true,
        status: true,
        updated_at: true,
      },
    });
  } catch (error) {
    throw new Error(
      `Failed to approve application: ${error.message}`
    );
  }
};

export const completeAdmissionApplication = async (schoolId, admissionId, actor = null) => {
  try {
    const schoolIdBigInt = BigInt(schoolId);
    const admissionIdBigInt = BigInt(admissionId);

    return await prisma.$transaction(async (tx) => {
      const admission = await tx.admission.findFirst({
        where: {
          id: admissionIdBigInt,
          school_id: schoolIdBigInt,
        },
        select: {
          id: true,
          application_id: true,
          lead_id: true,
          status: true,
        },
      });

      if (!admission) {
        throw userError('Admission not found');
      }

      if (!['draft', 'in_progress', 'submitted'].includes(admission.status)) {
        throw userError(
          `Admission cannot be completed from status: ${admission.status}`
        );
      }

      // Sync documents from the linked application into admission documents.
      // This repairs admissions that were created before application documents
      // were copied into the admission documents table.
      if (admission.application_id) {
        const applicationDocuments = await tx.application_documents.findMany({
          where: {
            application_id: BigInt(admission.application_id),
          },
        });


        for (const document of applicationDocuments) {
          if (!document?.document_type) continue;

          const normalizedType =
            normalizeApplicationDocumentType(
              document.document_type
            ).normalized;

          const existingDocument = await tx.documents.findFirst({
            where: {
              admission_id: admissionIdBigInt,
              document_type: normalizedType,
            },
          });

          if (!existingDocument) {
            await tx.documents.create({
              data: {
                admission_id: admissionIdBigInt,
                document_type: normalizedType,
                file_name: document.file_name || 'document',
                file_path: document.file_path || '',
                document_number: document.document_number || null,
                file_size:
                  document.file_size !== null &&
                  document.file_size !== undefined
                    ? Number(document.file_size)
                    : null,
                mime_type: document.mime_type || null,
                uploaded_by:
                  document.uploaded_by !== null &&
                  document.uploaded_by !== undefined
                    ? String(document.uploaded_by)
                    : null,
                upload_date: new Date(),
                created_at: new Date(),
                updated_at: new Date(),
              },
            });
          }
        }
      }

      // Now get all documents belonging to this admission.
      const admissionDocuments = await tx.documents.findMany({
        where: {
          admission_id: admissionIdBigInt,
        },
      });


      const documentTypes = new Set(
        admissionDocuments.map((document) =>
          normalizeApplicationDocumentType(
            document.document_type
          ).normalized
        )
      );

      // Every listed document is compulsory (a file or its number).
      const missingDocs = missingMandatoryDocuments(admissionDocuments);

      if (missingDocs.length > 0) {
        throw userError(
          `These documents are still missing: ${missingDocs.map(documentLabel).join(', ')}. Add them in the Documents step, then complete the admission.`
        );
      }

      // The student photo is compulsory (the application form requires it).
      const hasStudentPhoto = documentTypes.has('student_photo');

      if (!hasStudentPhoto) {
        throw userError(
          'The student photo is missing. Upload it in the Documents step, then confirm the admission.'
        );
      }

      // Mark all admission steps as completed.
      await tx.application_progress.upsert({
        where: {
          admission_id: admissionIdBigInt,
        },
        create: {
          admission_id: admissionIdBigInt,
          student_info_status: 'completed',
          parent_info_status: 'completed',
          academic_details_status: 'completed',
          photos_status: 'completed',
          documents_status: 'completed',
          review_status: 'completed',
        },
        update: {
          student_info_status: 'completed',
          parent_info_status: 'completed',
          academic_details_status: 'completed',
          photos_status: 'completed',
          documents_status: 'completed',
          review_status: 'completed',
          updated_at: new Date(),
        },
      });

      // Complete the admission.
      const updatedAdmission = await tx.admission.update({
        where: {
          id: admissionIdBigInt,
        },
        data: {
          status: 'active',
          is_completed: true,
          updated_at: new Date(),
        },
        select: {
          id: true,
          application_id: true,
          status: true,
          created_at: true,
          updated_at: true,
        },
      });

      // Update the linked application as well.
      if (admission.application_id) {
        await tx.application.update({
          where: {
            id: BigInt(admission.application_id),
          },
          data: {
            status: 'admission_completed',
            updated_at: new Date(),
          },
        });
      }

      // Assign the class's fees and raise the first invoice, in the same transaction.
      // The lead this admission came from is now a student
      if (admission.lead_id) {
        await tx.lead.updateMany({
          where: { id: admission.lead_id, school_id: schoolIdBigInt },
          data: { follow_up_status: 'converted', updated_at: new Date() },
        });
      }

      const fees = await assignAdmissionFees(tx, {
        schoolId: schoolIdBigInt,
        admissionId: admissionIdBigInt,
        actor,
      });

      return {
        fees,
        admission_id: updatedAdmission.id.toString(),
        application_id:
          updatedAdmission.application_id?.toString() || null,
        status: updatedAdmission.status,
        current_step: 'review',
        is_completed: true,
        created_at: updatedAdmission.created_at,
        updated_at: updatedAdmission.updated_at,
      };
    },
    // Document sync, progress, fees and the invoice run in one transaction:
    // the 5 second default is too short on a cold database connection.
    { maxWait: 10000, timeout: 60000 });
  } catch (error) {
    throw asPublicError(error, 'Could not complete the admission');
  }
};

export const markApplicationCompleted = async (schoolId, applicationId) => {
  try {
    const application = await prisma.application.findFirst({
      where: {
        id: BigInt(applicationId),
        school_id: BigInt(schoolId),
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (!application) {
      throw new Error("Application not found");
    }

    if (application.status !== "under_review") {
      throw new Error(
        `Application cannot be completed from status: ${application.status}`
      );
    }

    return await prisma.application.update({
      where: {
        id: application.id,
      },
      data: {
        status: "admission_completed",
        updated_at: new Date(),
      },
      select: {
        id: true,
        application_number: true,
        status: true,
        current_step: true,
        updated_at: true,
      },
    });
  } catch (error) {
    throw new Error(
      `Failed to complete application: ${error.message}`
    );
  }
};

/**
 * Delete a draft application
 * Only allows deletion if status is 'draft'
 */
export const deleteApplication = async (schoolId, applicationId) => {
  try {
    const schoolIdBigInt = BigInt(schoolId);
    const applicationIdBigInt = BigInt(applicationId);

    return await prisma.$transaction(async (tx) => {
      const application = await tx.application.findFirst({
        where: {
          id: applicationIdBigInt,
          school_id: schoolIdBigInt,
        },
        select: {
          id: true,
          status: true,
        },
      });

      if (!application) {
        throw new Error('Application not found');
      }

      if (application.status !== 'draft') {
        throw new Error(
          'Cannot delete application because it is not in draft status'
        );
      }

      // Delete related application records first.
      await tx.application_documents.deleteMany({
        where: {
          application_id: applicationIdBigInt,
        },
      });

      await tx.application_student_info.deleteMany({
        where: {
          application_id: applicationIdBigInt,
        },
      });

      await tx.application_parent_info.deleteMany({
        where: {
          application_id: applicationIdBigInt,
        },
      });

      await tx.application_academic_info.deleteMany({
        where: {
          application_id: applicationIdBigInt,
        },
      });

      // Delete the application itself.
      const deleted = await tx.application.delete({
        where: {
          id: applicationIdBigInt,
        },
        select: {
          id: true,
          application_number: true,
        },
      });

      return deleted;
    });
  } catch (error) {
    throw new Error(
      `Failed to delete application: ${error.message}`
    );
  }
};
