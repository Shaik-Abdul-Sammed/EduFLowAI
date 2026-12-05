import { useState, Suspense } from 'react'
import { Outlet, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, Brain } from 'lucide-react'
import NavBar from './NavBar'
import Sidebar from './Sidebar'
import TourGuide from './TourGuide'
import SkeletonLoader from './SkeletonLoader'
import ExpertSystemsModal from './ExpertSystemsModal'
import AITutorWidget from './AITutorWidget'
import CommandPalette from './CommandPalette'
import Breadcrumbs from './Breadcrumbs'
import { useAuth } from '../hooks/useAuth'
import { isHiddenInDemo } from '../config/demoMode'

export default function Layout({ routes }) {
  const { user, isAuthenticated } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [expertModalOpen, setExpertModalOpen] = useState(false)

  if (isHiddenInDemo(location.pathname)) {
    return <Navigate to="/demo-preview" state={{ from: location.pathname }} replace />
  }

  const isDashboardRoot = [
    '/',
    '/login',
    '/register-institution',
    '/signup',
    '/admin-dashboard',
    '/student-dashboard',
    '/faculty-dashboard',
    '/parent-dashboard',
    '/hod-dashboard',
    '/staff-dashboard',
  ].includes(location.pathname)

  // Explicitly hide Sidebar, Navbar, and Dashboard components on public authentication pages
  if (
    location.pathname === '/login' ||
    location.pathname.startsWith('/login') ||
    ['/register-institution', '/signup'].includes(location.pathname)
  ) {
    return (
      <main style={{ minHeight: '100vh', width: '100%' }}>
        <Suspense fallback={<div className="container py-4"><SkeletonLoader variant="card" /></div>}>
          <Outlet />
        </Suspense>
      </main>
    )
  }

  // If not authenticated, render without sidebar (app shell)
  if (!isAuthenticated || !user) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
        <NavBar routes={routes} onMenuClick={() => {}} />
        <main style={{ flex: 1 }}>
          <Suspense fallback={<div className="container py-4"><SkeletonLoader variant="card" /></div>}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    )
  }

  // If user is logged in, show Sidebar + Content area + TourGuide
  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: 'var(--app-bg)' }}>
      <a
        href="#main-content"
        className="visually-hidden-focusable position-absolute top-0 start-0 p-2 bg-primary text-white"
        style={{ zIndex: 9999 }}
      >
        Skip to main content
      </a>
      {isAuthenticated && user && (
        <Sidebar routes={routes} isOpen={sidebarOpen} setOpen={setSidebarOpen} />
      )}
      
      <div style={{ 
        flex: 1, 
        display: 'flex', 
        flexDirection: 'column',
        minWidth: 0, // prevents flex item from overflowing
        marginLeft: 0,
        transition: 'margin-left 0.3s ease'
      }} className="main-content-wrapper">
        <style>{`
          @media (min-width: 992px) {
            .main-content-wrapper { margin-left: 260px !important; }
          }
          @media (max-width: 768px) {
            .main-content-area { padding: 0.75rem !important; }
          }
          @media (max-width: 576px) {
            .expert-systems-btn { width: 100%; justify-content: center; }
          }
        `}</style>
        
        <NavBar routes={routes} onMenuClick={() => setSidebarOpen(true)} />
        
        <main id="main-content" className="main-content-area" style={{ flex: 1, padding: '1.25rem', overflowY: 'auto', color: 'var(--app-text)' }}>
          <div className="d-flex align-items-center justify-content-between gap-2 mb-3 flex-wrap">
            {!isDashboardRoot ? (
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    if (window.history.length > 1) {
                      navigate(-1)
                    } else {
                      navigate(user?.role ? `/${user.role}-dashboard` : '/')
                    }
                  }}
                  className="btn btn-sm d-inline-flex align-items-center gap-1.5 shadow-sm"
                  style={{
                    borderRadius: '8px',
                    padding: '0.35rem 0.8rem',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    backgroundColor: 'var(--card-bg, #ffffff)',
                    border: '1px solid var(--border-color, rgba(148, 163, 184, 0.3))',
                    color: 'var(--app-text, #1e293b)',
                    cursor: 'pointer',
                  }}
                  title="Back to previous page"
                  aria-label="Back to previous page"
                >
                  <ArrowLeft size={14} /> Back
                </button>
                <Breadcrumbs />
              </div>
            ) : <div />}
            <button
              type="button"
              onClick={() => setExpertModalOpen(true)}
              className="btn btn-sm d-inline-flex align-items-center gap-1.5 shadow-sm ms-auto expert-systems-btn"
              style={{
                borderRadius: '8px',
                padding: '0.35rem 0.85rem',
                fontSize: '0.82rem',
                fontWeight: 600,
                background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.15), rgba(139, 92, 246, 0.2))',
                border: '1px solid rgba(139, 92, 246, 0.4)',
                color: 'var(--app-text, #1e293b)',
                cursor: 'pointer',
              }}
              title="Open Institutional Expert Systems Knowledge & Inference Hub"
              aria-label="Open Institutional Expert Systems Knowledge & Inference Hub"
            >
              <Brain size={14} color="#8B5CF6" /> Expert Systems
            </button>
          </div>
          <ExpertSystemsModal isOpen={expertModalOpen} onClose={() => setExpertModalOpen(false)} />
          <Suspense fallback={<div className="container-fluid py-3"><SkeletonLoader variant="card" /></div>}>
            <Outlet />
          </Suspense>
        </main>
        
        <footer style={{
          borderTop: '1px solid rgba(148,163,184,0.2)',
          padding: '0.85rem 1.25rem',
          fontSize: '0.8rem',
          color: 'var(--text-muted, #64748b)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.5rem',
          background: 'transparent'
        }}>
          <div>© 2026 EduFlow Technologies Pvt Ltd • All Rights Reserved</div>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            <a href="/terms" style={{ color: 'inherit', textDecoration: 'none' }}>Terms of Service</a>
            <a href="/privacy" style={{ color: 'inherit', textDecoration: 'none' }}>Privacy Policy</a>
            <a href="/dpa" style={{ color: 'inherit', textDecoration: 'none' }}>Data Processing Agreement (DPA)</a>
          </div>
        </footer>
      </div>
      {user?.role === 'student' && <AITutorWidget defaultCourse="CS301" />}
      <TourGuide />
      <CommandPalette />
    </div>
  )
}
