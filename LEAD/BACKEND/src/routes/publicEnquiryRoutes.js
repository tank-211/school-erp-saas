import express from "express";
import crypto from "node:crypto";
import prisma from "../prisma/index.js";
import {authMiddleware} from "../middlewares/authMiddleware.js";
import {workspaceAccess, withoutWorkspace} from "../workspace/runtime.js";
import {evaluateSchoolAccess} from "../utils/schoolAccess.js";

const router=express.Router();
const SOURCES=["Public Enquiry Form","Website","Walk-in","Referral","Phone Inquiry","Social Media","Ads","Email Campaign"];
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const isId=v=>/^\d{1,18}$/.test(String(v??""))&&BigInt(v)>0n;
const validScope=v=>v==="all"||isId(v);
const sign=body=>{const secret=process.env.JWT_SECRET;if(!secret)throw fail("Enquiry forms unavailable",503);return crypto.createHmac("sha256",secret).update("ednex-public-enquiry-v1:"+body).digest("base64url");};
export function makeLink(scope){
  const body=Buffer.from(JSON.stringify(scope)).toString("base64url");
  return body+"."+sign(body);
}
export function verifyLink(token){
  if(typeof token!=="string"||token.length>400||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token))throw fail("This enquiry form is invalid or no longer available.",404);
  const [body,sig]=token.split(".");
  const expected=Buffer.from(sign(body)),given=Buffer.from(sig);
  if(expected.length!==given.length||!crypto.timingSafeEqual(expected,given))throw fail("This enquiry form is invalid or no longer available.",404);
  let v;
  try{v=JSON.parse(Buffer.from(body,"base64url").toString("utf8"));}catch{throw fail("Invalid enquiry form",404);}
  if(v.v!==1||!isId(v.school)||!validScope(v.branch)||!isId(v.issuer)||!isId(v.owner))throw fail("Invalid enquiry form",404);
  return v;
}
const safe=handler=>async(req,res)=>{try{res.set("Cache-Control","no-store");await handler(req,res);}catch(e){if(!e.status)console.error("Public enquiry request failed:",e.name,e.code||"");res.status(e.status||500).json({success:false,message:e.status?e.message:"Unable to complete this request. Please try again."});}};
const allows=(access,b)=>access&&(b==="all"?access.canAll:access.branches.some(x=>x.id===b));
const staffAccess=(school,user)=>workspaceAccess(prisma,{user:{schoolId:school,id:user}});
async function scopeData(scope){
  const school=await prisma.school.findUnique({where:{id:BigInt(scope.school)},select:{name:true,city:true,is_active:true,status:true,expiry_date:true}});
  if(!evaluateSchoolAccess(school).allowed)throw fail("This school is not currently accepting enquiries.",403);
  const issuer=await staffAccess(scope.school,scope.issuer),owner=scope.owner===scope.issuer?issuer:await staffAccess(scope.school,scope.owner);
  if(!allows(issuer,scope.branch)||!allows(owner,scope.branch))throw fail("This enquiry link is no longer available. Please request a new link from the school.",404);
  const branches=issuer.branches.filter(x=>scope.branch==="all"||x.id===scope.branch).map(x=>({id:x.id,name:x.name}));
  const classes=await prisma.$queryRaw`SELECT class_name AS name,branch_id::text FROM school_class WHERE school_id=${BigInt(scope.school)} ORDER BY class_numeric_value,class_name`;
  const visibleClasses=classes.filter(c=>scope.branch==="all"?(!c.branch_id||branches.some(b=>b.id===c.branch_id)):c.branch_id===scope.branch);
  const schoolLogo=(await prisma.$queryRaw`SELECT logo_data FROM school_branding WHERE school_id=${BigInt(scope.school)}`)[0]?.logo_data;
  const preferredLogo=scope.branch==="all"?null:(await prisma.$queryRaw`SELECT logo_data FROM school_branch WHERE school_id=${BigInt(scope.school)} AND id=${BigInt(scope.branch)}`)[0]?.logo_data;
  const logo=preferredLogo||schoolLogo;
  return {name:school.name,city:school.city,logo:typeof logo==="string"&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)?logo:null,branches,classes:visibleClasses,lockedBranch:scope.branch==="all"?null:scope.branch,sources:SOURCES};
}
const rate=new Map();
function limit(kind,max,period){
  return (req,res,next)=>{
    const now=Date.now();
    if(rate.size>10000){for(const [key,value] of rate){if(value.until<now)rate.delete(key);}if(rate.size>10000)return res.status(429).json({success:false,message:"Too many requests. Try again later."});}
    const key=kind+":"+String(req.ip||"unknown");
    let entry=rate.get(key);if(!entry||entry.until<now){entry={count:0,until:now+period};rate.set(key,entry);}
    if(++entry.count>max){res.set("Retry-After",String(Math.ceil((entry.until-now)/1000)));return res.status(429).json({success:false,message:"Too many requests. Please try again later."});}
    next();
  };
}
// The authenticated share page can only create links for a school and branch
// the current staff account is authorized to access.
router.get("/share",authMiddleware,safe(async(req,res)=>{
  const a=req.workspaceAccess, current=req.workspace?.branchId||"all";
  const options=current==="all"?[{id:"all",name:"All Branches"},...a.branches.map(x=>({id:x.id,name:x.name}))]:a.branches.filter(x=>x.id===current).map(x=>({id:x.id,name:x.name}));
  const people=await prisma.$queryRaw`SELECT id::text,name FROM app_user WHERE school_id=${BigInt(a.schoolId)} AND status='active' ORDER BY name`;
  res.json({success:true,data:{branches:options,current,owner:a.userId,counselors:people}});
}));
router.post("/share",authMiddleware,safe(async(req,res)=>{
  const a=req.workspaceAccess, current=req.workspace?.branchId||"all";
  const branch=String(req.body?.branchId??current),owner=String(req.body?.ownerId??a.userId);
  if(!validScope(branch)||!allows(a,branch)||(current!=="all"&&current!==branch)||!isId(owner))throw fail("Select an authorized school branch and counselor.",403);
  // Membership lookups must be performed outside the selected branch role.
  const other=await withoutWorkspace(()=>staffAccess(a.schoolId,owner));
  if(!allows(other,branch))throw fail("That counselor cannot access this workspace. Choose another counselor.",400);
  const token=makeLink({v:1,school:a.schoolId,branch,issuer:a.userId,owner});
  res.json({success:true,data:{token}});
}));
router.get("/form/:token",limit("read",80,600000),safe(async(req,res)=>{
  const scope=verifyLink(req.params.token);
  res.json({success:true,data:await scopeData(scope)});
}));
const text=(obj,key,max,required=false)=>{
  const raw=obj[key];
  if(raw!==undefined&&raw!==null&&typeof raw!=="string")throw fail("Invalid "+key);
  const s=String(raw??"").trim().replace(/[\r\n\t]+/g," ");
  if((required&&!s)||s.length>max)throw fail(key+" is required or exceeds its allowed length.");
  return s;
};
const phone=(obj,key,required=false)=>{
  const s=text(obj,key,30,required);
  if(!s)return "";
  if(!/^\+?[\d ()-]+$/.test(s))throw fail("Enter a valid "+key+".");
  const normalized=(s.startsWith("+")?"+":"")+s.replace(/\D/g,"");
  if(normalized.replace(/\D/g,"").length<7||normalized.replace(/\D/g,"").length>15)throw fail("Enter a valid "+key+".");
  return normalized;
};
const email=(obj,key,required=false)=>{
  const s=text(obj,key,100,required);
  if(s&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))throw fail("Enter a valid "+key+".");
  return s;
};
export function validateSubmission(data,form){
  if(!data||typeof data!=="object"||Array.isArray(data))throw fail("Invalid form data");
  if(data.website)throw fail("Unable to submit the form.");
  if(data.consent!==true)throw fail("Please confirm you are authorized to share this information.");
  const first=text(data,"studentFirstName",100,true),last=text(data,"studentLastName",100,true);
  const dob=text(data,"dob",10,true),date=new Date(dob+"T00:00:00Z");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dob)||Number.isNaN(date.valueOf())||date.toISOString().slice(0,10)!==dob||date>new Date()||dob<"1900-01-01")throw fail("Enter a valid date of birth.");
  const gender=text(data,"gender",20,true);if(!["Male","Female","Other"].includes(gender))throw fail("Choose a gender.");
  const branch=form.lockedBranch||text(data,"branchId",18);
  if(form.lockedBranch&&data.branchId&&data.branchId!==form.lockedBranch)throw fail("The selected branch is not available.",403);
  if(form.branches.length&&!form.branches.some(b=>b.id===branch))throw fail("Choose a school branch.");
  if(!form.branches.length&&branch)throw fail("The selected branch is not available.");
  const grades=form.classes.filter(c=>branch?c.branch_id===branch:!c.branch_id).map(c=>c.name);
  const grade=text(data,"grade",100,true);if(grades.length&&!grades.includes(grade))throw fail("Choose a valid grade for the selected branch.");
  const father=[text(data,"fatherFirstName",100,true),text(data,"fatherLastName",100,true),text(data,"occupation",100),text(data,"company",150)].filter(Boolean).join(", ");
  // Match the existing lead service's note format for details without columns.
  const fatherName=[data.fatherFirstName.trim(),data.fatherLastName.trim()].join(" ");
  const fatherDetails=[fatherName,text(data,"occupation",100),text(data,"company",150)].filter(Boolean).join(", ");
  const motherName=[text(data,"motherFirstName",100),text(data,"motherLastName",100)].filter(Boolean).join(" ");
  const motherDetails=[motherName,text(data,"motherOccupation",100),text(data,"motherCompany",150)].filter(Boolean).join(", ");
  const source=text(data,"source",100)||SOURCES[0];if(!SOURCES.includes(source))throw fail("Choose a valid lead source.");
  const details=[["Father",fatherDetails||father],["Mother",motherDetails],["Mother phone",phone(data,"motherPhone")],["Mother email",email(data,"motherEmail")],["Current school",text(data,"currentSchool",150)],["Date of birth",dob],["Gender",gender]];
  const notes=["Submitted via public enquiry form",text(data,"notes",2000)? "Parent remarks: "+text(data,"notes",2000):"",...details.filter(([,v])=>v).map(([k,v])=>k+": "+v)].filter(Boolean).join("\n");
  return {first,last,branch:branch||null,grade,source,notes,phone:phone(data,"fatherPhone",true),email:email(data,"fatherEmail",true)};
}
router.post("/form/:token",limit("submit",15,600000),safe(async(req,res)=>{
  const scope=verifyLink(req.params.token),form=await scopeData(scope);
  const data=validateSubmission(req.body,form),sid=BigInt(scope.school),bid=data.branch?BigInt(data.branch):null;
  const owner=BigInt(scope.owner);
  const result=await prisma.$transaction(async tx=>{
    // Prevent concurrent retries of the same submission from adding duplicates.
    const lockKey=[scope.school,data.branch||"all",data.phone,data.first.toLowerCase(),data.last.toLowerCase()].join("|");
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey},0))::text`;
    const active=await tx.academic_year.findFirst({where:{school_id:sid,OR:[{status:"active"},{is_active:true}]},orderBy:{start_date:"desc"},select:{id:true}});
    if(!active)throw fail("The school has not opened its academic year yet. Please contact the admissions office.",409);
    const existing=await tx.lead.findFirst({where:{school_id:sid,branch_id:bid,phone:data.phone,first_name:{equals:data.first,mode:"insensitive"},last_name:{equals:data.last,mode:"insensitive"},notes:{contains:"Submitted via public enquiry form"},created_at:{gte:new Date(Date.now()-15*60*1000)}},select:{id:true}});
    if(existing)return {duplicate:true};
    const lead=await tx.lead.create({data:{school_id:sid,academic_year_id:active.id,branch_id:bid,first_name:data.first,last_name:data.last,phone:data.phone,email:data.email,desired_class:data.grade,source:data.source,notes:data.notes,follow_up_status:"new",assigned_to:String(owner),created_by:String(scope.issuer)}});
    await tx.activity.create({data:{lead_id:lead.id,activity_type:"LEAD_CREATED",notes:"Public enquiry form",created_by:BigInt(scope.issuer)}});
    return {duplicate:false};
  });
  if(!result.duplicate){
    try{const settings=await prisma.settings.findFirst({where:{schoolId:Number(sid)}});if(settings?.newLead)await prisma.notification.create({data:{userId:Number(owner),schoolId:Number(sid),title:"New enquiry received",message:"A new admission enquiry was submitted using your public form.",isRead:false}});}
    catch(e){console.warn("Enquiry notification unavailable:",e.name);}
  }
  // Never return a lead ID or other student data to anonymous users.
  res.status(201).json({success:true,message:"Your enquiry has been received. The school admissions team will contact you."});
}));
export default router;
