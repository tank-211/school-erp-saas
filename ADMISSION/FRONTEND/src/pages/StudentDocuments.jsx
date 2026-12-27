import React,{useEffect,useState,useRef} from 'react';
import {useNavigate,useParams,Link} from 'react-router-dom';
import {FileText,Search,Upload,Eye,Download,ArrowLeft,FolderOpen,ChevronLeft,ChevronRight,CheckCircle,AlertTriangle} from 'lucide-react';
import {unzipSync} from 'fflate';
import {getToken} from '../utils/authToken.js';
import {activeBranch,useWorkspace} from '../workspace/Workspace.jsx';

const types={
 birth_certificate:'Birth Certificate',aadhaar_card:'Aadhaar Card',passport_photos:'Passport Photos',transfer_certificate:'Transfer Certificate',previous_report_card:'Previous Report Card',address_proof:'Address Proof',parent_id_proof:'Parent ID Proof',student_photo:'Student Photo',previous_marksheet:'Previous Marksheet',father_id_proof:'Father ID Proof',mother_id_proof:'Mother ID Proof',other:'Other'
};
const mandatory=Object.keys(types).slice(0,7);
const norm=t=>t==='aadhar_card'?'aadhaar_card':t;
const api=(import.meta.env.VITE_API_URL||(import.meta.env.PROD?'https://ednex-admission.onrender.com':'' )).trim().replace(/\/+$/,'').replace(/\/api$/,'');
const root=api+'/api/student-documents';
async function request(path='',options={}){
 const headers={Authorization:'Bearer '+getToken(),'X-Ednex-Branch':activeBranch(),...options.headers};
 const r=await fetch(root+path,{...options,headers});
 const data=await r.json().catch(()=>({}));
 if(!r.ok||data.success===false)throw new Error(data.message||'Request failed. Please retry.');
 return data.data??data;
}
async function upload(id,type,file,replace=false){
 const body=new FormData();body.append('documentType',type);body.append('replace',String(replace));body.append('file',file);
 return request('/'+id+'/upload',{method:'POST',body});
}
async function openDocument(studentId,doc,download){
 const w=download?null:window.open('about:blank','_blank');
 if(w)w.opener=null;
 try{
  const r=await fetch(root+'/'+studentId+'/files/'+doc.source+'/'+doc.id+(download?'?download=1':''),{headers:{Authorization:'Bearer '+getToken(),'X-Ednex-Branch':activeBranch()}});
  if(!r.ok){const a=await r.json().catch(()=>({}));throw Error(a.message||'File unavailable.');}
  const blob=await r.blob(),url=URL.createObjectURL(blob);
  if(download){const link=document.createElement('a');link.href=url;link.download=doc.file_name||'document';link.click();}
  else if(w)w.location.href=url;else {const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener';a.click();}
  setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(e){w?.close();throw e;}
}
const date=value=>value?new Date(value).toLocaleDateString('en-IN'):'—';
const pill=(ok)=>({fontSize:12,borderRadius:20,padding:'5px 9px',fontWeight:650,background:ok?'#e4f5ea':'#fff3d9',color:ok?'#167044':'#9b6714',whiteSpace:'nowrap'});
const card={border:'1px solid #dce7e5',borderRadius:14,background:'#fff',padding:20,marginBottom:18};
const label={fontSize:12,color:'#64748b',textTransform:'uppercase',letterSpacing:'.03em'};
const btn='btn btn-ghost';
export function StudentDocuments(){
 const {studentId}=useParams(),navigate=useNavigate(),workspace=useWorkspace();
 const [query,setQuery]=useState(''),[page,setPage]=useState(1),[list,setList]=useState(null),[profile,setProfile]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[showBulk,setShowBulk]=useState(false),[refresh,setRefresh]=useState(0);
 const chosen=workspace?.branches?.find(x=>x.id===workspace.activeBranchId)?.name||'All Branches';
 useEffect(()=>{let live=true;setError('');setList(null);setProfile(null);const timer=setTimeout(()=>{(studentId?request('/'+studentId):request('?q='+encodeURIComponent(query)+'&page='+page)).then(d=>{if(live)studentId?setProfile(d):setList(d);}).catch(e=>live&&setError(e.message));},studentId?0:250);return()=>{live=false;clearTimeout(timer);};},[query,page,studentId,refresh]);
 async function save(type,file,replace){
  if(!file)return;
  if(replace&&!window.confirm('Replace the current file for this document?'))return;
  setBusy(true);setError('');setNotice('');
  try{await upload(studentId,type,file,replace);setNotice(types[type]+' uploaded successfully.');setRefresh(x=>x+1);}
  catch(e){setError(e.message);}finally{setBusy(false);}
 }
 async function fileAction(doc,download){setError('');try{await openDocument(studentId,doc,download);}catch(e){setError(e.message);}}
 const student=profile?.student,docs=profile?.documents||[];
 return <div className="page">
  <div className="page-header" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
   <div>{studentId&&<Link to="/student-documents" className={btn}><ArrowLeft size={16}/> All students</Link>}<h1 className="page-title">{studentId?'Student Profile':'Students & Documents'}</h1><p className="page-sub">{chosen} · Private digital student records</p></div>
   {!studentId&&<button className="btn btn-primary" onClick={()=>setShowBulk(x=>!x)}><Upload size={17}/> {showBulk?'Close bulk upload':'Bulk document upload'}</button>}
  </div>
  {error&&<div role="alert" style={{...card,color:'#a12626',background:'#fff2f2'}}><AlertTriangle size={16}/> {error}</div>}
  {notice&&<div role="status" style={{...card,color:'#166534',background:'#eefbf2'}}><CheckCircle size={16}/> {notice}</div>}
  {!studentId&&showBulk&&<BulkUploader onDone={()=>setRefresh(x=>x+1)}/>}
  {!studentId&&<section style={card}>
    <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:16}}><Search size={20}/><input className="form-input" value={query} placeholder="Search by name, GR number or admission number" onChange={e=>{setQuery(e.target.value);setPage(1);}} aria-label="Search students"/></div>
    {!list?<p>{error?'Unable to load students.':'Loading students…'}</p>:<><div style={{overflowX:'auto'}}><table className="table"><thead><tr><th>Student</th><th>GR No.</th><th>Admission No.</th><th>Branch</th><th>Class / Section</th><th>Digital documents</th><th/></tr></thead><tbody>{list.students.map(s=><tr key={s.id}><td><strong>{s.name}</strong></td><td>{s.general_register_no||'—'}</td><td>{s.admission_number}</td><td>{s.branch_name||'Unassigned'}</td><td>{[s.class_name,s.section_name].filter(Boolean).join(' / ')||'—'}</td><td><span style={pill(s.document_count>0)}>{s.document_count} uploaded</span></td><td><button className={btn} onClick={()=>navigate('/student-documents/'+s.id)}><FolderOpen size={16}/> Profile</button></td></tr>)}</tbody></table>{!list.students.length&&<p style={{padding:20}}>No students in this workspace match your search.</p>}</div><div style={{display:'flex',justifyContent:'flex-end',alignItems:'center',gap:10,marginTop:16}}><button className={btn} disabled={page<=1} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={16}/> Previous</button><span>Page {page}</span><button className={btn} disabled={!list.hasMore} onClick={()=>setPage(p=>p+1)}>Next <ChevronRight size={16}/></button></div></>}
  </section>}
  {studentId&&!student&&!error&&<p>Loading student profile…</p>}
  {student&&<><section style={card}><div style={{display:'flex',alignItems:'center',gap:14,marginBottom:20}}><div style={{width:54,height:54,borderRadius:14,background:'#0f766e',color:'white',display:'grid',placeItems:'center',fontSize:20,fontWeight:700}}>{student.first_name?.[0]}{student.last_name?.[0]}</div><div><h2 style={{margin:0}}>{[student.first_name,student.middle_name,student.last_name].filter(Boolean).join(' ')}</h2><p style={{margin:'4px 0',color:'#64748b'}}>{student.branch_name||'Unassigned'} · {student.status||'Student'}</p></div></div><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(145px,1fr))',gap:18}}>{[['GR Number',student.general_register_no],['Admission No.',student.admission_number],['Class',student.class_name],['Section',student.section_name],['Date of Birth',date(student.date_of_birth)],['Admission Date',date(student.admission_date)],['Gender',student.gender],['Phone',student.phone],['Email',student.email],['Address',[student.address,student.city,student.state].filter(Boolean).join(', ')]].map(([l,v])=><div key={l}><div style={label}>{l}</div><div style={{marginTop:4,overflowWrap:'anywhere'}}>{v||'—'}</div></div>)}</div></section>
  <section style={card}><div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap',marginBottom:16}}><div><h2 style={{margin:0}}>Document checklist</h2><p style={{color:'#64748b',fontSize:13,margin:'5px 0'}}>Scans, originals received and outstanding records. PDF or image, max 5 MB.</p></div><span style={pill(true)}>{mandatory.filter(t=>docs.some(d=>norm(d.document_type)===t&&d.has_file)).length} / 7 digitally uploaded</span></div>
   {Object.entries(types).map(([type,name])=>{const records=docs.filter(d=>norm(d.document_type)===type);const current=records.find(d=>d.admission_id===student.admission_id&&d.source==='admission');const file=records.find(d=>d.has_file);return <div key={type} style={{display:'flex',alignItems:'center',gap:12,padding:'13px 0',borderTop:'1px solid #e5ecea',flexWrap:'wrap'}}><FileText color="#0f766e" size={22}/><div style={{flex:'1 1 170px'}}><strong>{name}</strong><div style={{fontSize:12,color:'#64748b',overflowWrap:'anywhere'}}>{file?.file_name|| (records.length?'Received / number recorded':'No digital copy')}</div></div><span style={pill(!!file)}>{file?'File recorded':records.length?'Received':'Pending'}</span>{file&&<><button className={btn} onClick={()=>fileAction(file,false)}><Eye size={16}/> View</button><button className={btn} onClick={()=>fileAction(file,true)}><Download size={16}/> Download</button></>}{profile.canEdit&&student.admission_id&&<label className="btn btn-primary" style={{cursor:busy?'not-allowed':'pointer',opacity:busy?0.5:1}}><Upload size={16}/>{current?.has_file?'Replace':'Upload'}<input hidden type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';save(type,f,!!current?.has_file);}}/></label>}</div>})}
  </section>
  {docs.length>0&&<section style={card}><h2>All document records</h2><div style={{overflowX:'auto'}}><table className="table"><thead><tr><th>Category</th><th>File / Record</th><th>Admission date</th><th>Source</th><th>Actions</th></tr></thead><tbody>{docs.map(d=><tr key={d.source+d.id+d.admission_id}><td>{types[norm(d.document_type)]||d.document_type}</td><td>{d.file_name||'Number recorded'}</td><td>{date(d.admission_date)}</td><td>{d.source}</td><td>{d.has_file?<><button className={btn} onClick={()=>fileAction(d,false)}><Eye size={16}/> View</button><button className={btn} onClick={()=>fileAction(d,true)}><Download size={16}/></button></>:'No scan'}</td></tr>)}</tbody></table></div></section>}</>}
 </div>;
}
function BulkUploader({onDone}){
 const [items,setItems]=useState([]),[err,setErr]=useState(''),[working,setWorking]=useState(false),[replace,setReplace]=useState(false);
 const fileRef=useRef();
 async function prepare(files){
  setErr('');setItems([]);setWorking(true);
  try{
   let extracted=[];let total=0;
   const add=(name,bytes)=>{if(bytes.size>5*1024*1024)throw Error(name+' exceeds 5 MB');total+=bytes.size;if(total>50*1024*1024||extracted.length>=100)throw Error('Use at most 100 files and 50 MB per batch.');extracted.push({name,file:bytes});};
   for(const file of files){
    if(!file.name.toLowerCase().endsWith('.zip')){add(file.name,file);continue;}
    if(file.size>50*1024*1024)throw Error('ZIP exceeds 50 MB.');
    let bytesDeclared=0,count=0;
    const entries=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:f=>{const name=f.name;if(name.endsWith('/')||name.startsWith('__MACOSX/')||name.split('/').pop().startsWith('.'))return false;if(!/\.(pdf|jpe?g|png|webp)$/i.test(name))return false;bytesDeclared+=f.originalSize;count++;if(f.originalSize>5*1024*1024||bytesDeclared>50*1024*1024||count>100)throw Error('ZIP exceeds file or uncompressed size limits.');return true;}});
    for(const [name,data] of Object.entries(entries)){const base=name.split('/').pop();add(base,new File([data],base));}
   }
   if(!extracted.length)throw Error('No supported files found.');
   let rows=extracted.map((f,i)=>{const m=f.name.match(/^(.+?)__(.+)\.(pdf|jpg|jpeg|png|webp)$/i);const type=norm(m?.[2]?.toLowerCase());return {...f,i,identifier:m?.[1],type,error:!m||!types[type]?'Use GR-or-AdmissionNo__document_type.pdf':null};});
   const ids=[...new Set(rows.filter(r=>!r.error).map(r=>r.identifier))];
   const matches=ids.length?await request('/match',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifiers:ids})}):[];
   const lookup=new Map(matches.map(m=>[m.identifier,m]));const keys=new Set();
   rows=rows.map(r=>{if(r.error)return r;const m=lookup.get(r.identifier);if(!m?.student)return {...r,error:m?.error||'Student not found'};const key=m.student.id+':'+r.type;if(keys.has(key))return {...r,error:'Duplicate student/document in this batch'};keys.add(key);return {...r,student:m.student,status:'Ready'};});setItems(rows);
  }catch(e){setErr(e.message);}finally{setWorking(false);}
 }
 async function commit(){
  if(replace&&!window.confirm('Replace existing files for matching document categories?'))return;
  setWorking(true);setErr('');
  for(const r of items.filter(i=>i.student&&!i.error&&i.status==='Ready')){
   try{await upload(r.student.id,r.type,r.file,replace);setItems(all=>all.map(i=>i.i===r.i?{...i,status:'Uploaded'}:i));}
   catch(e){setItems(all=>all.map(i=>i.i===r.i?{...i,status:'Failed',error:e.message}:i));}
  }
  setWorking(false);onDone();
 }
 return <section style={card}>
  <h2 style={{marginTop:0}}>Bulk document upload</h2><p>Choose a ZIP or multiple PDFs/images. Name every file using the student's exact GR or admission number, two underscores, and document category.</p>
  <div style={{padding:12,background:'#edf8f5',borderRadius:8}}><code>GR001__birth_certificate.pdf</code><br/><code>GR001__aadhaar_card.jpg</code><br/><small>Categories: {Object.keys(types).join(', ')}</small></div>
  <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',margin:'15px 0'}}><button className="btn btn-primary" disabled={working} onClick={()=>fileRef.current.click()}><Upload size={16}/> Choose ZIP or files</button><input ref={fileRef} hidden type="file" multiple accept=".zip,.pdf,.jpg,.jpeg,.png,.webp" onChange={e=>{prepare(Array.from(e.target.files));e.target.value='';}}/><span>100 files / 50 MB per batch · 5 MB each</span><label><input type="checkbox" checked={replace} disabled={working} onChange={e=>setReplace(e.target.checked)}/> Replace existing files</label></div>
  {err&&<p role="alert" style={{color:'#b91c1c'}}>{err}</p>}{working&&<p role="status">Processing files…</p>}
  {items.length>0&&<><div style={{overflowX:'auto'}}><table className="table"><thead><tr><th>File</th><th>Matched student</th><th>Category</th><th>Status</th></tr></thead><tbody>{items.map(r=><tr key={r.i}><td>{r.name}</td><td>{r.student?.name||'—'}</td><td>{types[r.type]||'—'}</td><td style={{color:r.error?'#a12626':'#167044'}}>{r.error||r.status}</td></tr>)}</tbody></table></div><button className="btn btn-primary" disabled={working||!items.some(i=>i.status==='Ready')} onClick={commit}>Upload {items.filter(i=>i.status==='Ready').length} matched documents</button></>}
 </section>;
}
