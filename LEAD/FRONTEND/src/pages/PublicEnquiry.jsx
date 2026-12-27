import React,{useEffect,useState} from 'react';
import {useParams} from 'react-router-dom';
import {activeBranch,useWorkspace} from '../workspace/Workspace.jsx';
import EdnexBrand from '../components/EdnexBrand.jsx';
import './PublicEnquiry.css';

const configured=(import.meta.env.VITE_API_URL||'').trim().replace(/\/+$/,'').replace(/\/api$/,'');
const root=(configured||(import.meta.env.PROD?'':'http://localhost:5000'))+'/api/enquiries';
async function api(path,options={},auth=false){
  const headers={...options.headers};
  if(auth){headers.Authorization='Bearer '+localStorage.getItem('authToken');headers['X-Ednex-Branch']=activeBranch();}
  const r=await fetch(root+path,{...options,headers,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
  const json=await r.json().catch(()=>({}));
  if(!r.ok||!json.success)throw Error(json.message||'Unable to complete the request. Please try again.');
  return json.data??json;
}
const initial={studentFirstName:'',studentLastName:'',dob:'',gender:'',grade:'',currentSchool:'',fatherFirstName:'',fatherLastName:'',fatherEmail:'',fatherPhone:'',occupation:'',company:'',motherFirstName:'',motherLastName:'',motherEmail:'',motherPhone:'',motherOccupation:'',motherCompany:'',branchId:'',source:'Public Enquiry Form',notes:'',website:'',consent:false};
const groups=[
 {heading:'Student details',fields:[['studentFirstName','First name','text',true],['studentLastName','Last name','text',true],['dob','Date of birth','date',true],['gender','Gender','select',true],['grade','Grade applying for','grade',true],['currentSchool','Current school','text',false]]},
 {heading:"Father’s details",fields:[['fatherFirstName','First name','text',true],['fatherLastName','Last name','text',true],['fatherEmail','Email address','email',true],['fatherPhone','Phone number','tel',true],['occupation','Occupation','text',false],['company','Company / organization','text',false]]},
 {heading:"Mother’s details",fields:[['motherFirstName','First name','text',false],['motherLastName','Last name','text',false],['motherEmail','Email address','email',false],['motherPhone','Phone number','tel',false],['motherOccupation','Occupation','text',false],['motherCompany','Company / organization','text',false]]}
];
function Field({name,label,type,required,form,set,options,readOnly=false}){
  let max=type==='tel'?30:type==='email'?100:name==='notes'?2000:100;
  return <label className="enquiry-field"><span>{label}{required&&<b className="enquiry-required"> *</b>}</span>
    {options?.length?<select value={form[name]} onChange={e=>set(name,e.target.value)} required={required} disabled={readOnly}><option value="">Select {label.toLowerCase()}</option>{options.map(x=><option key={typeof x==='string'?x:x.id} value={typeof x==='string'?x:x.id}>{typeof x==='string'?x:x.name}</option>)}</select>:type==='textarea'?<textarea maxLength={max} rows={4} value={form[name]} required={required} onChange={e=>set(name,e.target.value)}/>:<input type={type==='grade'||type==='select'?'text':type} maxLength={max} max={type==='date'?new Date().toISOString().slice(0,10):undefined} required={required} value={form[name]} onChange={e=>set(name,e.target.value)} readOnly={readOnly}/>}
  </label>;
}
export function PublicEnquiry(){
  const {token}=useParams();const [info,setInfo]=useState(null),[form,setForm]=useState(initial),[error,setError]=useState(''),[loading,setLoading]=useState(true),[sending,setSending]=useState(false),[done,setDone]=useState(false);
  useEffect(()=>{let alive=true;setLoading(true);setError('');setDone(false);api('/form/'+encodeURIComponent(token)).then(data=>{if(!alive)return;setInfo(data);setForm({...initial,branchId:data.lockedBranch||(data.branches.length===1?data.branches[0].id:'')});}).catch(e=>alive&&setError(e.message)).finally(()=>alive&&setLoading(false));return()=>{alive=false;};},[token]);
  const set=(name,value)=>setForm(prev=>({...prev,[name]:value,...(name==='branchId'?{grade:''}:{})}));
  const grades=(info?.classes||[]).filter(c=>form.branchId?c.branch_id===form.branchId:!c.branch_id).map(c=>c.name);
  async function submit(event){event.preventDefault();setError('');setSending(true);try{await api('/form/'+encodeURIComponent(token),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(form)});setDone(true);setForm(initial);window.scrollTo({top:0,behavior:'smooth'});}catch(e){setError(e.message);}finally{setSending(false);}}
  return <div className="enquiry-shell"><main className="enquiry-main">
   {loading?<section className="enquiry-card enquiry-center" role="status">Loading school enquiry form…</section>:!info?<section className="enquiry-card enquiry-center"><h1>Enquiry form unavailable</h1><p>{error}</p><p>Please ask the school admissions office for a new link.</p></section>:<>
    <header className="enquiry-header"><div className="enquiry-brandmark">{info.logo?<img src={info.logo} alt="School logo"/>:<span>{info.name.slice(0,1)}</span>}</div><div><div className="enquiry-school">{info.name}</div><div className="enquiry-place">{info.city||'School admissions'}</div></div></header>
    {done?<section className="enquiry-card enquiry-success" role="status"><div className="enquiry-tick">✓</div><h1>Enquiry received!</h1><p>Thank you for your interest in {info.name}. Our admissions team will contact you using the details you provided.</p><button className="enquiry-button secondary" onClick={()=>{setDone(false);setForm({...initial,branchId:info.lockedBranch||(info.branches.length===1?info.branches[0].id:'')});}}>Submit another enquiry</button></section>:<form onSubmit={submit}>
     <section className="enquiry-card enquiry-intro"><h1>Admission enquiry</h1><p>Complete the details below and our admissions team will get in touch with you.</p><span className="enquiry-required">* Required fields</span></section>
     {!!info.branches.length&&<section className="enquiry-card"><h2>School branch</h2>{info.lockedBranch?<p className="enquiry-locked">{info.branches[0]?.name}</p>:<Field name="branchId" label="Preferred branch" required form={form} set={set} options={info.branches}/>}</section>}
     {groups.map(group=><section className="enquiry-card" key={group.heading}><h2>{group.heading}</h2><div className="enquiry-grid">{group.fields.map(([name,label,type,required])=><Field key={name} name={name} label={label} type={type} required={required} form={form} set={set} options={name==='gender'?['Male','Female','Other']:name==='grade'?grades:null}/>)}</div></section>)}
     <section className="enquiry-card"><h2>Additional information</h2><div className="enquiry-grid"><Field name="source" label="How did you hear about us?" type="select" form={form} set={set} options={info.sources}/><div className="enquiry-field"><span>Assigned counselor</span><div className="enquiry-locked">School admissions team</div></div></div><Field name="notes" label="Notes / remarks" type="textarea" form={form} set={set}/><p className="enquiry-small">Your enquiry will be recorded as a new lead.</p></section>
     <section className="enquiry-card"><label className="enquiry-consent"><input type="checkbox" checked={form.consent} onChange={e=>set('consent',e.target.checked)} required/><span>I am the parent, guardian or an authorized representative. I consent to the school using the supplied information to respond to this admission enquiry.</span></label><label className="enquiry-trap" aria-hidden="true">Website<input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={e=>set('website',e.target.value)}/></label>
      {error&&<div role="alert" className="enquiry-error">{error}</div>}
      <button type="submit" disabled={sending} className="enquiry-button">{sending?'Submitting…':'Submit enquiry'}</button><p className="enquiry-small">Your information is sent to the school, not displayed publicly.</p></section>
    </form>}
   </>}
  </main><EdnexBrand/></div>;
}

export function EnquiryShare(){
 const workspace=useWorkspace();const [config,setConfig]=useState(null),[branch,setBranch]=useState(''),[owner,setOwner]=useState(''),[link,setLink]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[copied,setCopied]=useState('');
 useEffect(()=>{let live=true;api('/share',{},true).then(data=>{if(!live)return;setConfig(data);setBranch(data.current);setOwner(data.owner);}).catch(e=>live&&setError(e.message));return()=>{live=false;};},[workspace?.activeBranchId]);
 async function generate(){setBusy(true);setError('');setLink('');setCopied('');try{const data=await api('/share',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({branchId:branch,ownerId:owner})},true);setLink(window.location.origin+'/enquiry/'+data.token);}catch(e){setError(e.message);}finally{setBusy(false);}}
 const copy=async()=>{try{await navigator.clipboard.writeText(link);setCopied('Link copied.');}catch{setCopied('Select the link and copy it manually.');}};
 return <div className="enquiry-share"><div className="enquiry-share-heading"><h1>Share admission enquiry form</h1><p>Let parents submit new leads from their phone or computer. Submissions appear in your Lead dashboard.</p></div>
 <section className="enquiry-card"><h2>Create a shareable link</h2>{!config&&!error?<p>Loading workspace…</p>:config&&<><div className="enquiry-grid"><label className="enquiry-field"><span>School workspace</span><select value={branch} onChange={e=>{setBranch(e.target.value);setLink('');}}>{config.branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label><label className="enquiry-field"><span>Assign new leads to</span><select value={owner} onChange={e=>{setOwner(e.target.value);setLink('');}}>{config.counselors.map(c=><option key={c.id} value={c.id}>{c.name}{c.id===config.owner?' (you)':''}</option>)}</select></label></div><p className="enquiry-small">A branch-specific link locks the destination branch. An All Branches link lets parents choose from your school's active branches. The counselor remains internal.</p><button className="enquiry-button" disabled={busy||!branch||!owner} onClick={generate}>{busy?'Creating link…':'Generate link'}</button></>}{error&&<div role="alert" className="enquiry-error">{error}</div>}</section>
 {link&&<section className="enquiry-card"><h2>Share this form</h2><label className="enquiry-field"><span>Public link</span><input readOnly value={link} onFocus={e=>e.target.select()}/></label><div className="enquiry-actions"><button className="enquiry-button" onClick={copy}>Copy link</button><a className="enquiry-button secondary" href={link} target="_blank" rel="noopener noreferrer">Open form</a><a className="enquiry-button secondary" href={'https://wa.me/?text='+encodeURIComponent('Please fill out our school admission enquiry form: '+link)} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a></div>{copied&&<p role="status" className="enquiry-small">{copied}</p>}<p className="enquiry-small">Reusable link. It remains valid while the school, branch and selected staff retain access.</p></section>}
 <section className="enquiry-card"><h2>Included fields</h2><p>Student information, father and mother details, admission grade, branch, lead source and remarks. The lead is created as New and assigned to the selected counselor.</p></section></div>;
}
