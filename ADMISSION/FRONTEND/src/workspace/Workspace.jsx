import axios from "axios";
import React,{createContext,useContext,useEffect,useState} from "react";
const WorkspaceContext=createContext(null);
const KEY="ednex.activeBranch.v1";
const moduleType="admission";
const tokenKey=moduleType==="admission"?"token":"authToken";
const prod={lead:"https://ednex-lead.onrender.com",admission:"",fees:"https://ednex.onrender.com"};
const configured=(import.meta.env.VITE_API_URL||prod[moduleType]||"").trim().replace(/\/+$/,"").replace(/\/api$/,"");
const root=moduleType==="admission"?"/api":configured+"/api";
export const activeBranch=()=>sessionStorage.getItem(KEY)||"all";
const apiOrigin=()=>{try{return new URL(root,window.location.origin).origin}catch{return window.location.origin}};
const trusted=url=>{try{const u=new URL(url,window.location.origin);return u.pathname.startsWith("/api/")&&(u.origin===window.location.origin||u.origin===apiOrigin()||u.origin===prod[moduleType])&&!u.pathname.startsWith("/api/workspaces")}catch{return false}};
if(typeof window!=="undefined"&&!window.__ednexWorkspaceFetch){
  window.__ednexWorkspaceFetch=true;
  const original=window.fetch.bind(window);
  window.fetch=(input,init)=>{
    const url=typeof input==="string"?input:input instanceof URL?input.href:input.url;
    if(!trusted(url))return original(input,init);
    const headers=new Headers(init?.headers||(input instanceof Request?input.headers:undefined));
    headers.set("X-Ednex-Branch",activeBranch());
    return original(input,{...init,headers});
  };
}
axios.interceptors.request.use(config=>{
  const url=new URL(axios.getUri(config),window.location.origin).href;
  if(trusted(url)){config.headers=config.headers||{};config.headers["X-Ednex-Branch"]=activeBranch();}
  return config;
});
export const workspaceRequest=async(path="",options={})=>{
  const token=localStorage.getItem(tokenKey);
  const response=await fetch(root+"/workspaces"+path,{...options,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",...options.headers}});
  const body=await response.json();
  if(!response.ok||body.success===false)throw new Error(body.message||"Unable to load branches");
  return body.data;
};
export const useWorkspace=()=>useContext(WorkspaceContext);
export function WorkspaceGate({children}){
  const [state,setState]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const load=()=>{setError("");setState(null);workspaceRequest().then(data=>{
    if(!data.activeBranchId)throw new Error("No active branch is assigned to your account. Contact your school administrator.");
    sessionStorage.setItem(KEY,data.activeBranchId);
    // Let the Admission/Fees Axios integration read the current branch before
    // any protected child view is mounted.
    setState(data);
  }).catch(e=>setError(e.message));};
  useEffect(load,[]);
  const switchBranch=async branchId=>{
    setBusy(true);setError("");
    try{await workspaceRequest("/select",{method:"POST",body:JSON.stringify({branchId})});sessionStorage.setItem(KEY,branchId);window.location.assign("/dashboard");}
    catch(e){setError(e.message);setBusy(false);}
  };
  if(!state)return <div style={{minHeight:"72vh",display:"grid",placeItems:"center",padding:24}}><div style={{background:"#fff",padding:24,border:"1px solid #dce9e4",borderRadius:14,maxWidth:420}}><strong>{error?"Unable to open school workspace":"Loading school workspace…"}</strong>{error&&<><p style={{color:"#a12626"}}>{error}</p><button onClick={load}>Retry</button></>}</div></div>;
  return <WorkspaceContext.Provider value={{...state,switchBranch,busy,error}}>{children}</WorkspaceContext.Provider>;
}
export function WorkspaceSelector({collapsed=false}){
  const workspace=useWorkspace();
  if(!workspace)return null;
  const {branches,activeBranchId,canAll,switchBranch,busy,error}=workspace;
  if(!branches.length&&canAll)return null;
  return <div style={{padding:collapsed?"8px 5px":"12px 14px",borderBottom:"1px solid #e1ede9",background:"#f2faf7",flexShrink:0}}>
    {!collapsed&&<label htmlFor="ednex-workspace-select" style={{fontSize:10,display:"block",fontWeight:750,color:"#35665c",letterSpacing:".45px",marginBottom:6}}>SCHOOL WORKSPACE</label>}
    <select id="ednex-workspace-select" aria-label="Switch school branch" title="Switch school branch" disabled={busy} value={activeBranchId} onChange={e=>switchBranch(e.target.value)} style={{width:"100%",minWidth:0,padding:collapsed?"7px 1px":"8px",border:"1px solid #b8dcd2",borderRadius:8,background:"#fff",color:"#174e42",fontSize:12,fontWeight:650,textOverflow:"ellipsis"}}>
    {canAll&&<option value="all">All Branches</option>}{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>
    {error&&<small role="alert" style={{color:"#a12626"}}>{error}</small>}
  </div>;
}
