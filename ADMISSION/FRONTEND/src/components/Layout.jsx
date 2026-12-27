import { useState } from "react";
import EdnexBrand from "./EdnexBrand.jsx";
import { WorkspaceGate, WorkspaceSelector } from "../workspace/Workspace.jsx";
import { Outlet, Link, useLocation } from "react-router-dom";
import { LayoutDashboard, Users, TrendingUp, MessageSquare, UserCheck, FileText, ClipboardCheck, Award, CreditCard, GraduationCap, BarChart3, Shield, Settings as SettingsIcon, ChevronDown, ChevronRight, Building2, Upload, CheckSquare, Bell } from "lucide-react";
import { LogoutButton } from "./LogoutButton";
import { useAuth } from "../context/AuthContext.jsx";
import { useSchool, initialsOf } from "../hooks/useSchool.js";
import "../style.css";

const navItems = [
  { path: "/dashboard",     label: "Dashboard",           icon: LayoutDashboard },
  { path: "/leads",         label: "Leads",               icon: Users },
  { path: "/pipeline",      label: "Pipeline",            icon: TrendingUp },
  { path: "/communication", label: "Communication",       icon: MessageSquare },
  { path: "/tasks",         label: "Admission Tasks",      icon: CheckSquare },
  { path: "/counseling",    label: "Counseling",          icon: UserCheck },
  { path: "/applications",  label: "Applications",        icon: FileText },
  { path: "/offers-seats",  label: "Offers & Seats",      icon: Award },
  { path: "/fees-payments", label: "Fees & Payments",     icon: CreditCard },
  { path: "/student-documents", label: "Students & Documents", icon: FileText, adminOnly: true },
  { path: "/enrollment",    label: "Enrollment",          icon: GraduationCap },
  { path: "/reports",       label: "Reports",             icon: BarChart3 },
  { path: "/security",      label: "Security & Compliance", icon: Shield, adminOnly: true },
  { path: "/admin",         label: "Admin Dashboard",     icon: Shield },
  { path: "/admin/setup",   label: "School Setup",        icon: Building2 },
  { path: "/admin/import-students", label: "Import Students", icon: Upload },
  { path: "/settings",      label: "Settings",            icon: SettingsIcon },
];

function LayoutContent() {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user } = useAuth();
  const school = useSchool();

  const matches = (path) => location.pathname === path || location.pathname.startsWith(`${path}/`);
  // Highlight only the most specific link (e.g. /admin/setup, not also /admin)
  const isActive = (path) =>
    matches(path) && !navItems.some((item) => item.path.startsWith(`${path}/`) && matches(item.path));
  // Admin pages are listed for school admins only
  const visibleNavItems = navItems.filter(
    (item) => !(item.adminOnly || item.path.startsWith("/admin")) || user?.role === "admin"
  );

  const toggleCollapse = () => {
    setCollapsed((current) => !current);
  };

  return (
    <div className="app-wrapper">
      <button
        type="button"
        className="mobile-menu-toggle"
        aria-controls="admission-sidebar"
        aria-expanded={mobileOpen}
        aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
        onClick={() => setMobileOpen((open) => !open)}
      >
        <span aria-hidden="true">☰</span>
      </button>
      {mobileOpen && (
        <button
          type="button"
          className="sidebar-backdrop"
          aria-label="Close navigation menu"
          onClick={() => setMobileOpen(false)}
        />
      )}
      {/* Sidebar */}
      <aside id="admission-sidebar" className={`sidebar ${collapsed ? "collapsed" : ""} ${mobileOpen ? "mobile-open" : ""}`} aria-label="Main navigation">
        {/* The signed-in user's own school (name and city from the school record) */}
        <div className="sidebar-logo">
          <div
            className={`school-badge ${school?.logo ? "has-school-logo" : ""}`}
            role="button"
            tabIndex={0}
            onClick={toggleCollapse}
            onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggleCollapse(); } }}
            title={school?.name || "School"}
            aria-label="Toggle navigation width"
          >
            {school?.logo ? <img src={school.logo} alt={`${school.name || "School"} logo`} className="school-logo-image" /> : initialsOf(school?.name)}
          </div>
          {!collapsed && (
            <div className="logo-text-wrap">
              <div className="school-name">{school?.name || "Loading..."}</div>
              <div className="school-sub">
                {[school?.city, "Admissions"].filter(Boolean).join(" · ")}
              </div>
            </div>
          )}
        </div>

        <WorkspaceSelector collapsed={collapsed}/>
        <nav className="sidebar-nav" aria-label="School ERP sections">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link 
                key={item.path} 
                to={item.path} 
                className={`nav-item ${isActive(item.path) ? "active" : ""}`} 
                title={collapsed ? item.label : undefined}
                aria-current={isActive(item.path) ? "page" : undefined}
                onClick={() => setMobileOpen(false)}
              >
                <Icon className="nav-icon" size={20} />
                {!collapsed && <span className="nav-label">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        <div className="sidebar-footer" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <LogoutButton collapsed={collapsed} />
          <button className="collapse-btn" type="button" onClick={toggleCollapse} aria-expanded={!collapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {collapsed ? <ChevronRight size={18} /> : <><ChevronDown size={18} /><span>Collapse</span></>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className={`main-content ${collapsed ? "collapsed" : ""}`}>
        <header className="admission-topbar">
          <div className="admission-topbar-title">
            <div className="admission-header-emblem" aria-hidden="true">{school?.logo ? <img src={school.logo} alt="" /> : <GraduationCap size={23}/>}</div>
            <div className="admission-header-school"><strong>{school?.name || "School ERP"}</strong><div className="admission-header-context">Admissions <ChevronRight size={12} /> {visibleNavItems.find(item => isActive(item.path))?.label || "Workspace"}</div></div>
          </div>
          <div className="admission-topbar-user">
            <div className="admission-header-avatar" aria-hidden="true">{initialsOf(user?.name || user?.email || "Staff")}</div>
            <div className="admission-header-person"><strong>{user?.name || user?.email || "Staff"}</strong><small>{user?.role === "admin" ? "School administrator" : user?.role || "Admission team"}</small></div>
          </div>
        </header>
        <Outlet />
        <EdnexBrand/>
      </main>
    </div>
  );
}

export function Layout(){return <WorkspaceGate><LayoutContent/></WorkspaceGate>;}


