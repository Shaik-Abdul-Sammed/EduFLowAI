import { useState, useEffect } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { Eye, EyeOff, ShieldCheck, Mail, Lock, Sparkles, ArrowRight, KeyRound, Globe, Copy, Check } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { DEMO_ACCOUNTS } from '../../config/demoCredentials'
import { mapAuthError } from '../../services/authService'
import { getFullApiUrl } from '../../config/apiConfig'
import { wakeUpFetch, safeJson } from '../../utils/wakeUpHandler'

function resolveDashboardRoute(role) {
  if (role === 'finance_officer' || role === 'accounts_staff') return '/finance-dashboard'
  if (role === 'superadmin' || role === 'registrar') return '/admin-dashboard'
  return `/${role || 'admin'}-dashboard`
}

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { login, setAuthSession } = useAuth()
  const [ssoProviders, setSsoProviders] = useState([])
  const [ssoLoading, setSsoLoading] = useState(false)

  const queryParams = new URLSearchParams(location.search)
  const queryInstId = queryParams.get('institutionId')

  const [email, setEmail] = useState(() => {
    try {
      return localStorage.getItem('eduflow_remembered_email') || ''
    } catch {
      return ''
    }
  })
  const [password, setPassword] = useState('')
  const [institutionId, setInstitutionId] = useState('demo')
  const [phone, setPhone] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(() => {
    try {
      return Boolean(localStorage.getItem('eduflow_remembered_email')) ||
        localStorage.getItem('eduflow_remember_me') === 'true'
    } catch {
      return false
    }
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [copiedField, setCopiedField] = useState(null)

  // Student login state
  const [loginMode, setLoginMode] = useState('staff') // 'staff' | 'student'
  const [rollNumber, setRollNumber] = useState('')
  const [dob, setDob] = useState('') // DDMMYYYY
  const [studentLoading, setStudentLoading] = useState(false)
  const [studentError, setStudentError] = useState('')
  const [requirePasswordReset, setRequirePasswordReset] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [resetError, setResetError] = useState('')
  const [resetLoading, setResetLoading] = useState(false)

  const [pendingStudentAuth, setPendingStudentAuth] = useState(null)

  async function handleStudentLogin(e) {
    e.preventDefault()
    if (!rollNumber || !dob) {
      setStudentError('Please enter both Roll Number and Date of Birth.')
      return
    }
    setStudentLoading(true)
    setStudentError('')
    try {
      const res = await wakeUpFetch(getFullApiUrl('/v1/auth/student-login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rollNumber: rollNumber.trim(), dob: dob.trim() }),
        skipAuth: true,
      })
      const data = await safeJson(res)
      if (!res.ok) {
        if (res.status === 429) {
          setStudentError(data?.message || data?.error || 'Too many login attempts. Please wait a moment and try again.')
        } else {
          setStudentError(data?.message || data?.error || 'Invalid Roll Number or Date of Birth.')
        }
        return
      }
      const authToken = data.accessToken || data.token
      const studentUser = data.user || {
        id: data.id || `student-${rollNumber.trim()}`,
        role: 'student',
        rollNumber: data.rollNumber || rollNumber.trim(),
        name: data.name || rollNumber.trim(),
      }
      localStorage.setItem('token', authToken)
      localStorage.setItem('accessToken', authToken)
      localStorage.setItem('role', 'student')
      localStorage.setItem('studentName', studentUser.name || rollNumber)
      if (typeof setAuthSession === 'function') {
        setAuthSession({ token: authToken, user: studentUser })
      }
      if (data.mustChangePassword) {
        setPendingStudentAuth({ token: authToken, user: studentUser })
        setRequirePasswordReset(true)
        return
      }
      navigate('/student-dashboard', { replace: true })
    } catch {
      setStudentError('Cannot reach server. The backend may be waking up. Please wait 30 seconds and try again.')
    } finally {
      setStudentLoading(false)
    }
  }

  function handleFillDemoStudentDob(roll = 'SS26', birth = '15082004') {
    setLoginMode('student')
    setRequirePasswordReset(false)
    setRollNumber(roll)
    setDob(birth)
    setStudentError('')
  }

  async function handlePasswordResetSubmit(e) {
    e.preventDefault()
    setResetError('')
    if (!newPassword || newPassword.length < 6) {
      setResetError('Password must be at least 6 characters long.')
      return
    }
    if (newPassword !== confirmPassword) {
      setResetError('Passwords do not match.')
      return
    }
    setResetLoading(true)
    try {
      const authToken = pendingStudentAuth?.token || localStorage.getItem('accessToken') || localStorage.getItem('token') || ''
      if (typeof fetch === 'function' && authToken) {
        const res = await wakeUpFetch(getFullApiUrl('/v1/auth/change-password'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ newPassword }),
        })
        if (!res.ok) {
          const data = await safeJson(res, {})
          setResetError(data?.error || 'Password update failed. Please try again.')
          return
        }
      }
      if (pendingStudentAuth && typeof setAuthSession === 'function') {
        setAuthSession(pendingStudentAuth)
      }
      navigate('/student-dashboard', { replace: true })
    } catch {
      setResetError('Unable to reach server while updating password. Please try again.')
    } finally {
      setResetLoading(false)
    }
  }

  const handleCopy = (text, field) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text)
      setCopiedField(field)
      setTimeout(() => setCopiedField(null), 2000)
    }
  }

  useEffect(() => {
    let isMounted = true
    // When URL contains ?institutionId=X or demo, fetch active SSO providers
    const targetInstId = queryInstId || (institutionId !== 'demo' ? institutionId : '1')
    if (typeof fetch !== 'function') {
      return
    }
    fetch(getFullApiUrl(`/v1/sso/${targetInstId}/providers`))
      .then(res => res.ok ? safeJson(res) : null)
      .then(data => {
        if (!isMounted) return
        if (data && data.providers && data.providers.length > 0) {
          setSsoProviders(data.providers)
        } else {
          setSsoProviders([
            { id: 1, provider_type: 'OIDC', display_name: 'Login with Google Workspace' },
            { id: 2, provider_type: 'SAML', display_name: 'Login with Institutional SSO (SAML 2.0)' },
            { id: 3, provider_type: 'LDAP', display_name: 'Login with Campus Active Directory / LDAP' }
          ])
        }
      })
      .catch(() => {
        if (!isMounted) return
        // Fallback demo providers for UI responsiveness
        setSsoProviders([
          { id: 1, provider_type: 'OIDC', display_name: 'Login with Google Workspace' },
          { id: 2, provider_type: 'SAML', display_name: 'Login with Institutional SSO (SAML 2.0)' },
          { id: 3, provider_type: 'LDAP', display_name: 'Login with Campus Active Directory / LDAP' }
        ])
      })

    return () => {
      isMounted = false
    }
  }, [queryInstId, institutionId])

  const handleSSOLogin = async (provider) => {
    setSsoLoading(true)
    setError('')
    try {
      const targetInstId = queryInstId || (institutionId !== 'demo' ? institutionId : '1')
      if (provider.provider_type === 'SAML') {
        const res = await wakeUpFetch(getFullApiUrl(`/v1/sso/${targetInstId}/saml/login`), { method: 'POST', skipAuth: true })
        const json = await safeJson(res)
        if (json.redirectUrl) {
          window.location.assign(json.redirectUrl)
          return
        }
        setError('SAML Identity Provider URL is not configured for this institution.')
      } else if (provider.provider_type === 'OIDC') {
        const res = await wakeUpFetch(getFullApiUrl(`/v1/sso/${targetInstId}/oidc/login`), { method: 'POST', skipAuth: true })
        const json = await safeJson(res)
        if (json.redirectUrl) {
          window.location.assign(json.redirectUrl)
          return
        }
        setError('OIDC Identity Provider URL is not configured for this institution.')
      } else {
        // LDAP
        if (!email.trim() || !password.trim()) {
          setError('Enter your institutional LDAP email/username and password first.')
          return
        }
        const res = await wakeUpFetch(getFullApiUrl(`/v1/sso/${targetInstId}/ldap/login`), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: email.trim(), password }),
          skipAuth: true,
        })
        const json = await safeJson(res)
        if (!res.ok) {
          setError(json?.error || 'LDAP authentication failed')
          return
        }
        if (json.token) {
          if (typeof setAuthSession === 'function') {
            setAuthSession({ token: json.token, user: json.user || { id: 'ldap-faculty', role: 'faculty', name: 'Faculty User', email: email.trim() } })
          } else {
            localStorage.setItem('accessToken', json.token)
            localStorage.setItem('token', json.token)
          }
          const targetRole = json.user?.role || 'faculty'
          navigate(resolveDashboardRoute(targetRole))
          return
        }
      }
    } catch (err) {
      setError(err.message || 'SSO authentication failed')
    } finally {
      setSsoLoading(false)
    }
  }

  const handleFillAccount = (accountId) => {
    const acc = DEMO_ACCOUNTS.find(a => a.id === accountId) || DEMO_ACCOUNTS[0]
    setLoginMode('staff')
    setRequirePasswordReset(false)
    setEmail(acc.email)
    setPassword(acc.password)
    setInstitutionId(acc.institutionId || 'demo')
    setPhone(acc.phone || '')
    setError('')
    setStudentError('')
  }

  const handleFillAdmin = () => handleFillAccount('admin')
  const handleFillDean = () => handleFillAccount('dean')
  const handleFillFaculty = () => handleFillAccount('faculty')
  const handleFillStudent = () => handleFillAccount('student')

  const handleRememberMeChange = (e) => {
    const checked = e.target.checked
    setRememberMe(checked)
    try {
      localStorage.setItem('eduflow_remember_me', String(checked))
      if (!checked) {
        localStorage.removeItem('eduflow_remembered_email')
      }
    } catch {
      // Ignore
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    if (!email.trim() || !password.trim()) {
      setError('Email and password are required')
      return
    }

    setLoading(true)

    const attemptLogin = async () => {
      try {
        const res = await login({
          email: email.trim(),
          username: email.trim(),
          password,
          institutionId: institutionId || 'demo',
        })

        try {
          if (rememberMe) {
            localStorage.setItem('eduflow_remembered_email', email.trim())
            localStorage.setItem('eduflow_remember_me', 'true')
          } else {
            localStorage.removeItem('eduflow_remembered_email')
          }
        } catch {
          // Ignore
        }

        const role = res?.user?.role || 'admin'
        navigate(resolveDashboardRoute(role), { replace: true })
      } catch (err) {
        const status = err?.status || err?.statusCode || (err?.cause && err.cause?.status)
        const errMsg = (err?.message || '').toLowerCase()
        const is503 = status === 503 || errMsg.includes('503') || errMsg.includes('service unavailable')
        const is401 = status === 401 || errMsg.includes('401') || errMsg.includes('invalid credentials') || errMsg.includes('invalid email or password') || errMsg.includes('wrong password') || errMsg.includes('no account found')

        if (is503) {
          setError('Database not seeded yet. Click here to seed now.')
          setLoading(false)
          return
        }

        if (is401) {
          setError('Invalid email or password. If you just seeded the database, wait 5 seconds and click Login again.')
          setLoading(false)
          return
        }

        const friendly = mapAuthError(err)
        setError(friendly)
        setLoading(false)
      }
    }

    await attemptLogin()
  }

  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #0A2540 0%, #061325 50%, #0B192C 100%)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '2rem 1rem',
    }}>
      <div
        className="login-card"
        style={{
          width: '100%',
          maxWidth: 520,
          background: 'var(--card-bg, #ffffff)',
          border: '1px solid var(--border-color, rgba(255, 255, 255, 0.1))',
          borderRadius: '1.25rem',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.4), 0 0 0 1px var(--border-color, rgba(255, 255, 255, 0.1))',
          padding: '24px',
          overflow: 'visible',
          boxSizing: 'border-box',
        }}
      >
        {/* Section 1 - Brand Header */}
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.75rem',
            marginBottom: '0.5rem',
          }}>
            <img
              src="/logo.svg"
              alt="EduFlow AI"
              width="48"
              height="48"
              style={{
                width: 48,
                height: 48,
                borderRadius: '12px',
                objectFit: 'contain',
              }}
            />
            <span style={{
              fontSize: '1.75rem',
              fontWeight: 800,
              color: 'var(--hero-text, var(--app-text, #0A2540))',
              letterSpacing: '-0.02em',
            }}>
              EduFlow AI
            </span>
          </div>
          <p style={{
            color: 'var(--app-text-muted, #64748B)',
            fontSize: '0.925rem',
            fontWeight: 500,
            margin: 0,
          }}>
            The Autonomous Institution Operating System
          </p>
        </div>

        {/* Section 2 - Demo Credentials Helper Card */}
        <div style={{
          background: 'var(--demo-card-bg, #EFF6FF)',
          border: '1.5px solid var(--demo-card-border, #93C5FD)',
          borderRadius: '0.875rem',
          padding: '1.25rem',
          marginBottom: '1.75rem',
          boxShadow: '0 4px 14px rgba(37, 99, 235, 0.08)',
        }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            marginBottom: '0.875rem',
          }}>
            <Sparkles size={16} color="#2563EB" />
            <h3 style={{
              fontSize: '0.95rem',
              fontWeight: 700,
              color: 'var(--demo-text, #1E3A8A)',
              margin: 0,
            }}>
              Try the Demo
            </h3>
            <span style={{
              fontSize: '0.7rem',
              fontWeight: 600,
              background: 'rgba(37, 99, 235, 0.15)',
              color: '#2563EB',
              padding: '0.15rem 0.5rem',
              borderRadius: '9999px',
              marginLeft: 'auto',
            }}>
              One-Tap Access
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.875rem' }}>
            {/* Admin option */}
            <div style={{
              background: 'var(--demo-inner-bg, #FFFFFF)',
              border: '1px solid var(--demo-inner-border, #BFDBFE)',
              borderRadius: '0.625rem',
              padding: '0.875rem',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
                <span style={{ fontSize: '0.825rem', fontWeight: 700, color: 'var(--demo-text, #1E3A8A)' }}>
                  For Administrators <span style={{ color: 'var(--demo-text-muted, #1E40AF)', fontWeight: 500 }}>(NAAC / NIRF / Insights)</span>
                </span>
              </div>
              <div style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                marginBottom: '0.875rem',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                  <div style={{ fontSize: '0.925rem', color: 'var(--demo-text, #1E3A8A)' }}>
                    <strong>Admin Email:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.95rem', letterSpacing: '0.01em' }}>admin@demo.edu</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy('admin@demo.edu', 'email')}
                    title="Copy Admin Email"
                    aria-label="Copy Admin Email"
                    style={{
                      background: copiedField === 'email' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(37, 99, 235, 0.1)',
                      border: '1px solid',
                      borderColor: copiedField === 'email' ? '#10B981' : '#93C5FD',
                      color: copiedField === 'email' ? '#059669' : '#2563EB',
                      borderRadius: '6px',
                      padding: '0.25rem 0.6rem',
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.3rem',
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    {copiedField === 'email' ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedField === 'email' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                  <div style={{ fontSize: '0.925rem', color: 'var(--demo-text, #1E3A8A)' }}>
                    <strong>Password:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.95rem', letterSpacing: '0.01em' }}>Demo@2026</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy('Demo@2026', 'password')}
                    title="Copy Password"
                    aria-label="Copy Password"
                    style={{
                      background: copiedField === 'password' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(37, 99, 235, 0.1)',
                      border: '1px solid',
                      borderColor: copiedField === 'password' ? '#10B981' : '#93C5FD',
                      color: copiedField === 'password' ? '#059669' : '#2563EB',
                      borderRadius: '6px',
                      padding: '0.25rem 0.6rem',
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.3rem',
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    {copiedField === 'password' ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedField === 'password' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={handleFillAdmin}
                style={{
                  width: '100%',
                  background: '#2563EB',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '0.5rem',
                  padding: '0.6rem 0.875rem',
                  fontSize: '0.825rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.4rem',
                  transition: 'background 0.15s ease',
                  boxShadow: '0 2px 4px rgba(37, 99, 235, 0.25)',
                }}
              >
                <span>Fill Admin Credentials</span>
                <ArrowRight size={14} />
              </button>
            </div>

            {/* Dean option */}
            <div style={{
              background: 'var(--demo-inner-bg, #FFFFFF)',
              border: '1px solid var(--demo-inner-border, #BFDBFE)',
              borderRadius: '0.625rem',
              padding: '0.75rem',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.35rem' }}>
                <span style={{ fontSize: '0.825rem', fontWeight: 700, color: 'var(--app-text, #1E293B)' }}>
                  For College Dean <span style={{ color: 'var(--app-text-muted, #64748B)', fontWeight: 500 }}>(personal demo)</span>
                </span>
              </div>
              <div style={{ fontSize: '0.775rem', color: 'var(--app-text-muted, #475569)', marginBottom: '0.5rem', fontFamily: 'monospace' }}>
                Email: <strong>s9010150809@gmail.com</strong> • Phone: <strong>9010150809</strong>
              </div>
              <button
                type="button"
                onClick={handleFillDean}
                style={{
                  width: '100%',
                  background: '#0F766E',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '0.5rem',
                  padding: '0.45rem 0.75rem',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.35rem',
                  transition: 'background 0.15s ease',
                }}
              >
                <span>Fill Dean Credentials</span>
                <ArrowRight size={13} />
              </button>
            </div>
            {/* Faculty & Student Default Credentials Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.625rem' }}>
              {/* Faculty default credentials */}
              <div style={{
                background: 'var(--demo-inner-bg, #FFFFFF)',
                border: '1px solid var(--demo-inner-border, #BFDBFE)',
                borderRadius: '0.625rem',
                padding: '0.75rem',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '0.5rem',
              }}>
                <div>
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--app-text, #1E293B)', marginBottom: '0.25rem' }}>
                    For Faculty <span style={{ color: 'var(--app-text-muted, #64748B)', fontWeight: 500 }}>(Attendance)</span>
                  </div>
                  <div style={{ fontSize: '0.71rem', color: 'var(--app-text-muted, #475569)', fontFamily: 'monospace', lineHeight: 1.45 }}>
                    <div style={{ whiteSpace: 'nowrap' }}><strong>faculty@eduflow.edu</strong></div>
                    <div>Pass: <strong>Demo@2026</strong></div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleFillFaculty}
                  style={{
                    width: '100%',
                    background: '#7C3AED',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '0.5rem',
                    padding: '0.45rem 0.65rem',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.35rem',
                  }}
                >
                  <span>Fill Faculty Credentials</span>
                  <ArrowRight size={13} />
                </button>
              </div>

              {/* Student default credentials */}
              <div style={{
                background: 'var(--demo-inner-bg, #FFFFFF)',
                border: '1px solid var(--demo-inner-border, #BFDBFE)',
                borderRadius: '0.625rem',
                padding: '0.75rem',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '0.5rem',
              }}>
                <div>
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--app-text, #1E293B)', marginBottom: '0.25rem' }}>
                    For Student <span style={{ color: 'var(--app-text-muted, #64748B)', fontWeight: 500 }}>(Portal &amp; ID)</span>
                  </div>
                  <div style={{ fontSize: '0.71rem', color: 'var(--app-text-muted, #475569)', fontFamily: 'monospace', lineHeight: 1.45 }}>
                    <div style={{ whiteSpace: 'nowrap' }}><strong>student@eduflow.edu</strong></div>
                    <div>Pass: <strong>Demo@2026</strong> | Roll: <strong>SS26</strong></div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleFillStudent}
                  style={{
                    width: '100%',
                    background: '#059669',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '0.5rem',
                    padding: '0.45rem 0.65rem',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.35rem',
                  }}
                >
                  <span>Fill Student Credentials</span>
                  <ArrowRight size={13} />
                </button>
              </div>
            </div>

            {/* Multi-Persona Fast Switcher */}
            <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px dashed var(--demo-inner-border, #BFDBFE)' }}>
              <div style={{ fontSize: '0.775rem', fontWeight: 700, color: 'var(--demo-text, #1E3A8A)', marginBottom: '0.4rem' }}>
                🚀 Switch Evaluation Sandbox Persona:
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '0.4rem' }}>
                {DEMO_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => handleFillAccount(acc.id)}
                    style={{
                      background: email === acc.email ? '#2563EB' : 'var(--demo-inner-bg, #FFFFFF)',
                      color: email === acc.email ? '#FFFFFF' : 'var(--app-text, #1E293B)',
                      border: '1px solid',
                      borderColor: email === acc.email ? '#2563EB' : 'var(--demo-inner-border, #CBD5E1)',
                      borderRadius: '0.375rem',
                      padding: '0.35rem 0.5rem',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      textAlign: 'left',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      transition: 'all 0.15s ease'
                    }}
                    title={acc.description}
                  >
                    {acc.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Error Alert */}
        {error && (
          <div
            role="alert"
            style={{
              background: 'rgba(239, 68, 68, 0.1)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: '#DC2626',
              padding: '0.75rem 1rem',
              borderRadius: '0.625rem',
              fontSize: '0.85rem',
              marginBottom: '1.25rem',
              lineHeight: 1.45,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              flexWrap: 'wrap',
            }}
          >
            <span>
              {typeof error === 'string' && error.includes('Database not seeded yet') ? (
                <>
                  Database is still initializing or unseeded. Contact your system administrator or{' '}
                  <Link to="/help" style={{ color: '#2563EB', fontWeight: 700, textDecoration: 'underline' }}>
                    view setup assistance
                  </Link>
                  .
                </>
              ) : (
                <>
                  {error}{' '}
                  {typeof error === 'string' && error.includes('Create one?') && (
                    <Link to="/register-institution" style={{ color: '#2563EB', fontWeight: 700, textDecoration: 'underline' }}>
                      Register here
                    </Link>
                  )}
                </>
              )}
            </span>
            <Link
              to="/help"
              style={{
                color: 'var(--app-text-muted, #64748B)',
                fontSize: '0.8rem',
                fontWeight: 600,
                textDecoration: 'underline',
                whiteSpace: 'nowrap',
                marginLeft: 'auto'
              }}
            >
              Forgot Password?
            </Link>
          </div>
        )}

        {/* Institutional SSO Section */}
        {ssoProviders.length > 0 && (
          <div style={{ marginBottom: '1.25rem' }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              marginBottom: '0.65rem'
            }}>
              <KeyRound size={16} color="#4F46E5" />
              <span style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--app-text, #1E293B)' }}>
                Institutional Single Sign-On (SSO)
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {ssoProviders.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={ssoLoading}
                  onClick={() => handleSSOLogin(p)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.5rem',
                    width: '100%',
                    padding: '0.55rem 0.75rem',
                    background: p.provider_type === 'SAML' ? '#1E1B4B' : p.provider_type === 'LDAP' ? '#0F766E' : '#2563EB',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '0.5rem',
                    fontSize: '0.825rem',
                    fontWeight: 600,
                    cursor: ssoLoading ? 'not-allowed' : 'pointer',
                    transition: 'opacity 0.15s ease'
                  }}
                >
                  <Globe size={14} />
                  <span>{p.display_name}</span>
                </button>
              ))}
            </div>

            <div style={{
              display: 'flex',
              alignItems: 'center',
              margin: '1rem 0 0.75rem',
              color: 'var(--app-text-muted, #94A3B8)',
              fontSize: '0.75rem'
            }}>
              <div style={{ flex: 1, height: '1px', background: 'var(--border-color, #E2E8F0)' }} />
              <span style={{ padding: '0 0.5rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Or Standard Credentials
              </span>
              <div style={{ flex: 1, height: '1px', background: 'var(--border-color, #E2E8F0)' }} />
            </div>
          </div>
        )}

        {/* Section 3 - Login Form */}
        {/* Login Mode Tab Switcher */}
        <div style={{ display: 'flex', gap: 0, marginBottom: '1.25rem', borderRadius: '0.625rem', overflow: 'hidden', border: '1px solid var(--border-color, #CBD5E1)' }}>
          <button
            type="button"
            onClick={() => { setLoginMode('staff'); setStudentError('') }}
            aria-pressed={loginMode === 'staff'}
            style={{
              flex: 1, padding: '0.6rem', fontSize: '0.875rem', fontWeight: 600,
              background: loginMode === 'staff' ? 'linear-gradient(135deg, #0A2540, #1E3A8A)' : 'transparent',
              color: loginMode === 'staff' ? '#fff' : 'var(--app-text-muted, #64748B)',
              border: 'none', cursor: 'pointer', transition: 'all 0.15s',
            }}
          >
            🏫 Staff / Faculty
          </button>
          <button
            type="button"
            onClick={() => { setLoginMode('student'); setError('') }}
            aria-pressed={loginMode === 'student'}
            data-testid="student-tab-btn"
            style={{
              flex: 1, padding: '0.6rem', fontSize: '0.875rem', fontWeight: 600,
              background: loginMode === 'student' ? 'linear-gradient(135deg, #16a34a, #15803d)' : 'transparent',
              color: loginMode === 'student' ? '#fff' : 'var(--app-text-muted, #64748B)',
              border: 'none', borderLeft: '1px solid var(--border-color, #CBD5E1)', cursor: 'pointer', transition: 'all 0.15s',
            }}
          >
            🎓 Student
          </button>
        </div>

        {/* Student Login Form */}
        {loginMode === 'student' && !requirePasswordReset && (
          <form onSubmit={handleStudentLogin} style={{ width: '100%', margin: 0, padding: 0 }} data-testid="student-login-form">
            {studentError && (
              <div role="alert" style={{
                background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
                color: '#DC2626', padding: '0.75rem 1rem', borderRadius: '0.625rem',
                fontSize: '0.85rem', marginBottom: '1rem',
              }}>
                {studentError}
              </div>
            )}
            <div style={{ marginBottom: '1.15rem' }}>
              <label htmlFor="rollNumber" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--app-text, #1E293B)', marginBottom: '0.35rem' }}>
                Roll Number
              </label>
              <input
                id="rollNumber"
                name="rollNumber"
                type="text"
                autoComplete="username"
                className="form-control"
                required
                value={rollNumber}
                onChange={e => setRollNumber(e.target.value)}
                placeholder="e.g. 2024-CSE-042"
                aria-label="Roll Number"
                data-testid="roll-number-input"
                style={{ width: '100%', padding: '0.65rem 0.85rem', fontSize: '0.925rem', background: 'var(--input-bg, #FFFFFF)', color: 'var(--app-text, #1E293B)', border: '1px solid var(--border-color, #CBD5E1)', borderRadius: '0.625rem', outline: 'none', boxSizing: 'border-box' }}
              />
            </div>
            <div style={{ marginBottom: '1.25rem' }}>
              <label htmlFor="dob" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--app-text, #1E293B)', marginBottom: '0.35rem' }}>
                Date of Birth <span style={{ fontWeight: 500, color: '#475569' }}>(DDMMYYYY)</span>
              </label>
              <input
                id="dob"
                name="dob"
                type="text"
                className="form-control"
                required
                maxLength={8}
                value={dob}
                onChange={e => setDob(e.target.value.replace(/\D/g, ''))}
                placeholder="e.g. 15082004"
                aria-label="Date of Birth in DDMMYYYY format"
                data-testid="dob-input"
                style={{ width: '100%', padding: '0.65rem 0.85rem', fontSize: '0.925rem', background: 'var(--input-bg, #FFFFFF)', color: 'var(--app-text, #1E293B)', border: '1px solid var(--border-color, #CBD5E1)', borderRadius: '0.625rem', outline: 'none', boxSizing: 'border-box', letterSpacing: '0.08em' }}
              />
              <p style={{ fontSize: '0.75rem', color: 'var(--app-text-muted, #475569)', margin: '0.3rem 0 0' }}>
                Demo: Roll <strong>SS26</strong> or <strong>2024-CSE-042</strong>, DOB <strong>15082004</strong>
              </p>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => handleFillDemoStudentDob('SS26', '15082004')}
                  style={{
                    flex: 1,
                    background: 'rgba(16, 185, 129, 0.12)',
                    color: 'var(--app-text, #065F46)',
                    border: '1px solid rgba(16, 185, 129, 0.4)',
                    borderRadius: '0.5rem',
                    padding: '0.4rem 0.6rem',
                    fontSize: '0.76rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Fill Roll SS26 (Ananya)
                </button>
                <button
                  type="button"
                  onClick={() => handleFillDemoStudentDob('2024-CSE-042', '15082004')}
                  style={{
                    flex: 1,
                    background: 'rgba(37, 99, 235, 0.1)',
                    color: 'var(--app-text, #1E3A8A)',
                    border: '1px solid rgba(37, 99, 235, 0.35)',
                    borderRadius: '0.5rem',
                    padding: '0.4rem 0.6rem',
                    fontSize: '0.76rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Fill Roll 2024-CSE-042
                </button>
              </div>
            </div>
            <button
              type="submit"
              disabled={studentLoading}
              data-testid="student-login-btn"
              style={{
                width: '100%', background: studentLoading ? '#94a3b8' : 'linear-gradient(135deg, #16a34a, #15803d)',
                color: '#FFFFFF', border: 'none', borderRadius: '0.625rem',
                padding: '0.75rem 1.25rem', fontSize: '0.95rem', fontWeight: 700,
                cursor: studentLoading ? 'not-allowed' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
                boxShadow: '0 4px 12px rgba(22,163,74,0.25)',
              }}
            >
              <ShieldCheck size={18} />
              <span>{studentLoading ? 'Verifying...' : 'Login as Student'}</span>
            </button>
          </form>
        )}

        {/* First-Time Login: Mandatory Password Reset Screen */}
        {loginMode === 'student' && requirePasswordReset && (
          <form onSubmit={handlePasswordResetSubmit} style={{ width: '100%', margin: 0, padding: 0 }} data-testid="password-reset-form">
            <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '0.625rem', padding: '0.75rem 1rem', marginBottom: '1.25rem' }}>
              <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#065f46', marginBottom: '0.25rem' }}>
                🔐 First-Time Login: Security Setup
              </div>
              <div style={{ fontSize: '0.78rem', color: '#047857' }}>
                You are accessing your institutional portal for the first time. Please establish a secure permanent password to continue.
              </div>
            </div>

            {resetError && (
              <div role="alert" style={{
                background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
                color: '#DC2626', padding: '0.75rem 1rem', borderRadius: '0.625rem',
                fontSize: '0.85rem', marginBottom: '1rem',
              }}>
                {resetError}
              </div>
            )}

            <div style={{ marginBottom: '1.15rem' }}>
              <label htmlFor="newPassword" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--app-text, #1E293B)', marginBottom: '0.35rem' }}>
                Create Permanent Password
              </label>
              <input
                id="newPassword"
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                placeholder="••••••••"
                aria-label="New Permanent Password"
                style={{ width: '100%', padding: '0.65rem 0.85rem', fontSize: '0.925rem', background: 'var(--input-bg, #FFFFFF)', color: 'var(--app-text, #1E293B)', border: '1px solid var(--border-color, #CBD5E1)', borderRadius: '0.625rem', outline: 'none', boxSizing: 'border-box' }}
              />
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <label htmlFor="confirmPassword" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--app-text, #1E293B)', marginBottom: '0.35rem' }}>
                Confirm Permanent Password
              </label>
              <input
                id="confirmPassword"
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                aria-label="Confirm Permanent Password"
                style={{ width: '100%', padding: '0.65rem 0.85rem', fontSize: '0.925rem', background: 'var(--input-bg, #FFFFFF)', color: 'var(--app-text, #1E293B)', border: '1px solid var(--border-color, #CBD5E1)', borderRadius: '0.625rem', outline: 'none', boxSizing: 'border-box' }}
              />
            </div>

            <button
              type="submit"
              disabled={resetLoading}
              style={{
                width: '100%', background: resetLoading ? '#94a3b8' : 'linear-gradient(135deg, #059669, #047857)',
                color: '#FFFFFF', border: 'none', borderRadius: '0.625rem',
                padding: '0.75rem 1.25rem', fontSize: '0.95rem', fontWeight: 700,
                cursor: resetLoading ? 'not-allowed' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
                boxShadow: '0 4px 12px rgba(5,150,105,0.25)',
              }}
            >
              <ShieldCheck size={18} />
              <span>{resetLoading ? 'Saving Password...' : 'Save Password & Open Dashboard'}</span>
            </button>
          </form>
        )}

        {loginMode === 'staff' && (
        <form onSubmit={handleSubmit} style={{ width: '100%', margin: 0, padding: 0 }}>
          {/* Email Address Field */}
          <div style={{ marginBottom: '1.15rem', width: '100%' }}>
            <label
              htmlFor="email"
              style={{
                display: 'block',
                fontSize: '0.85rem',
                fontWeight: 600,
                color: 'var(--app-text, #1E293B)',
                marginBottom: '0.35rem',
              }}
            >
              Email Address
            </label>
            <div style={{ position: 'relative', width: '100%' }}>
              <input
                id="email"
                name="email"
                type="text"
                inputMode="email"
                autoComplete="username"
                className="form-control"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@demo.edu"
                aria-label="Email Address"
                style={{
                  width: '100%',
                  padding: '0.65rem 0.85rem 0.65rem 40px',
                  paddingLeft: '40px',
                  fontSize: '0.925rem',
                  background: 'var(--input-bg, #FFFFFF)',
                  color: 'var(--app-text, #1E293B)',
                  border: '1px solid var(--border-color, #CBD5E1)',
                  borderRadius: '0.625rem',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
              <Mail
                size={16}
                color="#94A3B8"
                style={{
                  position: 'absolute',
                  left: '0.85rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  pointerEvents: 'none',
                }}
              />
            </div>
            {phone && (
              <div style={{ fontSize: '0.75rem', color: 'var(--app-text-muted, #64748B)', marginTop: '0.25rem' }}>
                Associated Phone: {phone}
              </div>
            )}
          </div>

          {/* Password Field */}
          <div style={{ marginBottom: '1.25rem', width: '100%' }}>
            <label
              htmlFor="password"
              style={{
                display: 'block',
                fontSize: '0.85rem',
                fontWeight: 600,
                color: 'var(--app-text, #1E293B)',
                marginBottom: '0.35rem',
              }}
            >
              Password
            </label>
            <div style={{ position: 'relative', width: '100%' }}>
              <input
                id="password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className="form-control"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                aria-label="Password"
                style={{
                  width: '100%',
                  padding: '0.65rem 2.75rem 0.65rem 40px',
                  paddingLeft: '40px',
                  fontSize: '0.925rem',
                  background: 'var(--input-bg, #FFFFFF)',
                  color: 'var(--app-text, #1E293B)',
                  border: '1px solid var(--border-color, #CBD5E1)',
                  borderRadius: '0.625rem',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
              <Lock
                size={16}
                color="#94A3B8"
                style={{
                  position: 'absolute',
                  left: '0.85rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  pointerEvents: 'none',
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: '0.75rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  padding: '0.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  color: '#64748B',
                }}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {/* Remember Me & Forgot Password */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '1.5rem',
            fontSize: '0.85rem',
          }}>
            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.45rem',
              color: 'var(--app-text-muted, #475569)',
              cursor: 'pointer',
              userSelect: 'none',
            }}>
              <input
                id="rememberMe"
                name="rememberMe"
                type="checkbox"
                checked={rememberMe}
                onChange={handleRememberMeChange}
                style={{ cursor: 'pointer' }}
              />
              <span>Remember Me</span>
            </label>

            <Link
              to="/forgot-password"
              style={{
                color: 'var(--svc-blue, #2563EB)',
                textDecoration: 'none',
                fontWeight: 600,
              }}
            >
              Forgot Password?
            </Link>
          </div>

          {/* Primary Submit Button */}
          <button
            type="submit"
            disabled={loading}
            onClick={() => setError('')}
            style={{
              width: '100%',
              background: 'linear-gradient(135deg, var(--svc-navy, #0A2540) 0%, var(--svc-blue, #1E3A8A) 100%)',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '0.625rem',
              padding: '0.75rem 1.25rem',
              fontSize: '0.95rem',
              fontWeight: 700,
              cursor: loading ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              boxShadow: '0 4px 12px rgba(10, 37, 64, 0.25)',
              opacity: loading ? 0.75 : 1,
            }}
          >
            <ShieldCheck size={18} />
            <span>{loading ? 'Authenticating...' : 'Login Securely'}</span>
          </button>
        </form>
        )}

        {/* Section 4 - Footer */}
        <div style={{
          marginTop: '2rem',
          paddingTop: '1.25rem',
          borderTop: '1px solid var(--border-color, #F1F5F9)',
          textAlign: 'center',
          fontSize: '0.85rem',
          color: 'var(--app-text-muted, #64748B)',
        }}>
          <p style={{ margin: '0 0 0.5rem 0' }}>
            Don't have an account?{' '}
            <Link
              to="/signup"
              style={{
                color: 'var(--svc-blue, #2563EB)',
                fontWeight: 700,
                textDecoration: 'none',
              }}
            >
              Create one
            </Link>
          </p>
          <p style={{ margin: 0 }}>
            <Link
              to="/welcome"
              style={{
                color: 'var(--app-text-muted, #64748B)',
                textDecoration: 'none',
                fontSize: '0.8rem',
              }}
            >
              ← Back to Welcome
            </Link>
          </p>
        </div>
      </div>
    </div>
  )
}
