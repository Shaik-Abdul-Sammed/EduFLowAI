import { getFullApiUrl } from '../config/apiConfig'
import { wakeUpFetch, safeJson } from '../utils/wakeUpHandler'

export function mapAuthError(err, status) {
  if (typeof process !== 'undefined' && process?.env?.NODE_ENV !== 'test') {
    console.error('Auth error detail:', err)
  }

  const effectiveStatus = status || err?.status || err?.statusCode || (typeof err === 'number' ? err : undefined)
  const code = err?.code || (err?.cause && err.cause?.code)
  const errMsg = (err?.message || err?.error || (typeof err === 'string' ? err : '')).toLowerCase()

  if (effectiveStatus === 401) {
    if (code === 'USER_NOT_FOUND' || errMsg.includes('no account found') || errMsg.includes('user_not_found') || (errMsg.includes('not found') && errMsg.includes('email'))) {
      return 'No account found for this email. Create one?'
    }
    if (code === 'INVALID_PASSWORD' || errMsg.includes('wrong password') || errMsg.includes('invalid_password')) {
      return 'Wrong password for this email.'
    }
    if (err?.message && (err.message.includes('Invalid email or password') || err.message.includes('Fill Admin Credentials'))) {
      return err.message
    }
    return 'Wrong password for this email.'
  }
  if (effectiveStatus === 404) {
    return 'No account found for this email. Create one?'
  }
  if (effectiveStatus === 429) {
    const retryAfter = err?.retryAfter
    if (retryAfter && Number(retryAfter) > 0 && Number(retryAfter) < 120) {
      return `Too many login attempts. Please wait ${retryAfter} seconds and try again.`
    }
    return 'Too many login attempts. Please wait 15 minutes.'
  }
  if (effectiveStatus === 500 || effectiveStatus === 502 || effectiveStatus === 503 || effectiveStatus === 504) {
    return 'Server is temporarily unavailable. Please try again in a minute.'
  }

  if (
    errMsg.includes('failed to fetch') ||
    errMsg.includes('load failed') ||
    errMsg.includes('network') ||
    errMsg.includes('connection_refused') ||
    errMsg.includes('enotfound') ||
    errMsg.includes('timeout') ||
    errMsg.includes('abort') ||
    errMsg.includes('cors') ||
    errMsg.includes('cannot reach server') ||
    err?.name === 'TypeError'
  ) {
    return 'Cannot reach server. The backend may be waking up. Please wait 30 seconds and try again.'
  }

  if (errMsg.includes('user_not_found') || errMsg.includes('no account found') || (errMsg.includes('not found') && errMsg.includes('email'))) {
    return 'No account found for this email. Create one?'
  }

  if (errMsg.includes('wrong password') || errMsg.includes('invalid_password')) {
    return 'Wrong password for this email.'
  }

  if (errMsg.includes('invalid email') || errMsg.includes('invalid credential') || errMsg.includes('invalid password')) {
    if (err?.message && err.message.includes('Fill Admin Credentials')) return err.message
    return 'Wrong password for this email.'
  }

  if (errMsg.includes('429') || errMsg.includes('too many login attempts') || errMsg.includes('rate limit')) {
    return 'Too many login attempts. Please wait 15 minutes.'
  }
  if (errMsg.includes('500') || errMsg.includes('502') || errMsg.includes('temporarily unavailable')) {
    return 'Server is temporarily unavailable. Please try again in a minute.'
  }

  if (err?.message && !errMsg.includes('failed to fetch') && !errMsg.includes('networkerror') && !errMsg.includes('401')) {
    return err.message
  }

  return 'Something went wrong. Please try again.'
}

/**
 * Perform login using the real backend API.
 */
export async function loginWithRole({ role, username, email, password, institutionId }) {
  const effectiveEmail = email || username
  const effectiveUsername = username || email

  try {
    // 1. Resolve target institution ID (default 1 for demo/MVP without redundant HTTP round-trip)
    let targetInstId = institutionId
    if (!targetInstId || targetInstId === 'demo' || targetInstId === 1 || targetInstId === '1') {
      targetInstId = 1
    }

    // Clear any stale tokens before initiating login
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('accessToken')
      localStorage.removeItem('refreshToken')
      localStorage.removeItem('token')
    }

    // 2. Perform actual login
    const requestBody = {
      username: effectiveUsername,
      email: effectiveEmail,
      password,
      ...(role ? { role } : {})
    }
    if (targetInstId && targetInstId !== 'demo') {
      requestBody.institutionId = targetInstId
    }

    const loginResponse = await wakeUpFetch(getFullApiUrl('/v1/auth/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      skipAuth: true
    })

    if (!loginResponse.ok) {
      const errText = await loginResponse.text().catch(() => '')
      let errJson = {}
      try {
        errJson = JSON.parse(errText)
      } catch (parseErr) {
        errJson = { raw: errText, error: String(parseErr) }
      }
      const mappedMsg = mapAuthError({ ...errJson, retryAfter: errJson?.retryAfter }, loginResponse.status)
      const errorObj = new Error(mappedMsg)
      errorObj.status = loginResponse.status
      errorObj.code = errJson?.code
      errorObj.retryAfter = errJson?.retryAfter
      throw errorObj
    }

    const data = await safeJson(loginResponse)

    // 3. Store tokens
    if (data.accessToken) {
      localStorage.setItem('accessToken', data.accessToken)
      localStorage.setItem('token', data.accessToken)
    }
    if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken)

    return {
      token: data.accessToken,
      user: data.user
    }
  } catch (err) {
    const knownMessages = [
      "Invalid email or password. Please check and try again. If using demo, click 'Fill Admin Credentials'.",
      "Wrong password for this email.",
      "No account found for this email. Create one?",
      "Email not found. Did you mean to sign up?",
      "Too many login attempts. Please wait 15 minutes.",
      "Server is temporarily unavailable. Please try again in a minute.",
      "Cannot reach server. The backend may be waking up. Please wait 30 seconds and try again.",
      "Something went wrong. Please try again."
    ]
    if (knownMessages.includes(err.message)) {
      throw err
    }
    const friendlyMsg = mapAuthError(err, err?.status)
    const wrappedErr = new Error(friendlyMsg, { cause: err })
    if (err?.status) wrappedErr.status = err.status
    if (err?.code) wrappedErr.code = err.code
    if (err?.retryAfter) wrappedErr.retryAfter = err.retryAfter
    throw wrappedErr
  }
}

/**
 * Register a new institution and admin user.
 */
export async function registerInstitution(registrationData) {
  try {
    const response = await fetch(getFullApiUrl('/v1/institutions/register'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(registrationData)
    })

    const data = await safeJson(response)

    if (!response.ok) {
      const err = new Error(data.error || 'Registration failed')
      err.status = response.status
      throw err
    }

    if (data.accessToken) {
      localStorage.setItem('accessToken', data.accessToken)
      localStorage.setItem('token', data.accessToken)
    }
    if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken)

    return {
      token: data.accessToken,
      user: data.user
    }
  } catch (err) {
    console.error('Registration error:', err)
    throw err
  }
}

/**
 * Handle logout
 */
export async function logout() {
  const refreshToken = localStorage.getItem('refreshToken')
  if (refreshToken) {
    try {
      await fetch(getFullApiUrl('/v1/auth/logout'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken })
      })
    } catch (_e) {
      // Non-blocking logout network error: local tokens are cleared cleanly
    }
  }
  
  const authKeys = [
    'eduflow-ai-auth',
    'sri-sudha-auth',
    'sri-sudha-user',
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
}

/**
 * Automatically fetch a new access token using the refresh token
 */
export async function refreshSession() {
  const refreshToken = localStorage.getItem('refreshToken')
  if (!refreshToken) throw new Error('No refresh token available')

  const response = await fetch(getFullApiUrl('/v1/auth/refresh'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken })
  })

  if (!response.ok) {
    localStorage.removeItem('accessToken')
    localStorage.removeItem('refreshToken')
    throw new Error('Session expired')
  }

  const data = await safeJson(response)
  localStorage.setItem('accessToken', data.accessToken)
  localStorage.setItem('token', data.accessToken)
  localStorage.setItem('refreshToken', data.refreshToken)
  
  return data.accessToken
}
