import { createContext, useMemo, useState, useEffect, useContext, useCallback } from 'react'
import { loginWithRole, logout as apiLogout, registerInstitution } from '../services/authService'

const STORAGE_KEY = 'eduflow-ai-auth'
const LANGUAGE_KEY = 'eduflow-ai-language'
// Legacy keys — read once for migration, then delete
const LEGACY_AUTH_KEY = 'sri-sudha-auth'
const LEGACY_USER_KEY = 'sri-sudha-user'
const LEGACY_LANG_KEY = 'sri-sudha-language'
const AuthContext = createContext(null)

/** Read from new key, fall back to legacy key, migrate on the fly */
function readWithMigration(newKey, legacyKey) {
  try {
    const newVal = localStorage.getItem(newKey)
    if (newVal) return newVal
    const legacyVal = localStorage.getItem(legacyKey)
    if (legacyVal) {
      localStorage.setItem(newKey, legacyVal)
      localStorage.removeItem(legacyKey)
    }
    return legacyVal
  } catch {
    return null
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const storedAuth = readWithMigration(STORAGE_KEY, LEGACY_AUTH_KEY)
      if (storedAuth) {
        const parsed = JSON.parse(storedAuth)
        if (parsed?.user) return parsed.user
      }
      return null
    } catch {
      return null
    }
  })

  const [token, setToken] = useState(() => {
    try {
      const storedAuth = localStorage.getItem(STORAGE_KEY)
      if (storedAuth) {
        const parsed = JSON.parse(storedAuth)
        if (parsed?.token) return parsed.token
      }
      return localStorage.getItem('accessToken')
    } catch {
      return null
    }
  })
  const [language, setLanguage] = useState(
    readWithMigration(LANGUAGE_KEY, LEGACY_LANG_KEY) || 'English'
  )

  useEffect(() => {
    const syncAuthFromStorage = () => {
      try {
        const storedRaw = localStorage.getItem(STORAGE_KEY)
        const parsed = storedRaw ? JSON.parse(storedRaw) : null
        const storedToken = parsed?.token || localStorage.getItem('accessToken') || localStorage.getItem('token') || null
        if (!storedToken) {
          setUser((prev) => (prev ? null : prev))
          setToken((prev) => (prev ? null : prev))
          return
        }
        if (storedToken !== token) {
          setToken(storedToken)
        }
        if (parsed?.user && !user) {
          setUser(parsed.user)
        }
      } catch {
        // Ignore storage read errors
      }
    }
    window.addEventListener('storage', syncAuthFromStorage)
    window.addEventListener('eduflow-auth-changed', syncAuthFromStorage)
    return () => {
      window.removeEventListener('storage', syncAuthFromStorage)
      window.removeEventListener('eduflow-auth-changed', syncAuthFromStorage)
    }
  }, [token, user])

  async function login(credentials) {
    const response = await loginWithRole(credentials)
    setUser(response.user)
    setToken(response.token)
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ user: response.user, token: response.token }))
    // Clean up any legacy keys
    localStorage.removeItem(LEGACY_AUTH_KEY)
    localStorage.removeItem(LEGACY_USER_KEY)
    if (response.token) {
      localStorage.setItem('accessToken', response.token)
      localStorage.setItem('token', response.token)
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('eduflow-auth-changed'))
    return response
  }

  async function register(registrationData) {
    const response = await registerInstitution(registrationData)
    setUser(response.user)
    setToken(response.token)
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ user: response.user, token: response.token }))
    localStorage.removeItem(LEGACY_AUTH_KEY)
    localStorage.removeItem(LEGACY_USER_KEY)
    if (response.token) {
      localStorage.setItem('accessToken', response.token)
      localStorage.setItem('token', response.token)
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('eduflow-auth-changed'))
    return response
  }

  async function logout() {
    if (typeof apiLogout === 'function') {
      try {
        await apiLogout()
      } catch (e) {
        console.warn('API logout failed:', e)
      }
    }
    setUser(null)
    setToken(null)
    const authKeys = [
      STORAGE_KEY,
      LEGACY_AUTH_KEY,
      LEGACY_USER_KEY,
      'accessToken',
      'refreshToken',
      'token',
      'user',
      'role',
      'studentName',
      'institutionId',
    ]
    for (const key of authKeys) {
      try { localStorage.removeItem(key) } catch (_e) { /* ignored */ }
      try { sessionStorage.removeItem(key) } catch (_e) { /* ignored */ }
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('eduflow-auth-changed'))
  }

  function updateLanguage(value) {
    setLanguage(value)
    localStorage.setItem(LANGUAGE_KEY, value)
    localStorage.removeItem(LEGACY_LANG_KEY)
  }

  function setAuthSession({ token: nextToken, user: nextUser }) {
    if (nextUser) setUser(nextUser)
    if (nextToken) setToken(nextToken)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ user: nextUser, token: nextToken }))
      localStorage.removeItem(LEGACY_AUTH_KEY)
      localStorage.removeItem(LEGACY_USER_KEY)
      if (nextToken) {
        localStorage.setItem('accessToken', nextToken)
        localStorage.setItem('token', nextToken)
      }
      if (nextUser?.role) {
        localStorage.setItem('role', nextUser.role)
      }
    } catch {
      // Ignore storage errors in sandboxed contexts
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('eduflow-auth-changed'))
  }

  const updateUser = useCallback((updates = {}) => {
    setUser((prev) => {
      if (!prev) return prev
      const nextUser = { ...prev, ...updates }
      try {
        const storedRaw = localStorage.getItem(STORAGE_KEY)
        const parsed = storedRaw ? JSON.parse(storedRaw) : {}
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...parsed, user: nextUser, token: parsed?.token || token }))
      } catch {
        // Ignore storage write errors in restricted browsing modes
      }
      return nextUser
    })
  }, [token])

  const value = useMemo(
    () => ({
      user,
      token,
      isAuthenticated: !!token,
      language,
      login,
      register,
      logout,
      updateLanguage,
      updateUser,
      setAuthSession,
    }),
    [user, token, language, updateUser],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider')
  }
  return context
}

export { AuthContext }
