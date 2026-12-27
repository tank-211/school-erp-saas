import express from 'express';
import multer from 'multer';
import prisma from '../src/lib/prisma.js';
import {authMiddleware,requireSchool,isAdmin} from '../middleware/auth.js';
import { persistDocument, discardNewDocument, readDocument, sendDocument } from '../utils/documentStorage.js';
import {VALID_APPLICATION_DOCUMENT_TYPES,normalizeApplicationDocumentType} from '../utils/applicationDocumentTypes.js';

const router=express.Router();
router.use(authMiddleware,requireSchool,isAdmin);
const fileUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:5}}).single('file');
const safe=fn=>async(req,res)=>{try{await fn(req,res);}catch(err){console.error('Student document request:',err.name,err.code||'');res.status(err.status||500).json({success:false,message:err.status?err.message:'Could not complete the document request. Please retry.'});}};
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const id=v=>{if(!/^\d+$/.test(String(v))||BigInt(v)<=0n)throw fail('Invalid record ID');return BigInt(v);};
const branch=req=>req.workspace?.branchId?BigInt(req.workspace.branchId):null;
const typeOf=v=>{const t=normalizeApplicationDocumentType(v);if(!t.isValid||!VALID_APPLICATION_DOCUMENT_TYPES.includes(t.normalized))throw fail('Unknown document category');return t.normalized==='aadhar_card'?'aadhaar_card':t.normalized;};
function permission(req,res,next){if(!['admin','super_admin'].includes(String(req.user.role).toLowerCase()))return res.status(403).json({success:false,message:'A school administrator is required to change student documents.'});next();}
async function studentById(db,req,studentId) {
  const b=branch(req);
  const rows=await db.$queryRaw`SELECT s.id::text,s.school_id::text,s.branch_id::text,s.admission_number,s.general_register_no,s.first_name,s.middle_name,s.last_name,s.date_of_birth,s.gender,s.status,s.email,s.phone,s.address,s.city,s.state,b.name AS branch_name,
    a.id::text AS admission_id,a.admission_date,a.status AS admission_status,c.class_name,se.section_name
    FROM student s LEFT JOIN school_branch b ON b.id=s.branch_id AND b.school_id=s.school_id
    LEFT JOIN LATERAL (SELECT * FROM admission WHERE student_id=s.id AND school_id=s.school_id ORDER BY admission_date DESC,id DESC LIMIT 1) a ON true
    LEFT JOIN school_class c ON c.id=a.class_id LEFT JOIN section se ON se.id=a.section_id
    WHERE s.id=${studentId} AND s.school_id=${req.schoolId} AND (CAST(${b} AS bigint) IS NULL OR s.branch_id=${b})`;
  if(!rows.length)throw fail('Student not found in this workspace',404);return rows[0];
}
async function matchingStudent(req,identifier) {
  const value=String(identifier||'').trim();if(!value||value.length>100)throw fail('Invalid GR or admission number');
  const b=branch(req);
  const rows=await prisma.$queryRaw`SELECT s.id::text,concat_ws(' ',s.first_name,s.middle_name,s.last_name) AS name,s.admission_number,s.general_register_no FROM student s WHERE s.school_id=${req.schoolId} AND (CAST(${b} AS bigint) IS NULL OR s.branch_id=${b}) AND (s.general_register_no=${value} OR s.admission_number=${value}) LIMIT 2`;
  if(rows.length!==1)throw fail(rows.length?'Number is ambiguous; use the unique GR number.':'No student with this number in the current workspace.',404);
  return rows[0];
}
router.get('/',safe(async(req,res)=>{
  const search=String(req.query.q||'').trim().slice(0,100);
  const q='%'+search.replace(/[%_\\]/g,'\\$&')+'%';
  const page=Math.max(1,Math.min(10000,Number.parseInt(req.query.page,10)||1));
  const b=branch(req);
  const data=await prisma.$queryRaw`SELECT s.id::text,s.admission_number,s.general_register_no,concat_ws(' ',s.first_name,s.middle_name,s.last_name) AS name,s.status,s.branch_id::text,b.name AS branch_name,c.class_name,se.section_name,
    (SELECT count(DISTINCT CASE WHEN d.document_type='aadhar_card' THEN 'aadhaar_card' ELSE d.document_type END)::int FROM documents d JOIN admission ad ON ad.id=d.admission_id WHERE ad.student_id=s.id AND ad.school_id=s.school_id AND d.file_path<>'') AS document_count
    FROM student s LEFT JOIN school_branch b ON b.id=s.branch_id AND b.school_id=s.school_id
    LEFT JOIN LATERAL (SELECT class_id,section_id FROM admission WHERE student_id=s.id AND school_id=s.school_id ORDER BY admission_date DESC,id DESC LIMIT 1) a ON true
    LEFT JOIN school_class c ON c.id=a.class_id LEFT JOIN section se ON se.id=a.section_id
    WHERE s.school_id=${req.schoolId} AND (CAST(${b} AS bigint) IS NULL OR s.branch_id=${b}) AND (concat_ws(' ',s.first_name,s.middle_name,s.last_name) ILIKE ${q} OR s.admission_number ILIKE ${q} OR s.general_register_no ILIKE ${q})
    ORDER BY s.first_name,s.last_name,s.id LIMIT 51 OFFSET ${(page-1)*50}`;
  res.json({success:true,data:{students:data.slice(0,50),hasMore:data.length>50,page}});
}));
router.post('/match',permission,safe(async(req,res)=>{
  const identifiers=req.body?.identifiers;
  if(!Array.isArray(identifiers)||identifiers.length>100)throw fail('Preview at most 100 files at once.');
  const results=[];
  for(const identifier of [...new Set(identifiers.map(String))]){
    try{results.push({identifier,student:await matchingStudent(req,identifier)});}
    catch(err){if(!err.status)throw err;results.push({identifier,error:err.message});}
  }
  res.json({success:true,data:results});
}));
router.get('/:studentId',safe(async(req,res)=>{
  const student=await studentById(prisma,req,id(req.params.studentId));
  const documents=await prisma.$queryRaw`SELECT d.id::text,d.admission_id::text,d.document_type,d.file_name,CASE WHEN COALESCE(d.file_path,'')<>'' THEN true ELSE false END AS has_file,d.document_number,d.file_size,d.mime_type,d.updated_at,d.upload_date,a.admission_date
  FROM documents d JOIN admission a ON a.id=d.admission_id WHERE a.student_id=${BigInt(student.id)} AND a.school_id=${req.schoolId} ORDER BY d.updated_at DESC NULLS LAST,d.id DESC`;
  // Application files are included if not already copied to the corresponding admission.
  const applications=await prisma.$queryRaw`SELECT d.id::text,a.id::text AS admission_id,d.document_type,d.file_name,CASE WHEN COALESCE(d.file_path,'')<>'' THEN true ELSE false END AS has_file,d.document_number,d.file_size,d.mime_type,d.updated_at,d.uploaded_at AS upload_date,a.admission_date
  FROM application_documents d JOIN admission a ON a.application_id=d.application_id WHERE a.student_id=${BigInt(student.id)} AND a.school_id=${req.schoolId} AND NOT EXISTS (SELECT 1 FROM documents x WHERE x.admission_id=a.id AND x.document_type=d.document_type AND COALESCE(x.file_path,'')<>'') ORDER BY d.id DESC`;
  res.json({success:true,data:{student,documents:[...documents.map(d=>({...d,source:'admission'})),...applications.map(d=>({...d,source:'application'}))],canEdit:['admin','super_admin'].includes(String(req.user.role).toLowerCase())}});
}));
router.get('/:studentId/files/:source/:documentId',safe(async(req,res)=>{
  const sid=id(req.params.studentId),did=id(req.params.documentId);
  await studentById(prisma,req,sid);
  let rows;
  if(req.params.source==='admission') rows=await prisma.$queryRaw`SELECT d.file_path,d.file_name FROM documents d JOIN admission a ON a.id=d.admission_id WHERE d.id=${did} AND a.student_id=${sid} AND a.school_id=${req.schoolId}`;
  else if(req.params.source==='application')rows=await prisma.$queryRaw`SELECT d.file_path,d.file_name FROM application_documents d JOIN admission a ON a.application_id=d.application_id WHERE d.id=${did} AND a.student_id=${sid} AND a.school_id=${req.schoolId}`;
  else throw fail('Unknown document source');
  if(!rows.length||!rows[0].file_path)throw fail('No digital file has been uploaded.',404);
  const doc=await readDocument(rows[0].file_path);
  if(!doc)throw fail('This older file is no longer available. Please upload the original again.',404);
  sendDocument(res,doc,rows[0].file_name,req.query.download==='1');
}));
const upload=(req,res,next)=>fileUpload(req,res,err=>err?res.status(400).json({success:false,message:'Choose one valid file, maximum 5 MB.'}):next());
router.post('/:studentId/upload',permission,upload,safe(async(req,res)=>{
  const sid=id(req.params.studentId),t=typeOf(req.body?.documentType);
  const info=await studentById(prisma,req,sid);
  if(!info.admission_id)throw fail('The student has no admission record. Complete admission first.',409);
  if(!req.file?.buffer)throw fail('Choose a file to upload.');
  const replace=req.body?.replace==='true';
  const aid=BigInt(info.admission_id),actor=String(req.user.id);
  // Serialize uploads on the admission row and re-check the student/branch in the transaction.
  let stored;
  try {
    await prisma.$transaction(async tx=>{
      const b=branch(req);
      const lock=await tx.$queryRaw`SELECT a.id FROM admission a JOIN student s ON s.id=a.student_id WHERE a.id=${aid} AND a.student_id=${sid} AND a.school_id=${req.schoolId} AND s.school_id=${req.schoolId} AND (CAST(${b} AS bigint) IS NULL OR s.branch_id=${b}) FOR UPDATE OF a`;
      if(!lock.length)throw fail('Student is no longer available in this workspace.',404);
      const previous=await tx.$queryRaw`SELECT id,file_path FROM documents WHERE admission_id=${aid} AND (document_type=${t} OR (${t}='aadhaar_card' AND document_type='aadhar_card')) ORDER BY (COALESCE(file_path,'')<>'') DESC,id DESC LIMIT 1`;
      if(!replace && previous[0]?.file_path)throw fail('A file already exists. Enable replacement to replace it.',409);
      stored=await persistDocument(req.file.buffer);
      const fileName=String(req.file.originalname||stored.filename).replace(/[\\/\x00-\x1f]/g,'_').slice(0,255);
      if(previous.length)await tx.$executeRaw`UPDATE documents SET document_type=${t},file_name=${fileName},file_path=${stored.path},file_size=${stored.size},mime_type=${stored.mimetype},uploaded_by=${actor},updated_at=NOW(),upload_date=NOW() WHERE id=${previous[0].id}`;
      else await tx.$executeRaw`INSERT INTO documents(admission_id,document_type,file_name,file_path,file_size,mime_type,uploaded_by,upload_date,created_at,updated_at) VALUES(${aid},${t},${fileName},${stored.path},${stored.size},${stored.mimetype},${actor},NOW(),NOW(),NOW())`;
    },{timeout:45000,maxWait:15000});
  }catch(err){if(stored)await discardNewDocument(stored.filename).catch(()=>{});throw err;}
  res.status(201).json({success:true,message:'Document stored permanently.'});
}));
export default router;
