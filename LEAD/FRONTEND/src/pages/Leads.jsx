import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { leadsAPI, reportsAPI, communicationAPI, usersAPI } from '../services/api'
import './Leads.css'
import { useSearchParams, useNavigate } from "react-router-dom";
import * as XLSX from "xlsx";
import { saveAs } from "file-saver";

const API_URL = import.meta.env.VITE_API_URL;
// Filter labels -> backend stage (the backend matches every status in the stage)
const statusMapUIToBackend = {
  New: "new",
  Contacted: "contacted",
  Qualified: "qualified",
  Admitted: "admitted",
  Lost: "lost",
};
const STAGE_LABEL = {
  new: "New", pending: "New", contacted: "Contacted", interested: "Qualified", qualified: "Qualified",
  converted: "Admitted", admitted: "Admitted", inactive: "Lost", lost: "Lost", "not-interested": "Lost",
};

const mapLead = (lead) => ({
  id: lead.id,
  branchId: lead.branchId || "",
  name: lead.name || "Unnamed lead",
  phone: lead.phone || "—",
  email: lead.email || "—",
  grade: lead.grade || "—",
  source: lead.source || "Unknown",
  status: STAGE_LABEL[lead.status] || "New",
  counselor: lead.counselor || "Unassigned",
  assignedTo: lead.assignedTo ? String(lead.assignedTo) : "",
  lastContact: lead.lastContactedAt ? new Date(lead.lastContactedAt).toLocaleDateString("en-IN") : "Not yet",
});

const mapStatus = (status) => {
  const map = {
    new: "New",
    qualified: "Qualified",
    converted: "Enrolled",
    lost: "Lost",
  };

  return map[status] || "New";
};

const capitalize = (str) =>
  str ? str.charAt(0).toUpperCase() + str.slice(1) : "";

const formatDate = (date) =>
  new Date(date).toLocaleDateString();

const statusMap = { New: 'badge-blue', Contacted: 'badge-gray', Qualified: 'badge-green', Admitted: 'badge-green', Lost: 'badge-red' }

export default function Leads() {
  const [viewMode, setViewMode] = useState('list')
  const [leadsData, setLeadsData] = useState([]);
  const [leadsLoading, setLeadsLoading] = useState(true);
  const [leadsError, setLeadsError] = useState('');
  const [statsError, setStatsError] = useState('');
  const [lookupsError, setLookupsError] = useState('');
  const [usersError, setUsersError] = useState('');
  const [assigningLeadId, setAssigningLeadId] = useState(null);
  const [openCommunicationLeadId, setOpenCommunicationLeadId] = useState(null);
  const [communicationMenuPosition, setCommunicationMenuPosition] = useState({ top: 0, left: 0 });
  const communicationMenuRef = useRef(null);
  const communicationTriggerRef = useRef(null);
  const [users, setUsers] = useState([]);
  const [communicationHistory, setCommunicationHistory] = useState({});
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('search') || '')
  const [filters, setFilters] = useState({ status: 'All Statuses', source: 'All Sources', grade: 'All Grades', counselor: 'All Counselors', date: 'All Time', branch: '' })
  // Sources and classes for the filters, from the school's own data
  const [lookups, setLookups] = useState({ sources: [], classes: [] })
  useEffect(() => {
    let active = true;
    reportsAPI.lookups()
      .then((res) => {
        if (active) {
          setLookups(res.data || { sources: [], classes: [] });
          setLookupsError('');
        }
      })
      .catch((error) => {
        if (active) setLookupsError(error.message || 'Could not load filter options.');
      });
    return () => { active = false; };
  }, [])
  // Keys returned by GET /leads/stats: pending = new stage, admitted = enrolled
  const [stats, setStats] = useState({
    total: 0,
    pending: 0,
    qualified: 0,
    admitted: 0,
  })
  // Bumped when the Add Lead modal saves, so the list and the cards reload
  const [refreshKey, setRefreshKey] = useState(0)
  useEffect(() => {
    const onLeadsChanged = () => setRefreshKey((k) => k + 1)
    window.addEventListener('leads:changed', onLeadsChanged)
    const onFocus=()=>{if(document.visibilityState==='visible')onLeadsChanged();};
    window.addEventListener('focus',onFocus);
    const timer=setInterval(onFocus,60000);
    return () => {window.removeEventListener('leads:changed', onLeadsChanged);window.removeEventListener('focus',onFocus);clearInterval(timer);}
  }, [])
  const filtered = leadsData;
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const selectedLeadId = searchParams.get("leadId");
  useEffect(() => {
    const closeMenu = (event) => {
      if (
        communicationMenuRef.current?.contains(event.target) ||
        communicationTriggerRef.current?.contains(event.target)
      ) return;
      setOpenCommunicationLeadId(null);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        setOpenCommunicationLeadId(null);
        communicationTriggerRef.current?.focus();
      }
    };
    const closeOnViewportChange = () => setOpenCommunicationLeadId(null);
    document.addEventListener("pointerdown", closeMenu);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", closeOnViewportChange);
    window.addEventListener("scroll", closeOnViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", closeMenu);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", closeOnViewportChange);
      window.removeEventListener("scroll", closeOnViewportChange, true);
    };
  }, []);
  const toggleCommunicationMenu = (event, leadId) => {
    event.stopPropagation();
    if (openCommunicationLeadId === leadId) {
      setOpenCommunicationLeadId(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 184;
    const menuHeight = 176;
    const gap = 8;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const top = rect.top >= menuHeight + gap + 8
      ? rect.top - menuHeight - gap
      : Math.min(rect.bottom + gap, window.innerHeight - menuHeight - 8);
    communicationTriggerRef.current = event.currentTarget;
    setCommunicationMenuPosition({ top, left });
    setOpenCommunicationLeadId(leadId);
  };
  const openLeadCommunication = (lead, channel) => {
    const params = new URLSearchParams({ leadId: String(lead.id), leadName: lead.name || "", channel });
    navigate("/communication?" + params.toString());
    setOpenCommunicationLeadId(null);
  };
    useEffect(() => {
    if (selectedLeadId) {
      setTimeout(() => {
        document
          .getElementById(`lead-${selectedLeadId}`)
          ?.scrollIntoView({
            behavior: "smooth",
            block: "center"
          });
      }, 500);
    }
  }, [selectedLeadId, leadsData]);
  const newLeads = leadsData.filter(l => l.status === "New").length;
  const qualifiedLeads = leadsData.filter(l => l.status === "Qualified").length;
  const enrolledLeads = leadsData.filter(l => l.status === "Enrolled").length;
  const statCards = [
    { label: 'Total Leads', value: stats?.total || 0, color: '#3b82f6', bg: '#eff6ff', Icon: UsersIcon },
    { label: 'New Leads', value: stats?.pending || 0, color: '#10b981', bg: '#d1fae5', Icon: TrendIcon },
    { label: 'Qualified Leads', value: stats?.qualified || 0, color: '#f59e0b', bg: '#fef3c7', Icon: FireIcon },
    { label: 'Enrolled', value: stats?.admitted || 0, color: '#8b5cf6', bg: '#f5f3ff', Icon: TargetIcon },
  ];
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const fetchHistory = async (leadId) => {
    try {
      const res = await communicationAPI.getHistory(leadId, { limit: 5 });
      setCommunicationHistory((prev) => ({
        ...prev,
        [leadId]: res.data?.communications || [],
      }));
    } catch (err) {
      console.error(`Could not load communication history for lead ${leadId}:`, err);
      setCommunicationHistory((prev) => ({ ...prev, [leadId]: [] }));
    }
  };

  useEffect(() => {
    let active = true;
    const fetchLeads = async () => {
      setLeadsLoading(true);
      setLeadsError('');
      try {
      const apiFilters = {};
      if (search.trim()) {
        apiFilters.search = search;
      }

      if (filters.branch) apiFilters.branchId=filters.branch;
      if (filters.status !== "All Statuses") {
          apiFilters.status =
              statusMapUIToBackend[filters.status];
      }

      if (filters.source !== "All Sources") {
          apiFilters.source = filters.source;
      }

      if (filters.grade !== "All Grades") {
          apiFilters.grade = filters.grade;
      }

      if (filters.counselor !== "All Counselors") {

          const selectedUser = users.find(
              user => user.name === filters.counselor
          );

          if (selectedUser) {
              apiFilters.counselor = selectedUser.id;
          }
      }

      if (filters.date !== "All Time") {
          apiFilters.date = filters.date;
      }

        const res = await leadsAPI.getAll({
          ...apiFilters,
          page,
          limit: 6, // you can change later
        });
        const data = res.data || [];
        const pages = res.pagination?.totalPages || 1;
  
        if (!active) return;
        setLeadsData(data.map(mapLead));
        setTotalPages(pages);
        data.forEach((lead) => { fetchHistory(lead.id); });
      } catch (err) {
        if (!active) return;
        console.error("Error fetching leads:", err);
        setLeadsError(err.message || 'Unable to load leads. Please try again.');
        setLeadsData([]);
        setTotalPages(1);
      } finally {
        if (active) setLeadsLoading(false);
      }
    };

    fetchLeads();
    return () => { active = false; };
  }, [filters, page, search, refreshKey, users]);


  useEffect(() => {
    const fetchStats = async () => {
      try {
        const res = await leadsAPI.getStats();
        setStats(res.data || {});
        setStatsError('');
      } catch (err) {
        console.error("Stats error:", err);
        setStatsError(err.message || 'Could not load lead statistics.');
      }
    };

    fetchStats();
  }, [refreshKey]);
    

useEffect(() => {
  let active = true;
  usersAPI.getCounselors()
    .then((res) => { if (active) { setUsers(Array.isArray(res.data) ? res.data : []); setUsersError(''); } })
    .catch((err) => { if (active) setUsersError(err.message || 'Could not load counselors.'); });
  return () => { active = false; };
}, []);

const handleAssignLead = async (leadId, userId) => {
  if (!userId) return;
  setAssigningLeadId(leadId);
  try {
    await leadsAPI.assign(leadId, userId);
    const counselor = users.find((u) => String(u.id) === String(userId));
    setLeadsData((prev) => prev.map((lead) => lead.id === leadId
      ? { ...lead, assignedTo: String(userId), counselor: counselor?.name || lead.counselor }
      : lead
    ));
  } catch (err) {
    window.alert(err.message || "Could not assign the lead");
  } finally {
    setAssigningLeadId(null);
  }
};

const exportToExcel = async () => {
  try {
    const apiFilters = {};
    if (search.trim()) apiFilters.search = search.trim();
    if (filters.branch) apiFilters.branchId=filters.branch;
    if (filters.status !== "All Statuses") apiFilters.status = statusMapUIToBackend[filters.status];
    if (filters.source !== "All Sources") apiFilters.source = filters.source;
    if (filters.grade !== "All Grades") apiFilters.grade = filters.grade;
    if (filters.counselor !== "All Counselors") {
      const selectedUser = users.find((user) => user.name === filters.counselor);
      if (selectedUser) apiFilters.counselor = selectedUser.id;
    }
    if (filters.date !== "All Time") apiFilters.date = filters.date;

    const all = [];
    for (let p = 1, pages = 1; p <= pages; p += 1) {
      const res = await leadsAPI.getAll({ ...apiFilters, limit: 100, page: p });
      all.push(...(Array.isArray(res.data) ? res.data : []));
      pages = res.pagination?.totalPages || 1;
    }
    if (!all.length) {
      window.alert("There are no leads matching the current filters to export.");
      return;
    }
    const rows = all.map((lead) => ({
      Name: lead.name || "",
      Phone: lead.phone || "",
      Email: lead.email || "",
      Grade: lead.grade || "",
      Source: lead.source || "",
      Status: lead.status || "",
      Counselor: lead.counselor || "Unassigned",
      "Last contacted": lead.lastContactedAt ? new Date(lead.lastContactedAt).toLocaleDateString("en-IN") : "",
      Created: lead.createdAt ? new Date(lead.createdAt).toLocaleDateString("en-IN") : "",
    }));
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Leads");
    const buffer = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
    saveAs(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "Leads.xlsx");
  } catch (err) {
    console.error("Lead export failed:", err);
    window.alert(err.message || "Could not export leads. Please try again.");
  }
};

return (
    <div className="leads-page">
      <div className="leads-page-header">
        <div>
          <h1 className="page-title">Leads Management</h1>
          <p className="page-sub">Track and manage school admission inquiries</p>
        </div>
        <div className="view-toggle">
          <button type="button" className={`view-btn grid-view-btn ${viewMode === 'grid' ? 'active' : ''}`} onClick={() => setViewMode('grid')} title="Card View" aria-label="Card View" aria-pressed={viewMode === 'grid'}><GridIcon /></button>
          <button type="button" className={`view-btn list-view-btn ${viewMode === 'list' ? 'active' : ''}`} onClick={() => setViewMode('list')} title="List View" aria-label="List View" aria-pressed={viewMode === 'list'}><ListIcon /></button>
        </div>
      </div>

      {/* Stat Cards */}
      {statsError && <div role="status" className="error-message">{statsError}</div>}
      {lookupsError && <div role="status" className="error-message">{lookupsError}</div>}
      {usersError && <div role="status" className="error-message">{usersError}</div>}
      <div className="leads-stats">
        {statCards.map((c, i) => (
          <div key={i} className="lead-stat-card">
            <div className="lsc-icon" style={{ background: c.bg, color: c.color }}><c.Icon /></div>
            <div className="lsc-label">{c.label}</div>
            <div className="lsc-value" style={{ color: c.color }}>{c.value}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="leads-filter-bar">
        <div className="filter-toprow">
          <span className="filter-heading"><FilterIcon /> Filters</span>
          <button className="export-btn" onClick={exportToExcel}><DownloadIcon /> Export</button>
        </div>
        <div className="filter-controls">
          <div className="filt-group"><label className="filt-label">Branch</label><select className="filt-select" value={filters.branch} onChange={e=>{setPage(1);setFilters(f=>({...f,branch:e.target.value}));}}><option value="">All branches</option><option value="unassigned">Unassigned</option>{(lookups.branches||[]).map(b=><option key={b.id} value={b.id}>{b.name}{!b.active?" (inactive)":""}</option>)}</select></div>
          {[
            { label: 'Status', key: 'status', opts: ['All Statuses', ...Object.keys(statusMapUIToBackend)] },
            { label: 'Source', key: 'source', opts: ['All Sources', ...(lookups.sources || [])] },
            { label: 'Grade', key: 'grade', opts: ['All Grades', ...(lookups.classes || [])] },
            { label: 'Counselor', key: 'counselor', opts: ['All Counselors', ...users.map(user => user.name)] },
            { label: 'Date Range', key: 'date', opts: ['All Time', 'This Week', 'This Month'] },
          ].map(f => (
            <div key={f.key} className="filt-group">
              <label className="filt-label">{f.label}</label>
              <select className="filt-select" value={filters[f.key]} onChange={e => {
                  setPage(1); // 🔥 reset page
                  setFilters({ ...filters, [f.key]: e.target.value });
                }}>
                {f.opts.map(o => <option key={o}>{o}</option>)}
              </select>
            </div>
          ))}
          <div className="filt-group">
            <label className="filt-label">Search</label>
            <input className="filt-search" placeholder="Search..." value={search} onChange={e => { setPage(1); setSearch(e.target.value); }} />
          </div>
        </div>
      </div>

      {/* Grid View */}
      {leadsLoading ? (
        <div role="status" className="loading-state">Loading leads...</div>
      ) : leadsError ? (
        <div role="alert" className="error-state">
          <p>{leadsError}</p>
          <button type="button" onClick={() => setRefreshKey((key) => key + 1)}>Retry</button>
        </div>
      ) : leadsData.length === 0 ? (
        <div className="empty-state">No leads found for the selected filters.</div>
      ) : viewMode === 'grid' ? (
        <div className="leads-grid">
          {filtered.map(lead=> ( <div id={`lead-${lead.id}`} key={lead.id} className="lead-card-full" onClick={()=>navigate(`/leads/${lead.id}`)} style={{cursor:"pointer",border:lead.id===Number(selectedLeadId)?"3px solid #10b981":""}}>
              <div className="lcf-header">
                <span className="lcf-name">{lead.name}</span>
              </div>
              <div className="lcf-grade"><GradeIcon /> {lead.grade}</div>
              <div className="lcf-divider" />
              <div className="lcf-contact">
                <div className="lcf-row"><PhoneIconSm />{lead.phone}</div>
                <div className="lcf-row"><MailIconSm />{lead.email}</div>
                <div className="lcf-row"><span className="src-dot" style={{ background: lead.sourceColor }} />{lead.source}</div>
                <div className="lcf-row"><UserIconSm />{lead.counselor}</div>
              </div>
              <div
                style={{
                  marginTop: "10px",
                  borderTop: "1px solid #eee",
                  paddingTop: "10px",
                }}
              >
                <strong>Communication History</strong>

                {(communicationHistory[lead.id] || []).map((item) => (
                  <div
                    key={item.id}
                    style={{
                      fontSize: "12px",
                      marginTop: "5px",
                    }}
                  >
                  <strong>{(item.channel || "Unknown").toUpperCase()}</strong>

                  <br />

                  <div>
                    <strong>{item.subject || item.channel}</strong>

                    <div>
                      {item.message?.slice(0, 50)}
                    </div>

                    <small>
                      {new Date(item.created_at).toLocaleDateString()}
                    </small>
                  </div>

                  <br />

                  <small>
                    {new Date(item.created_at).toLocaleString()}
                  </small>                  </div>
                ))}
              </div>
              <div className="lcf-footer">
                <span className="lcf-time"><ClockIconSm />Last: {lead.lastContact}</span>
                <span className={`badge ${statusMap[lead.status] || 'badge-gray'}`}>{lead.status}</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="leads-table-section"><div className="leads-table-toolbar"><div><h2>All Leads</h2><p>Review, filter and manage your admission enquiries.</p></div><span className="leads-result-count">{leadsData.length} shown · Page {page} of {totalPages}</span></div><div className="leads-table-wrap">
          <table className="leads-table">
            <thead><tr>
              <th>Student &amp; Contact</th><th>Grade</th><th>Branch</th><th>Source</th><th>Status</th><th>Assigned Counselor</th><th>Last Contact</th><th>Action</th>
            </tr></thead>
            <tbody>
              {filtered.map(lead => (
                <tr key={lead.id} onClick={() => navigate(`/leads/${lead.id}`)} style={{ cursor: "pointer" }}>
                  <td>
                    <div className="lead-name-cell">
                      <div className="lead-avatar">{(lead.name || "L")[0]}</div>
                      <div><div className="lead-table-name">{lead.name}</div><div className="lead-table-contact">{lead.phone} · {lead.email}</div></div>
                    </div>
                  </td>
                  <td><span className="badge badge-gray">{lead.grade}</span></td><td onClick={e=>e.stopPropagation()}><select aria-label={"Branch for "+lead.name} value={lead.branchId} onChange={async e=>{try{await leadsAPI.update(lead.id,{branchId:e.target.value});setRefreshKey(k=>k+1);}catch(err){setLeadsError(err.message);}}}><option value="">Unassigned</option>{(lookups.branches||[]).filter(b=>b.active||b.id===lead.branchId).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></td>
                  
                  <td><div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}><span className="src-dot" style={{ background: lead.sourceColor }} />{lead.source}</div></td>
                  <td><span className={`badge ${statusMap[lead.status] || 'badge-gray'}`}>{lead.status}</span></td>
                  <td onClick={e=>e.stopPropagation()}><select value={lead.assignedTo||""} disabled={assigningLeadId === lead.id} onChange={e=>handleAssignLead(lead.id,e.target.value)} aria-label={`Assign ${lead.name} to counselor`} style={{padding:"4px 8px",border:"1px solid #ddd",borderRadius:"6px",fontSize:"12px"}}><option value="" disabled>Unassigned</option>{users.map(user=><option key={user.id} value={String(user.id)}>{user.name}</option>)}</select></td>
                  <td><span className="lead-last-contact">{lead.lastContact}</span></td><td className="lead-row-actions" onClick={(event) => event.stopPropagation()}>
                    <button type="button" className="lead-open-btn" onClick={() => navigate('/leads/' + lead.id)}>View lead <span aria-hidden="true">→</span></button>
                    <button
                      type="button"
                      className="lead-communication-btn"
                      aria-haspopup="menu"
                      aria-expanded={openCommunicationLeadId === lead.id}
                      onClick={(event) => toggleCommunicationMenu(event, lead.id)}
                    >
                      <CommunicationIcon /> Communication <ChevronDownIcon />
                    </button>
                    <button type="button" className="lead-task-btn" onClick={() => navigate('/tasks?leadId=' + encodeURIComponent(lead.id))}><TaskActionIcon /> Add task</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      )}
        {/* Pagination */}
        <div className="leads-pagination">
          <button
            onClick={() => setPage(prev => Math.max(prev - 1, 1))}
            disabled={page === 1}
          >
            Previous
          </button>

          <span>Page {page} of {totalPages}</span>

          <button
            onClick={() => setPage(prev => Math.min(prev + 1, totalPages))}
            disabled={page === totalPages}
          >
            Next
          </button>
        </div>

      {openCommunicationLeadId !== null && createPortal(
        <div
          ref={communicationMenuRef}
          className="lead-communication-menu lead-communication-menu-portal"
          role="menu"
          aria-label="Communication channel options"
          style={{ position: "fixed", top: communicationMenuPosition.top, left: communicationMenuPosition.left }}
          onClick={(event) => event.stopPropagation()}
        >
          <button type="button" role="menuitem" onClick={() => openLeadCommunication(leadsData.find((lead) => lead.id === openCommunicationLeadId), "whatsapp")}><WhatsAppIcon /> WhatsApp</button>
          <button type="button" role="menuitem" onClick={() => openLeadCommunication(leadsData.find((lead) => lead.id === openCommunicationLeadId), "email")}><EmailIcon /> Email</button>
          <button type="button" role="menuitem" onClick={() => openLeadCommunication(leadsData.find((lead) => lead.id === openCommunicationLeadId), "sms")}><SmsIcon /> SMS</button>
          <button type="button" role="menuitem" onClick={() => openLeadCommunication(leadsData.find((lead) => lead.id === openCommunicationLeadId), "call")}><CallIcon /> Call</button>
        </div>,
        document.body
      )}

    </div>
  )
}

function UsersIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg> }
function TrendIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg> }
function FireIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2c0 6-8 8-8 14a8 8 0 0 0 16 0c0-6-8-8-8-14z"/></svg> }
function ClockIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> }
function TargetIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg> }
function TimerIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> }
function FilterIcon() { return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg> }
function DownloadIcon() { return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg> }
function GridIcon() { return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg> }
function ListIcon() { return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg> }
function GradeIcon() { return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg> }
function PhoneIconSm() { return <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12 19.79 19.79 0 0 1 1.64 3.48 2 2 0 0 1 3.61 1.3h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L7.91 8.94a16 16 0 0 0 6.06 6.06l.94-1.02a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7a2 2 0 0 1 1.72 2.02z"/></svg> }
function MailIconSm() { return <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg> }
function UserIconSm() { return <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> }
function ClockIconSm() { return <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> }

function CommunicationIcon() { return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg> }
function ChevronDownIcon() { return <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg> }
function TaskActionIcon() { return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><polyline points="9 11 12 14 22 4"/></svg> }
function WhatsAppIcon() { return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.2-5.1A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8.5 8.5c.5 2.5 2.5 4.5 5 5"/></svg> }
function EmailIcon() { return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg> }
function SmsIcon() { return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9333ea" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-9 8.5 9 9 0 0 1-4-.9L3 20l1-4.5a8.5 8.5 0 1 1 17-4Z"/></svg> }
function CallIcon() { return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ea580c" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1A19.5 19.5 0 0 1 4.7 12 19.8 19.8 0 0 1 1.6 3.5 2 2 0 0 1 3.6 1.3h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L7.9 8.9a16 16 0 0 0 6.1 6.1l1-1a2 2 0 0 1 2.1-.5c.9.4 1.8.6 2.8.7a2 2 0 0 1 2.1 2.1Z"/></svg> }

