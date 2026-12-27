import { useWorkspace,workspaceRequest } from "../workspace/Workspace.jsx";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { getAuthHeader } from "../utils/authToken";
import { useAuth } from "../context/AuthContext.jsx";
import { fetchSetupOverview } from "../services/setupService";
import "../style.css";

const FIELDS = [
  ["email", "Contact Email", "email"],
  ["phone", "Contact Phone", "tel"],
  ["principal_name", "Principal", "text"],
  ["address", "Address", "text"],
  ["city", "City", "text"],
  ["state", "State", "text"],
  ["postal_code", "Postal Code", "text"],
  ["country", "Country", "text"],
];

const Message = ({ ok, text }) =>
  text ? (
    <div
      style={{
        marginBottom: 12,
        padding: 10,
        borderRadius: 6,
        fontSize: 13,
        background: ok ? "#dcfce7" : "#fee2e2",
        color: ok ? "#166534" : "#991b1b",
      }}
    >
      {text}
    </div>
  ) : null;

export function Settings() {
  const { user } = useAuth();
  const workspace=useWorkspace(); const branchMode=workspace?.activeBranchId!=="all";
  const canManage=workspace?.canManage&&!branchMode;
  const [staff,setStaff]=useState([]),[assigned,setAssigned]=useState({}),[staffMsg,setStaffMsg]=useState(null);
  const loadStaff=()=>workspaceRequest("/members").then(r=>{setStaff(r.users);setAssigned(Object.fromEntries(r.users.map(u=>[u.id,r.assignments.filter(a=>a.user_id===u.id).map(a=>a.branch_id)])));}).catch(e=>setStaffMsg({ok:false,text:e.message}));
  useEffect(()=>{if(canManage)loadStaff();},[canManage]);
  const saveStaff=async id=>{try{await workspaceRequest("/members/"+id,{method:"PUT",body:JSON.stringify({branchIds:assigned[id]||[]})});setStaffMsg({ok:true,text:"Branch access saved."});}catch(e){setStaffMsg({ok:false,text:e.message});}};
  const isAdmin = user?.role === "admin";
  const [tab, setTab] = useState("general");
  const [school, setSchool] = useState(null);
  const [form, setForm] = useState({});
  const [activeYear, setActiveYear] = useState(null);
  const [schoolMsg, setSchoolMsg] = useState(null);
  const [saving, setSaving] = useState(false);
  const [logo,setLogo]=useState(null);
  const [logoMsg,setLogoMsg]=useState(null);
  const [branches,setBranches]=useState([]);
  const [branchForm,setBranchForm]=useState({name:"",address:"",email:"",phone:"",active:true});
  const [branchMsg,setBranchMsg]=useState(null);
  const loadBranches=()=>axios.get("/api/schools/me/branches",{headers:getAuthHeader()}).then(r=>setBranches(r.data.data||[])).catch(e=>setBranchMsg({ok:false,text:e.response?.data?.message||e.message}));
  const uploadLogo=async e=>{
    const file=e.target.files?.[0]; if(!file)return;
    if(!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size>512000){setLogoMsg({ok:false,text:"Choose a PNG, JPG or WebP image under 500 KB."});return;}
    try{
      const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
      await axios.put("/api/schools/me/logo",{logo:data},{headers:getAuthHeader()});
      window.dispatchEvent(new Event("school-updated"));
      setLogo(data);setLogoMsg({ok:true,text:"Logo saved. It will appear on new and existing receipt views."});
    }catch(err){setLogoMsg({ok:false,text:err.response?.data?.message||err.message});}
    finally{e.target.value="";}
  };
  const saveBranch=async e=>{
    e.preventDefault();
    try{
      const url="/api/schools/me/branches"+(branchForm.id?"/"+branchForm.id:"");
      await axios[branchForm.id?"put":"post"](url,branchForm,{headers:getAuthHeader()});
      setBranchForm({name:"",address:"",email:"",phone:"",active:true});setBranchMsg({ok:true,text:"Branch saved."});await loadBranches();
    }catch(err){setBranchMsg({ok:false,text:err.response?.data?.message||err.message});}
  };
  const [pwMsg, setPwMsg] = useState(null);
  const [pwSaving, setPwSaving] = useState(false);

  useEffect(() => {
    axios
      .get("/api/schools/me", { headers: getAuthHeader() })
      .then((res) => {
        const data = res.data?.data || {};
        setSchool(data);
        setForm(Object.fromEntries(FIELDS.map(([k]) => [k, data[k] || ""])));
      })
      .catch((err) => setSchoolMsg({ ok: false, text: err.response?.data?.message || err.message }));
    axios.get("/api/schools/me/logo",{headers:getAuthHeader()}).then(r=>setLogo(r.data.data?.logo)).catch(e=>setLogoMsg({ok:false,text:e.response?.data?.message||e.message}));
    loadBranches();
    fetchSetupOverview()
      .then((o) => setActiveYear(o?.checklist?.active_year || null))
      .catch(() => setActiveYear(null));
  }, []);

  const saveSchool = async (e) => {
    e.preventDefault();
    try {
      setSaving(true);
      setSchoolMsg(null);
      const res = await axios.put("/api/schools/me", form, { headers: getAuthHeader() });
      window.dispatchEvent(new Event("school-updated"));
      setSchool(res.data?.data || school);
      setSchoolMsg({ ok: true, text: res.data?.message || "Saved" });
    } catch (err) {
      setSchoolMsg({ ok: false, text: err.response?.data?.message || err.message });
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    const formEl = e.target;
    const current = formEl.oldPass.value;
    const next = formEl.newPass.value;
    if (next !== formEl.confirmPass.value) {
      setPwMsg({ ok: false, text: "The new passwords do not match" });
      return;
    }
    try {
      setPwSaving(true);
      setPwMsg(null);
      const res = await axios.post(
        "/api/auth/change-password",
        { current_password: current, new_password: next },
        { headers: getAuthHeader() },
      );
      setPwMsg({ ok: true, text: res.data?.message || "Password changed" });
      formEl.reset();
    } catch (err) {
      setPwMsg({ ok: false, text: err.response?.data?.message || err.message });
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div><h1 className="page-title">Settings</h1><p className="page-sub">School details and your account</p></div>
      </div>

      <div className="tabs">
        {[["general", branchMode?"Branch Profile":"School"], ...(canManage?[["branches","Branches"],["staff","Branch Access"]]:[]), ["security", "My Password"]].map(([t, label]) => (
          <button key={t} className={`tab-btn ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "general" && (
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">School Information</div>
              <div className="card-sub">
                {isAdmin ? "Contact details can be edited by school admins." : "Only a school admin can change these."}
              </div>
            </div>
          </div>
          <div className="card-body">
            <Message {...(schoolMsg || {})} />
            <div className="form-group mb-3">
              <label className="form-label">School Logo</label>
              <div style={{display:"flex",gap:16,alignItems:"center",flexWrap:"wrap"}}>
                {logo?<img src={logo} alt="School logo" style={{width:96,height:96,objectFit:"contain",border:"1px solid #ddd",borderRadius:8}}/>:<span>No logo uploaded</span>}
                {isAdmin&&<div><input className="form-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadLogo}/><small>PNG, JPG or WebP, maximum 500 KB.</small></div>}
              </div><Message {...(logoMsg||{})}/>
            </div>
            <form onSubmit={saveSchool}>
              <div className="grid-2 gap-3 mb-3">
                <div className="form-group">
                  <label className="form-label">School Name</label>
                  <input className="form-input" value={school?.name || ""} readOnly disabled />
                  <div className="form-hint">Set by the platform when the school was created.</div>
                </div>
                <div className="form-group">
                  <label className="form-label">Active Academic Year</label>
                  <input className="form-input" value={activeYear?.year_name || "None set"} readOnly disabled />
                  {isAdmin && <div className="form-hint"><Link to="/admin/setup">Change in School Setup</Link></div>}
                </div>
                {FIELDS.filter(([key])=>!branchMode||["address","email","phone"].includes(key)).map(([key, label, type]) => (
                  <div className="form-group" key={key}>
                    <label className="form-label">{label}</label>
                    <input
                      className="form-input"
                      type={type}
                      value={form[key] || ""}
                      disabled={!isAdmin}
                      onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                    />
                  </div>
                ))}
              </div>
              {isAdmin && (
                <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !school}>
                  {saving ? "Saving..." : "Save Changes"}
                </button>
              )}
            </form>
          </div>
        </div>
      )}

      {tab === "branches" && (
        <div className="card"><div className="card-header"><div><div className="card-title">School Branches</div><div className="card-sub">Create or update branches here. Inactive branches retain existing records.</div></div></div>
          <div className="card-body"><Message {...(branchMsg||{})}/>
            <div style={{display:"grid",gap:10,marginBottom:20}}>{branches.length===0&&<p>No branches added yet.</p>}{branches.map(b=><div key={b.id} style={{display:"flex",alignItems:"center",justifyContent:"space-between",border:"1px solid #e2e8f0",padding:12,borderRadius:8,gap:8}}><div><strong>{b.name}</strong> <small>{b.active?"Active":"Inactive"}</small><div>{[b.address,b.email,b.phone].filter(Boolean).join(" · ")}</div></div>{isAdmin&&<button className="btn btn-secondary btn-sm" onClick={()=>setBranchForm({...b,address:b.address||"",email:b.email||"",phone:b.phone||""})}>Edit</button>}</div>)}</div>
            {isAdmin&&<form onSubmit={saveBranch}><h3>{branchForm.id?"Edit branch":"Add branch"}</h3><div className="grid-2 gap-3 mb-3">{[["name","Branch Name","text"],["address","Address","text"],["email","Email","email"],["phone","Phone","tel"]].map(([key,label,type])=><div className="form-group" key={key}><label className="form-label">{label}</label><input className="form-input" type={type} required={key==="name"} value={branchForm[key]} onChange={e=>setBranchForm(f=>({...f,[key]:e.target.value}))}/></div>)}</div>{branchForm.id&&<label><input type="checkbox" checked={branchForm.active} onChange={e=>setBranchForm(f=>({...f,active:e.target.checked}))}/> Active branch</label>}<div style={{display:"flex",gap:10,marginTop:12}}><button className="btn btn-primary" type="submit">Save Branch</button>{branchForm.id&&<button className="btn btn-secondary" type="button" onClick={()=>setBranchForm({name:"",address:"",email:"",phone:"",active:true})}>Cancel</button>}</div></form>}
          </div></div>
      )}
      {tab==="staff"&&canManage&&<div className="card"><div className="card-header"><div className="card-title">Branch Access</div></div><div className="card-body"><Message {...(staffMsg||{})}/><p>Select branches for each active user. No selection retains school-wide access. Class names must remain unique across the school.</p>{staff.filter(u=>u.id!==workspace.userId).map(u=><div key={u.id} style={{border:"1px solid #dce8e2",borderRadius:8,padding:12,marginBottom:10}}><strong>{u.name} · {u.role}</strong><div style={{display:"flex",gap:12,flexWrap:"wrap",margin:"10px 0"}}>{workspace.branches.map(b=><label key={b.id}><input type="checkbox" checked={(assigned[u.id]||[]).includes(b.id)} onChange={e=>setAssigned(p=>({...p,[u.id]:e.target.checked?[...(p[u.id]||[]),b.id]:(p[u.id]||[]).filter(x=>x!==b.id)}))}/> {b.name}</label>)}</div><button type="button" className="btn btn-primary btn-sm" onClick={()=>saveStaff(u.id)}>Save access</button></div>)}</div></div>}
      {tab === "security" && (
        <div className="card">
          <div className="card-header"><div className="card-title">Change Password</div></div>
          <div className="card-body">
            <Message {...(pwMsg || {})} />
            <form onSubmit={changePassword} style={{ maxWidth: 420 }}>
              <div className="form-group mb-3">
                <label className="form-label">Current Password</label>
                <input type="password" name="oldPass" className="form-input" autoComplete="current-password" required />
              </div>
              <div className="form-group mb-3">
                <label className="form-label">New Password</label>
                <input type="password" name="newPass" className="form-input" autoComplete="new-password" required minLength={8} />
              </div>
              <div className="form-group mb-3">
                <label className="form-label">Confirm New Password</label>
                <input type="password" name="confirmPass" className="form-input" autoComplete="new-password" required minLength={8} />
              </div>
              <button type="submit" className="btn btn-primary" disabled={pwSaving}>
                {pwSaving ? "Updating..." : "Update Password"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
