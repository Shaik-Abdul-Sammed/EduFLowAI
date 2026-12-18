import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import GlobalSearch from './GlobalSearch'
import NotificationCenter from './NotificationCenter'
import { useI18n } from '../i18n'
import { useSocketEvents } from '../hooks/useSocketEvents'

export default function NavBar({ routes, onMenuClick }) {
  const { user, logout } = useAuth()
  const [langOpen, setLangOpen] = useState(false)
  const [theme, setTheme] = useState(localStorage.getItem('eduflow-ai-theme') || localStorage.getItem('sri-sudha-theme') || 'light')
  const { t, locale, setLanguage } = useI18n()
  const { isConnected, isFailed } = useSocketEvents()
  const [connectionTimedOut, setConnectionTimedOut] = useState(false)
  const [isBrowserOnline, setIsBrowserOnline] = useState(() => (typeof navigator !== 'undefined' && 'onLine' in navigator ? navigator.onLine : true))

  useEffect(() => {
    const handleOnline = () => setIsBrowserOnline(true)
    const handleOffline = () => setIsBrowserOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  useEffect(() => {
    if (isConnected) {
      setConnectionTimedOut(false)
      return
    }
    const token = typeof localStorage !== 'undefined' ? (localStorage.getItem('accessToken') || localStorage.getItem('token')) : null
    if (!user || !token) {
      setConnectionTimedOut(false)
      return
    }
    // Give WebSocket 3 attempts (approx 6s) before flagging timed out
    const timer = setTimeout(() => {
      setConnectionTimedOut(true)
    }, 6000)
    return () => clearTimeout(timer)
  }, [isConnected, user])

  const langRef = useRef(null)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    document.documentElement.setAttribute('data-bs-theme', theme)
    localStorage.setItem('eduflow-ai-theme', theme)
    localStorage.setItem('eduflow-ai-dark-mode', theme === 'dark' ? 'true' : 'false')
    localStorage.removeItem('sri-sudha-theme')
  }, [theme])

  useEffect(() => {
    function onDoc(e) {
      if (langRef.current && !langRef.current.contains(e.target)) {
        setLangOpen(false)
      }
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])

  useEffect(() => {
    if (!langOpen) return
    function onKeyDown(e) {
      if (e.key === 'Escape') setLangOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [langOpen])

  const languages = [
    { code: 'en', name: 'English', flag: '🇬🇧' },
    { code: 'hi', name: 'हिंदी',   flag: '🇮🇳' },
    { code: 'te', name: 'తెలుగు', flag: '🇮🇳' },
  ]

  const isDark = theme === 'dark'
  const navBg   = isDark ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.92)'
  const dropBg   = isDark ? '#0f172a' : '#ffffff'
  const dropBorder = isDark ? '1px solid rgba(148,163,184,0.25)' : '1px solid #e2e8f0'

  return (
    <nav style={{
      background: navBg,
      backdropFilter: 'blur(20px)',
      WebkitBackdropFilter: 'blur(20px)',
      borderBottom: isDark ? '1px solid rgba(148,163,184,0.2)' : '1px solid rgba(255,255,255,0.6)',
      boxShadow: isDark ? '0 8px 32px rgba(2,6,23,0.5)' : '0 4px 24px rgba(15,23,42,0.06)',
      position: 'sticky',
      top: 0,
      zIndex: 1060,
      minHeight: 64,
      width: '100%',
      maxWidth: '100%',
    }}>
      <div className="container-fluid px-2 px-md-3 px-lg-4" style={{ minHeight: 64, maxWidth: '100%' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 64, gap: '0.5rem', width: '100%', minWidth: 0 }}>
          
          {/* Mobile Menu Toggle */}
          {user && (
            <button
              className="d-lg-none btn btn-sm flex-shrink-0"
              onClick={onMenuClick}
              aria-label="Open navigation menu"
              style={{
                background: 'rgba(37,99,235,0.08)',
                color: '#2563EB', padding: '0.4rem 0.6rem',
                border: 'none', borderRadius: '0.5rem', fontSize: '1.15rem',
              }}
            >
              ☰
            </button>
          )}

          {/* Mobile Brand (if logged in, next to hamburger) */}
          {user && (
            <Link to="/" className="d-lg-none flex-shrink-0" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', textDecoration: 'none', whiteSpace: 'nowrap' }}>
              <img src="/logo.svg" alt="EduFlow AI Logo" style={{ width: 24, height: 24, borderRadius: 6, objectFit: 'cover' }} />
              <span style={{
                fontSize: '1rem', fontWeight: 800, color: '#2563EB',
                background: 'linear-gradient(135deg,#2563EB,#06B6D4)',
                backgroundClip: 'text', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
              }}>
                {t('brand')}
              </span>
            </Link>
          )}

          {/* Desktop Brand (if not logged in, or alongside sidebar) */}
          {!user && (
            <Link to="/entry" className="flex-shrink-0" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', textDecoration: 'none', whiteSpace: 'nowrap' }}>
              <img src="/logo.svg" alt="EduFlow AI Logo" style={{ width: 28, height: 28, borderRadius: 6, objectFit: 'cover' }} />
              <span style={{
                fontSize: '1.15rem', fontWeight: 800, color: '#2563EB',
                background: 'linear-gradient(135deg,#2563EB,#06B6D4)',
                backgroundClip: 'text', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
              }}>
                {t('brand')}
              </span>
            </Link>
          )}

          {/* Role Indicator & Role-Specific Quick Action Buttons */}
          {user && (
            <div className="d-none d-md-flex align-items-center gap-2" style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  padding: '0.32rem 0.6rem',
                  borderRadius: '0.5rem',
                  fontWeight: 700,
                  fontSize: '0.78rem',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: 210,
                  flexShrink: 1,
                  minWidth: 0,
                  background:
                    user.role === 'student' ? 'rgba(37,99,235,0.12)' :
                    user.role === 'faculty' ? 'rgba(16,185,129,0.12)' :
                    user.role === 'admin' ? 'rgba(239,68,68,0.12)' :
                    user.role === 'hod' ? 'rgba(139,92,246,0.12)' :
                    user.role === 'finance_officer' || user.role === 'accounts_staff' ? 'rgba(245,158,11,0.12)' :
                    'rgba(14,165,233,0.12)',
                  color:
                    user.role === 'student' ? '#2563EB' :
                    user.role === 'faculty' ? '#059669' :
                    user.role === 'admin' ? '#DC2626' :
                    user.role === 'hod' ? '#7C3AED' :
                    user.role === 'finance_officer' || user.role === 'accounts_staff' ? '#D97706' :
                    '#0284C7',
                  border: `1px solid ${
                    user.role === 'student' ? 'rgba(37,99,235,0.25)' :
                    user.role === 'faculty' ? 'rgba(16,185,129,0.25)' :
                    user.role === 'admin' ? 'rgba(239,68,68,0.25)' :
                    user.role === 'hod' ? 'rgba(139,92,246,0.25)' :
                    user.role === 'finance_officer' || user.role === 'accounts_staff' ? 'rgba(245,158,11,0.25)' :
                    'rgba(14,165,233,0.25)'
                  }`
                }}
              >
                <span>
                  {user.role === 'student' ? '🎓' :
                   user.role === 'faculty' ? '👨‍🏫' :
                   user.role === 'admin' ? '🛡️' :
                   user.role === 'hod' ? '🏛️' :
                   user.role === 'finance_officer' || user.role === 'accounts_staff' ? '💼' : '📋'}
                </span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {user.role === 'student' ? 'Student • CSE' :
                   user.role === 'faculty' ? 'Faculty • CSE' :
                   user.role === 'admin' ? 'Admin Directorate' :
                   user.role === 'hod' ? `HoD • ${user.department || 'CSE'}` :
                   user.role === 'finance_officer' || user.role === 'accounts_staff' ? 'Finance' :
                   'Staff Ops'}
                </span>
              </div>

              {/* Role-Specific Quick Actions (visible on wide desktop >=1400px so navbar never overflows) */}
              <div className="d-none d-xxl-flex align-items-center gap-1 ms-1" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                {user.role === 'student' && (
                  <>
                    <Link
                      to="/student-dashboard/attendance-overview"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#93c5fd' : '#1d4ed8',
                        background: isDark ? 'rgba(37,99,235,0.18)' : 'rgba(37,99,235,0.08)',
                      }}
                    >
                      📋 My Attendance
                    </Link>
                    <Link
                      to="/student-dashboard/online-exam"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#93c5fd' : '#1d4ed8',
                        background: isDark ? 'rgba(37,99,235,0.18)' : 'rgba(37,99,235,0.08)',
                      }}
                    >
                      📝 Online Exam
                    </Link>
                    <Link
                      to="/student-dashboard/mock-tests"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#93c5fd' : '#1d4ed8',
                        background: isDark ? 'rgba(37,99,235,0.18)' : 'rgba(37,99,235,0.08)',
                      }}
                    >
                      🎯 Mock Tests
                    </Link>
                  </>
                )}

                {user.role === 'faculty' && (
                  <>
                    <Link
                      to="/faculty-dashboard/attendance-entry"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#6ee7b7' : '#047857',
                        background: isDark ? 'rgba(16,185,129,0.18)' : 'rgba(16,185,129,0.08)',
                      }}
                    >
                      📝 Take Attendance
                    </Link>
                    <Link
                      to="/faculty-dashboard/speed-grader"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#6ee7b7' : '#047857',
                        background: isDark ? 'rgba(16,185,129,0.18)' : 'rgba(16,185,129,0.08)',
                      }}
                    >
                      ⚡ SpeedGrader
                    </Link>
                    <Link
                      to="/faculty-dashboard/attendance-analytics"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#6ee7b7' : '#047857',
                        background: isDark ? 'rgba(16,185,129,0.18)' : 'rgba(16,185,129,0.08)',
                      }}
                    >
                      📊 Analytics
                    </Link>
                  </>
                )}

                {user.role === 'admin' && (
                  <>
                    <Link
                      to="/admin-dashboard/attendance"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#fca5a5' : '#b91c1c',
                        background: isDark ? 'rgba(239,68,68,0.18)' : 'rgba(239,68,68,0.08)',
                      }}
                    >
                      👥 Attendance Intel
                    </Link>
                    <Link
                      to="/admin-dashboard/nirf"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#fca5a5' : '#b91c1c',
                        background: isDark ? 'rgba(239,68,68,0.18)' : 'rgba(239,68,68,0.08)',
                      }}
                    >
                      🏆 NIRF
                    </Link>
                    <Link
                      to="/officers-dashboard"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#fca5a5' : '#b91c1c',
                        background: isDark ? 'rgba(239,68,68,0.18)' : 'rgba(239,68,68,0.08)',
                      }}
                    >
                      ⚡ AI Officers
                    </Link>
                  </>
                )}

                {user.role === 'hod' && (
                  <>
                    <Link
                      to="/hod-dashboard/staff"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#c4b5fd' : '#6d28d9',
                        background: isDark ? 'rgba(139,92,246,0.18)' : 'rgba(139,92,246,0.08)',
                      }}
                    >
                      👥 Staff & Approvals
                    </Link>
                    <Link
                      to="/officer/timetable"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#c4b5fd' : '#6d28d9',
                        background: isDark ? 'rgba(139,92,246,0.18)' : 'rgba(139,92,246,0.08)',
                      }}
                    >
                      🕒 Timetable
                    </Link>
                  </>
                )}

                {(user.role === 'finance_officer' || user.role === 'accounts_staff') && (
                  <>
                    <Link
                      to="/finance-dashboard/fee-reminders"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#fcd34d' : '#b45309',
                        background: isDark ? 'rgba(245,158,11,0.18)' : 'rgba(245,158,11,0.08)',
                      }}
                    >
                      🔔 Fee Reminders
                    </Link>
                    <Link
                      to="/finance-dashboard/invoices"
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        padding: '0.3rem 0.6rem',
                        borderRadius: '0.4rem',
                        textDecoration: 'none',
                        color: isDark ? '#fcd34d' : '#b45309',
                        background: isDark ? 'rgba(245,158,11,0.18)' : 'rgba(245,158,11,0.08)',
                      }}
                    >
                      💳 Invoices
                    </Link>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Right section */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0, whiteSpace: 'nowrap', minWidth: 0 }}>

            <div className="d-none d-md-block" style={{ width: 'clamp(140px, 16vw, 200px)', flexShrink: 1 }}>
              <GlobalSearch routes={routes} currentRole={user?.role} />
            </div>

            <NotificationCenter />

            <Link
              to="/docs"
              target="_blank"
              rel="noreferrer"
              className="d-none d-xl-inline-flex align-items-center"
              style={{
                textDecoration: 'none',
                color: isDark ? '#94a3b8' : '#475569',
                fontSize: '0.8rem',
                fontWeight: 600,
                padding: '0.4rem 0.55rem',
                borderRadius: '0.5rem',
                whiteSpace: 'nowrap',
                background: isDark ? 'rgba(148,163,184,0.1)' : 'rgba(0,0,0,0.04)'
              }}
              title="Documentation"
            >
              📖 Docs
            </Link>

            {/* Live Real-Time Connection Indicator */}
            {(() => {
              const token = typeof localStorage !== 'undefined' ? (localStorage.getItem('accessToken') || localStorage.getItem('token')) : null
              const isLoggedIn = Boolean(user && token)

              const status = !isBrowserOnline
                ? 'offline'
                : !isLoggedIn
                  ? 'online'
                  : isConnected
                    ? 'live'
                    : (isFailed || connectionTimedOut)
                      ? 'offline'
                      : 'connecting'

              const config = {
                online: {
                  bg: 'rgba(34, 197, 94, 0.1)',
                  border: 'rgba(34, 197, 94, 0.25)',
                  color: '#16a34a',
                  dot: '#22c55e',
                  shadow: '0 0 8px #22c55e',
                  label: 'Online',
                  title: 'EduFlow AI Cloud Online'
                },
                live: {
                  bg: 'rgba(34, 197, 94, 0.1)',
                  border: 'rgba(34, 197, 94, 0.25)',
                  color: '#16a34a',
                  dot: '#22c55e',
                  shadow: '0 0 8px #22c55e',
                  label: 'Live',
                  title: 'Real-Time WebSocket Active'
                },
                connecting: {
                  bg: 'rgba(234, 179, 8, 0.1)',
                  border: 'rgba(234, 179, 8, 0.25)',
                  color: '#ca8a04',
                  dot: '#eab308',
                  shadow: 'none',
                  label: 'Connecting',
                  title: 'Connecting to Real-Time Network...'
                },
                offline: {
                  bg: isDark ? 'rgba(148, 163, 184, 0.1)' : 'rgba(100, 116, 139, 0.1)',
                  border: isDark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(100, 116, 139, 0.25)',
                  color: isDark ? '#94a3b8' : '#64748b',
                  dot: '#94a3b8',
                  shadow: 'none',
                  label: 'Offline',
                  title: 'Real-Time Network Offline'
                }
              }[status]

              return (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    padding: '0.35rem 0.65rem',
                    borderRadius: '9999px',
                    background: config.bg,
                    border: `1px solid ${config.border}`,
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    color: config.color,
                    whiteSpace: 'nowrap'
                  }}
                  title={config.title}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: config.dot,
                      boxShadow: config.shadow,
                      display: 'inline-block'
                    }}
                  />
                  <span className="d-none d-md-inline">{config.label}</span>
                </div>
              )
            })()}

            <Link
              to="/help"
              target="_blank"
              rel="noreferrer"
              className="d-none d-xl-inline-flex align-items-center"
              style={{
                textDecoration: 'none',
                color: isDark ? '#94a3b8' : '#2563EB',
                fontSize: '0.8rem',
                fontWeight: 600,
                padding: '0.4rem 0.55rem',
                borderRadius: '0.5rem',
                whiteSpace: 'nowrap',
                background: isDark ? 'rgba(148,163,184,0.1)' : 'rgba(37,99,235,0.08)'
              }}
              title="Help Center"
            >
              ❓ Help
            </Link>

            <button
              onClick={() => setTheme(t => t === 'light' ? 'dark' : 'light')}
              aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
              style={{
                background: isDark ? 'rgba(148,163,184,0.1)' : 'rgba(37,99,235,0.08)',
                color: isDark ? '#94a3b8' : '#2563EB',
                border: 'none', borderRadius: '0.625rem', padding: '0.4rem 0.6rem',
                cursor: 'pointer', fontSize: '0.95rem', flexShrink: 0,
              }}
            >
              {isDark ? '☀️' : '🌙'}
            </button>

            <div style={{ position: 'relative' }} ref={langRef} className="d-none d-sm-block flex-shrink-0">
              <button
                onClick={() => setLangOpen(o => !o)}
                aria-label="Select language"
                aria-expanded={langOpen}
                aria-haspopup="true"
                style={{
                  display: 'flex', alignItems: 'center', gap: '0.3rem',
                  background: 'rgba(37,99,235,0.08)', color: '#2563EB',
                  border: 'none', borderRadius: '0.625rem', padding: '0.4rem 0.6rem',
                  cursor: 'pointer', fontWeight: 600, fontSize: '0.78rem', whiteSpace: 'nowrap',
                }}
              >
                🌐 {locale.toUpperCase()} ▾
              </button>

              {langOpen && (
                <div style={{
                  position: 'absolute', top: 'calc(100% + 8px)', right: 0,
                  background: dropBg, border: dropBorder, borderRadius: '0.875rem',
                  boxShadow: '0 16px 40px rgba(0,0,0,0.15)', minWidth: 160, zIndex: 1100, overflow: 'hidden'
                }}>
                  {languages.map(lang => (
                    <button
                      key={lang.code}
                      aria-label={`Select ${lang.name}`}
                      onClick={() => {
                        setLanguage(lang.code);
                        setLangOpen(false);
                      }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: '0.6rem',
                        width: '100%', padding: '0.65rem 1rem', border: 'none',
                        background: locale === lang.code ? 'rgba(37,99,235,0.1)' : 'transparent',
                        color: locale === lang.code ? '#2563EB' : (isDark ? '#e2e8f0' : '#1e293b'),
                        fontWeight: locale === lang.code ? 700 : 500,
                        fontSize: '0.875rem', cursor: 'pointer',
                      }}
                    >
                      <span>{lang.flag}</span> <span style={{ flex: 1, textAlign: 'left' }}>{lang.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {user ? (
              <button
                onClick={logout}
                aria-label="Logout"
                style={{
                  background: 'linear-gradient(135deg,#DC2626,#EF4444)', color: 'white',
                  border: 'none', borderRadius: '0.625rem', padding: '0.4rem 0.72rem',
                  fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer',
                  whiteSpace: 'nowrap', flexShrink: 0,
                }}
              >
                🚪 <span className="d-none d-sm-inline">{t('logout') || 'Logout'}</span>
              </button>
            ) : (
              <Link
                to="/login"
                style={{
                  background: 'linear-gradient(135deg,#2563EB,#06B6D4)', color: 'white',
                  textDecoration: 'none', borderRadius: '0.625rem', padding: '0.45rem 1rem',
                  fontWeight: 700, fontSize: '0.85rem',
                }}
              >
                🔓 {t('login')}
              </Link>
            )}
          </div>
        </div>
      </div>
    </nav>
  )
}
