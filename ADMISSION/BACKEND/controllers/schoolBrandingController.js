import { withoutWorkspace } from "../src/workspace/runtime.js";
import prisma from '../src/lib/prisma.js';

export const getLogo = async (req,res) => {
  const rows=await prisma.$queryRaw`SELECT logo_data FROM public.school_branding WHERE school_id=${BigInt(req.user.school_id)}`;
  const branch=req.workspace?.branchId?(await prisma.$queryRaw`SELECT logo_data FROM public.school_branch WHERE school_id=${BigInt(req.user.school_id)} AND id=${BigInt(req.workspace.branchId)}`)[0]:null;
  res.json({success:true,data:{logo:branch?.logo_data||rows[0]?.logo_data||null}});
};
export const saveLogo = async (req,res) => {
  const logo=req.body?.logo;
  if (typeof logo !== 'string' || logo.length > 700000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(logo)) return res.status(400).json({success:false,message:'Upload a PNG, JPG or WebP image smaller than 500 KB.'});
  const [head,encoded]=logo.split(',');
  const bytes=Buffer.from(encoded,'base64');
  const valid=head.includes('png')?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):head.includes('jpeg')?bytes[0]===255&&bytes[1]===216:bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  if(!valid || bytes.length>512000) return res.status(400).json({success:false,message:'Invalid image or image exceeds 500 KB.'});
  if(req.workspace?.branchId){await withoutWorkspace(()=>prisma.$executeRaw`UPDATE public.school_branch SET logo_data=${logo} WHERE school_id=${BigInt(req.user.school_id)} AND id=${BigInt(req.workspace.branchId)}`);return res.json({success:true,message:"Branch logo saved"});}
  await prisma.$executeRaw`INSERT INTO public.school_branding(school_id,logo_data) VALUES(${BigInt(req.user.school_id)},${logo}) ON CONFLICT(school_id) DO UPDATE SET logo_data=EXCLUDED.logo_data,updated_at=NOW()`;
  res.json({success:true,message:'Logo saved'});
};
export const listBranches=async(req,res)=>{
  const rows=await prisma.$queryRaw`SELECT id::text,name,address,email,phone,active FROM public.school_branch WHERE school_id=${BigInt(req.user.school_id)} ORDER BY name`;
  res.json({success:true,data:req.workspaceAccess?.canAll?rows:rows.filter(r=>req.workspaceAccess?.branches.some(b=>b.id===r.id))});
};
export const saveBranch=async(req,res)=>{
  if(req.workspace?.branchId||!req.workspaceAccess?.canManage)return res.status(403).json({success:false,message:"Switch to All Branches as school administrator to manage the branch directory"});
  const name=String(req.body?.name||'').trim(),address=String(req.body?.address||'').trim(),email=String(req.body?.email||'').trim(),phone=String(req.body?.phone||'').trim();
  if(!name||name.length>255||address.length>1000||email.length>100||phone.length>20||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return res.status(400).json({success:false,message:'Please enter a valid branch name and contact details.'});
  try{
    if(req.params.id){
      if(!/^\d+$/.test(req.params.id))return res.status(400).json({success:false,message:'Invalid branch'});
      const n=await prisma.$executeRaw`UPDATE public.school_branch SET name=${name},address=${address},email=${email},phone=${phone},active=${req.body.active!==false} WHERE id=${BigInt(req.params.id)} AND school_id=${BigInt(req.user.school_id)}`;
      if(!n)return res.status(404).json({success:false,message:'Branch not found'});
    }else await prisma.$executeRaw`INSERT INTO public.school_branch(school_id,name,address,email,phone) VALUES(${BigInt(req.user.school_id)},${name},${address},${email},${phone})`;
    res.json({success:true,message:'Branch saved'});
  }catch(e){if(e.code==='P2010'&&e.meta?.code==='23505')return res.status(409).json({success:false,message:'A branch with that name already exists'});throw e;}
};
