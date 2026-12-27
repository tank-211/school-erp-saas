// @ts-nocheck
import { AsyncLocalStorage } from "node:async_hooks";
const storage = new AsyncLocalStorage<{schoolId:string;branchId:string}>();
export const currentWorkspace = (): {schoolId:string;branchId:string} | null => storage.getStore() || null;
const isId = v => /^\d+$/.test(String(v ?? "")) && BigInt(v)>0n;
const roleName = "ednex_branch_runtime";
const core = new Set(["lead","application","student"]);
// A transaction-local SQL role and context ensure raw SQL, nested relations,
// reports, and Prisma reads/writes use the same database RLS boundary.
const enter = async (tx, ctx) => {
  await tx.$executeRawUnsafe("SET LOCAL ROLE " + roleName);
  await tx.$queryRaw`SELECT set_config('ednex.school_id', ${String(ctx.schoolId)}, true), set_config('ednex.branch_id', ${String(ctx.branchId)}, true)`;
};
function stamp(model, operation, args, ctx) {
  if (!ctx || !core.has(model) || !args) return args;
  const apply = data => {
    if (!data) return data;
    if (data.branch_id != null && String(data.branch_id) !== String(ctx.branchId)) throw new Error("Cannot write a record into a different branch. Switch to that branch first.");
    return {...data, branch_id: BigInt(ctx.branchId)};
  };
  if (operation==="create"||operation==="createMany"||operation==="createManyAndReturn") return {...args,data:Array.isArray(args.data)?args.data.map(apply):apply(args.data)};
  if (operation==="upsert") return {...args,create:apply(args.create),update:args.update?.branch_id===undefined?args.update:apply(args.update)};
  if ((operation==="update"||operation==="updateMany")&&args.data?.branch_id!==undefined) return {...args,data:apply(args.data)};
  return args;
}
const rawMethods=new Set(["$queryRaw","$queryRawUnsafe","$executeRaw","$executeRawUnsafe"]);
export function scopeClient(base) {
  const txView=(tx,ctx)=>new Proxy(tx,{get(target,key){
    const value=Reflect.get(target,key);
    if (typeof key==="string"&&value&&typeof value==="object"&&!key.startsWith("$")&&!key.startsWith("_")) return new Proxy(value,{get(delegate,op){const fn=Reflect.get(delegate,op);return typeof fn==="function"?(...args)=>fn.apply(delegate,[stamp(key,String(op),args[0],ctx),...args.slice(1)]):fn;}});
    return typeof value==="function"?value.bind(target):value;
  }});
  return new Proxy(base,{get(target,key){
    const value=Reflect.get(target,key);
    if(key==="$transaction")return (callback,options)=>{
      const ctx=currentWorkspace();
      if(!ctx?.branchId)return value.call(target,callback,options);
      if(typeof callback!=="function")throw new Error("Branch workspace requires callback transactions");
      return value.call(target,async tx=>{await enter(tx,ctx);return callback(txView(tx,ctx));},{maxWait:15000,timeout:45000,...options});
    };
    if(rawMethods.has(key))return (...args)=>{
      const ctx=currentWorkspace();
      return ctx?.branchId?target.$transaction(async tx=>{await enter(tx,ctx);return tx[key](...args);},{maxWait:15000,timeout:45000}):value.apply(target,args);
    };
    if(typeof key==="string"&&value&&typeof value==="object"&&!key.startsWith("$")&&!key.startsWith("_"))return new Proxy(value,{get(delegate,op){
      const fn=Reflect.get(delegate,op);if(typeof fn!=="function")return fn;
      return (...args)=>{
        const ctx=currentWorkspace();
        if(!ctx?.branchId)return fn.apply(delegate,args);
        return target.$transaction(async tx=>{await enter(tx,ctx);return tx[key][op](stamp(key,String(op),args[0],ctx),...args.slice(1));},{maxWait:15000,timeout:45000});
      };
    }});
    return typeof value==="function"?value.bind(target):value;
  }});
}
// Always execute workspace authorization before SQL scoping. The original
// school id comes only from the verified token, never from a client header.
export async function workspaceAccess(prisma,req) {
  const schoolId = req.user?.schoolId ?? req.user?.school_id;
  const userId = req.user?.id;
  if(!isId(schoolId)||!isId(userId))return null;
  const rows=await prisma.$queryRaw`SELECT id::text,role,status FROM public.app_user WHERE id=${BigInt(userId)} AND school_id=${BigInt(schoolId)}`;
  if(!rows.length||rows[0].status!=="active")return null;
  const memberships=await prisma.$queryRaw`SELECT branch_id::text AS id FROM public.school_branch_member WHERE school_id=${BigInt(schoolId)} AND user_id=${BigInt(userId)}`;
  const restricted=memberships.length>0;
  const memberIds=new Set(memberships.map(x=>x.id));
  const allBranches=await prisma.$queryRaw`SELECT id::text,name,address,email,phone,active FROM public.school_branch WHERE school_id=${BigInt(schoolId)} ORDER BY name`;
  const branches=allBranches.filter(b=>b.active&&(!restricted||memberIds.has(b.id)));
  return {schoolId:String(schoolId),userId:String(userId),canAll:!restricted,canManage:!restricted&&String(rows[0].role).toLowerCase()==="admin",branches};
}
export async function authorizeWorkspace(prisma,req,res,next) {
  // Only explicitly selected workspaces are scoped. Legacy unassigned users
  // retain their current school-wide access; assigned staff must provide a branch.
  if(req.workspaceAccess)return next();
  const access=await workspaceAccess(prisma,req);
  if(!access)return res.status(403).json({success:false,message:"School workspace access denied"});
  req.workspaceAccess=access;
  const branchHeader=req.headers["x-ednex-branch"];
  // The selector itself must be reachable by branch-assigned staff.
  if(req.originalUrl.split("?")[0].startsWith("/api/workspaces"))return next();
  if(branchHeader===undefined||branchHeader==="all"){
    if(!access.canAll)return res.status(403).json({success:false,message:"Select one of your assigned branches first"});
    return next();
  }
  if(!isId(branchHeader)||!access.branches.some(b=>b.id===String(branchHeader)))return res.status(403).json({success:false,message:"You do not have access to this branch"});
  req.workspace={schoolId:access.schoolId,branchId:String(branchHeader)};
  return storage.run(req.workspace,next);
}
export function mountWorkspace(app,auth,prisma,{manage=false}={}) {
  const safe=fn=>async(req,res)=>{try{await fn(req,res)}catch(err){console.error("Workspace:",err.message);res.status(500).json({success:false,message:"Could not complete workspace request"});}};
  app.get("/api/workspaces",auth,safe(async(req,res)=>{
    const a=req.workspaceAccess;
    const prefs=await prisma.$queryRaw`SELECT branch_id::text AS id FROM public.school_workspace_preference WHERE school_id=${BigInt(a.schoolId)} AND user_id=${BigInt(a.userId)}`;
    const selected=prefs[0]?.id;
    const activeBranchId=a.branches.some(b=>b.id===selected)?selected:(a.canAll?"all":a.branches[0]?.id||null);
    res.json({success:true,data:{...a,activeBranchId}});
  }));
  app.post("/api/workspaces/select",auth,safe(async(req,res)=>{
    const a=req.workspaceAccess,b=String(req.body?.branchId??"");
    if((b==="all"&&!a.canAll)||(b!=="all"&&!a.branches.some(x=>x.id===b)))return res.status(403).json({success:false,message:"Branch access denied"});
    const id=b==="all"?null:BigInt(b);
    await prisma.$executeRaw`INSERT INTO public.school_workspace_preference(school_id,user_id,branch_id) VALUES(${BigInt(a.schoolId)},${BigInt(a.userId)},${id}) ON CONFLICT(school_id,user_id) DO UPDATE SET branch_id=EXCLUDED.branch_id`;
    res.json({success:true,data:{branchId:b}});
  }));
  if(!manage)return;
  app.get("/api/workspaces/members",auth,safe(async(req,res)=>{
    const a=req.workspaceAccess;if(!a.canManage)return res.status(403).json({success:false,message:"School administrator required"});
    const users=await prisma.$queryRaw`SELECT id::text,name,email,role FROM public.app_user WHERE school_id=${BigInt(a.schoolId)} AND status='active' ORDER BY name`;
    const assignments=await prisma.$queryRaw`SELECT user_id::text,branch_id::text FROM public.school_branch_member WHERE school_id=${BigInt(a.schoolId)}`;
    res.json({success:true,data:{users,assignments}});
  }));
  app.put("/api/workspaces/members/:userId",auth,safe(async(req,res)=>{
    const a=req.workspaceAccess;if(!a.canManage)return res.status(403).json({success:false,message:"School administrator required"});
    const id=String(req.params.userId),ids=req.body?.branchIds;
    if(!isId(id)||id===a.userId||!Array.isArray(ids)||ids.some(x=>!a.branches.some(b=>b.id===String(x))))return res.status(400).json({success:false,message:"Invalid user or branch assignment"});
    const rows=await prisma.$queryRaw`SELECT id FROM public.app_user WHERE id=${BigInt(id)} AND school_id=${BigInt(a.schoolId)} AND status='active'`;
    if(!rows.length)return res.status(404).json({success:false,message:"School user not found"});
    await prisma.$transaction(async tx=>{
      await tx.$executeRaw`DELETE FROM public.school_branch_member WHERE school_id=${BigInt(a.schoolId)} AND user_id=${BigInt(id)}`;
      for(const branch of new Set(ids.map(String)))await tx.$executeRaw`INSERT INTO public.school_branch_member(school_id,branch_id,user_id) VALUES(${BigInt(a.schoolId)},${BigInt(branch)},${BigInt(id)})`;
      await tx.$executeRaw`DELETE FROM public.school_workspace_preference WHERE school_id=${BigInt(a.schoolId)} AND user_id=${BigInt(id)}`;
    });
    res.json({success:true,message:"Branch assignments saved"});
  }));
}
