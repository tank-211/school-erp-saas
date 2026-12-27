import React, { useState, useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { fetchSchoolProfile } from '../../services/apiService'
import { WorkspaceSelector } from '../../workspace/Workspace.jsx'

const initialsOf = (name = '') =>
  name.split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || 'S'
import {
  Home,
  GraduationCap,
  UserCheck,
  ClipboardList,
  DollarSign,
  Upload,
  Layers,
  RefreshCw,
  PenTool,
  Clock,
  Users,
  Library,
  Truck,
  Settings,
  ChevronDown,
  BarChart3,
  FileText,
  LogOut,
  BookOpen,
} from 'lucide-react'

const mainMenuItems = [
  { label: 'Dashboard', icon: Home, path: '/dashboard' },
  { label: 'Students', icon: GraduationCap, path: '/students' },
  {
    label: 'Fees Management',
    icon: DollarSign,
    path: '#',
    subItems: [
      { label: 'Fee Structure', icon: Layers, path: '/fee-structures' },
      { label: 'Bulk Upload', icon: Upload, path: '/bulk-upload' },
      { label: 'Refund Management', icon: RefreshCw, path: '/refund-management' },
    ],
  },
]

// Only pages this app has (App.jsx); other modules are not built here
const reportsMenuItems = [
  { label: 'Payment Monitoring', icon: FileText, path: '/fees' },
  { label: 'Export Report', icon: BarChart3, path: '/export-report' },
]

const settingsMenuItem = []

const Sidebar = ({ mobileOpen = false, onNavigate = () => {} }) => {
  const location = useLocation()
  const navigate = useNavigate()
  const { logout, user } = useAuth()
  const [schoolName, setSchoolName] = useState('')
  const [schoolCity, setSchoolCity] = useState('')
  const [schoolLogo, setSchoolLogo] = useState(null)
  const [schoolError, setSchoolError] = useState('')
  // The signed-in user's own school, not a fixed name. A failed request is
  // shown as such (with the reason on hover) instead of an endless "Loading...".
  useEffect(() => {
    fetchSchoolProfile().then((r) => {
      if (r.success) {
        setSchoolName(r.data?.name || '')
        setSchoolCity(r.data?.city || '')
        setSchoolLogo(r.data?.logo || null)
        setSchoolError('')
      } else {
        setSchoolError(r.error || 'Could not load the school')
        console.error('School profile error:', r.error)
      }
    })
  }, [])
  
  // Load expanded state from localStorage or default to null
  const [expandedItem, setExpandedItem] = useState(() => {
    return localStorage.getItem('expandedMenuItem') || null
  })

  // Save expanded state to localStorage whenever it changes
  useEffect(() => {
    if (expandedItem) {
      localStorage.setItem('expandedMenuItem', expandedItem)
    } else {
      localStorage.removeItem('expandedMenuItem')
    }
  }, [expandedItem])

  const isItemActive = (item) => {
    if (item.path === '/') {
      return location.pathname === '/'
    }
    return item.path === location.pathname
  }

  const isSubItemActive = (subItems) => {
    return subItems && subItems.some((subItem) => subItem.path === location.pathname)
  }

  // Check if any subitem of Fees Management is active
  const isFeesManagementActive = () => {
    const feesItem = mainMenuItems.find(item => item.label === 'Fees Management')
    return feesItem && isSubItemActive(feesItem.subItems)
  }

  // Auto-expand if subitem is active
  useEffect(() => {
    if (isFeesManagementActive() && !expandedItem) {
      setExpandedItem('Fees Management')
    }
  }, [location.pathname])

  const handleParentClick = (item) => {
    // Toggle dropdown
    setExpandedItem(expandedItem === item.label ? null : item.label)
    // Navigate to parent path
    if (item.path && item.path !== '#') {
      navigate(item.path)
    }
  }

  const userName = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.name || user?.email || 'User'
  const userRole = user?.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : ''
  const userInitials = userName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()

  const handleLogout = () => {
    logout()
    navigate('/')
  }

  return (
    <div className={`sidebar ${mobileOpen ? "mobile-open" : ""}`} aria-label="Fees navigation">
      <div className="sidebar-logo">
        {/* The signed-in user's own school (name and city from the school record) */}
        <div className="school-badge" title={schoolName || 'School'} style={schoolLogo ? {background:'#fff',border:'1px solid #c8e4de',padding:3,overflow:'hidden'} : undefined}>{schoolLogo ? <img src={schoolLogo} alt={`${schoolName || 'School'} logo`} style={{width:'100%',height:'100%',objectFit:'contain',display:'block'}} /> : initialsOf(schoolName)}</div>
        <div className="logo-text-wrap">
          <div className="school-name" title={schoolError || undefined}>
            {schoolName || (schoolError ? 'School not loaded' : 'Loading...')}
          </div>
          <div className="school-sub" title={schoolError || undefined}>
            {schoolError && !schoolName ? 'Server not reachable · Fees' : [schoolCity, 'Fees'].filter(Boolean).join(' · ')}
          </div>
        </div>
      </div>

      <WorkspaceSelector />
      <div className="sidebar-nav">
        {mainMenuItems.map((item) => {
          const IconComponent = item.icon
          const isActive = isItemActive(item)
          const isExpanded = expandedItem === item.label
          const hasActiveSubItem = isSubItemActive(item.subItems)

          return (
            <div key={item.label}>
              {item.subItems ? (
                <>
                  <button
                    type="button"
                    className={`nav-item ${hasActiveSubItem || isActive ? 'active' : ''}`}
                    onClick={() => handleParentClick(item)}
                  >
                    <IconComponent size={18} className="nav-icon" />
                    <span className="nav-label">{item.label}</span>
                    <ChevronDown size={14} className={`nav-chevron ${isExpanded ? 'rotate' : ''}`} />
                  </button>

                  {isExpanded && (
                    <div className="submenu-items">
                      {item.subItems.map((subItem) => (
                        <Link
                          key={subItem.label}
                          to={subItem.path}
                          onClick={onNavigate}
                          className={`nav-item sub-item ${isItemActive(subItem) ? 'active' : ''}`}
                        >
                          <subItem.icon size={14} className="nav-icon" />
                          <span className="nav-label">{subItem.label}</span>
                        </Link>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <Link to={item.path} onClick={onNavigate} className={`nav-item ${isActive ? 'active' : ''}`}>
                  <IconComponent size={18} className="nav-icon" />
                  <span className="nav-label">{item.label}</span>
                </Link>
              )}
            </div>
          )
        })}

        <div className="divider" />

        {reportsMenuItems.map((item) => {
          const IconComponent = item.icon
          const isActive = isItemActive(item)
          return (
            <Link key={item.label} to={item.path} className={`nav-item ${isActive ? 'active' : ''}`}>
              <IconComponent size={18} className="nav-icon" />
              <span className="nav-label">{item.label}</span>
            </Link>
          )
        })}

        <div className="divider" />

        {settingsMenuItem.map((item) => {
          const IconComponent = item.icon
          const isActive = isItemActive(item)
          return (
            <Link key={item.label} to={item.path} className={`nav-item ${isActive ? 'active' : ''}`}>
              <IconComponent size={18} className="nav-icon" />
              <span className="nav-label">{item.label}</span>
            </Link>
          )
        })}
      </div>

      <div className="sidebar-footer">
        <div className="user-profile">
          <div className="user-avatar">{userInitials}</div>
          <div className="user-info">
            <p className="user-name">{userName}</p>
            <p className="user-role">{userRole}</p>
          </div>
          <button
            type="button"
            className="logout-btn"
            title="Logout"
            onClick={handleLogout}
          >
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </div>
  )
}

export default Sidebar
