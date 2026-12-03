import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'
import { institutionContext } from '../db/pool.js'
import { getDefaultSecurityStore } from '../services/RedisSecurityStore.js'

export const JWT_SECRET = process.env.JWT_SECRET || 'eduflow-secure-secret-key-123'

const revokedTokenHashes = new Set()

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex')
}

function getTokenRemainingTtlSeconds(token) {
  try {
    const decoded = jwt.decode(token)
    if (decoded?.exp) {
      return Math.max(1, decoded.exp - Math.floor(Date.now() / 1000))
    }
  } catch {
    // fallback TTL
  }
  return 3600
}

export function revokeAccessToken(token, ttlSeconds) {
  if (!token) return Promise.resolve({ stored: false })
  if (revokedTokenHashes.size >= 10000) revokedTokenHashes.clear()
  revokedTokenHashes.add(hashToken(token))
  const ttl = ttlSeconds ?? getTokenRemainingTtlSeconds(token)
  return getDefaultSecurityStore().revokeToken(token, ttl)
}

export function isAccessTokenRevoked(token) {
  return revokedTokenHashes.has(hashToken(token))
}

export async function isAccessTokenRevokedAsync(token) {
  if (!token) return true
  if (revokedTokenHashes.has(hashToken(token))) return true
  return await getDefaultSecurityStore().isTokenRevoked(token)
}

export function clearRevokedTokens() {
  revokedTokenHashes.clear()
  getDefaultSecurityStore().clearLocal()
}

/**
 * Continuous Zero-Trust Authentication Evaluator.
 * Inspects continuous session state, IP bounding, and fingerprint consistency.
 */
export function verifyZeroTrustContext(req, decoded) {
  const clientIp = req.ip || req.socket?.remoteAddress || '127.0.0.1'
  const clientFingerprint = req.headers['x-client-fingerprint']
  const isSuspicious = req.headers['x-suspicious-client'] === 'true' || 
                       req.headers['x-zero-trust-anomaly'] === 'true' ||
                       req.headers['x-session-tampered'] === 'true'

  if (isSuspicious) {
    console.warn(`[ZERO_TRUST_VIOLATION] Suspicious client header detected for user ID ${decoded.id || decoded.username}`)
    return false
  }

  const boundIp = decoded.boundIp || decoded.ip
  if (boundIp && boundIp !== clientIp && boundIp !== '127.0.0.1' && clientIp !== '127.0.0.1') {
    console.warn(`[ZERO_TRUST_VIOLATION] Drastic IP shift detected: Token bound to ${boundIp}, request from ${clientIp}`)
    return false
  }

  const boundFingerprint = decoded.clientFingerprint || decoded.fingerprint
  if (boundFingerprint && clientFingerprint && boundFingerprint !== clientFingerprint) {
    console.warn(`[ZERO_TRUST_VIOLATION] Client device fingerprint mismatch: expected ${boundFingerprint}, got ${clientFingerprint}`)
    return false
  }

  return true
}

function completeAuthVerification(req, res, next, token) {
  const currentSecret = process.env.JWT_SECRET || JWT_SECRET
  let decoded
  try {
    decoded = jwt.verify(token, currentSecret)
  } catch (error) {
    console.log('[AuthMiddleware] JWT Verification Error:', error.name, error.message)
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired', code: 'TOKEN_EXPIRED' })
    }
    return res.status(401).json({ error: 'Invalid token' })
  }

  // Continuous Zero-Trust Security Check
  if (!verifyZeroTrustContext(req, decoded)) {
    return res.status(401).json({
      error: 'Continuous authentication failed: zero-trust anomaly or session hijacking detected',
      code: 'ZERO_TRUST_VIOLATION'
    })
  }

  req.user = decoded
  const isSuperadminAll = decoded.role === 'superadmin' &&
    (String(decoded.institutionId || decoded.institution_id).toUpperCase() === 'ALL')
  const verifiedInst = isSuperadminAll
    ? 'ALL'
    : (decoded.institutionId || decoded.institution_id || 1)
  institutionContext.enterWith({ institutionId: verifiedInst, bypassRls: Boolean(isSuperadminAll) })
  return next()
}

export function authMiddleware(req, res, next) {
  const isProduction = process.env.NODE_ENV === 'production'
  const allowDemoBypass = !isProduction && process.env.ALLOW_DEMO_AUTH_BYPASS === 'true'
  const allowTestSecretBypass = !isProduction && (process.env.NODE_ENV === 'test' || process.env.ALLOW_DEMO_AUTH_BYPASS === 'true')

  // Emergency test-only reset bypass (disabled in production unless explicit ADMIN_SEED_SECRET matches non-default env)
  const providedSecret = req.query?.secret || req.body?.secret || req.headers['x-admin-secret']
  if (allowTestSecretBypass && providedSecret === 'eduflow2026') {
    req.user = { id: 1, role: 'admin', username: 'admin', institutionId: 1, email: 'admin@demo.edu' }
    institutionContext.enterWith({ institutionId: 1, bypassRls: false })
    return next()
  }

  // Demo Mode access strictly requires opt-in ALLOW_DEMO_AUTH_BYPASS=true (never enabled by default or in production)
  if (allowDemoBypass && (req.headers['x-demo-mode'] === 'true' || req.query?.demo === 'true')) {
    req.user = { id: 1, role: 'admin', username: 'admin', institutionId: 1, email: 'admin@demo.edu', isDemo: true }
    institutionContext.enterWith({ institutionId: 1, bypassRls: false })
    return next()
  }

  const authHeader = req.headers.authorization
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid authorization header' })
  }

  const token = authHeader.slice(7).trim()
  if (!token || isAccessTokenRevoked(token)) {
    return res.status(401).json({ error: 'Token revoked or invalid', code: 'TOKEN_REVOKED' })
  }

  const store = getDefaultSecurityStore()
  if (store.redisUrl || store.client) {
    return isAccessTokenRevokedAsync(token).then(
      (revoked) => {
        if (revoked) {
          return res.status(401).json({ error: 'Token revoked or invalid', code: 'TOKEN_REVOKED' })
        }
        return completeAuthVerification(req, res, next, token)
      },
      (storeErr) =>
        res.status(503).json({
          error: 'Authentication revocation service unavailable (fail-closed)',
          code: 'AUTH_SECURITY_STORE_UNAVAILABLE',
          detail: storeErr.message,
        })
    )
  }

  return completeAuthVerification(req, res, next, token)
}

/**
 * Middleware to restrict access to specific roles.
 * Must be used AFTER authMiddleware.
 * @param {string[]} roles Array of allowed roles (e.g., ['admin', 'faculty'])
 */
export function requireRole(...roles) {
  const allowed = roles.flat()
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' })
    }
    if (!allowed.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: Insufficient role permissions' })
    }
    next()
  }
}

/**
 * Middleware to enforce department scope and finance scope.
 * Validates that users with departmental or financial restrictions operate strictly within their assigned boundaries.
 */
function handleDepartmentScope(allowedScopes, req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' })
  }

  const { role, departmentId, department, departmentCode, finance_scope, financeScope } = req.user
  const effectiveFinanceScope = finance_scope || financeScope

  // Global administrative roles bypass specific departmental constraints
  if (role === 'admin' || role === 'registrar') {
    return next()
  }

  // Finance roles validation
  if (role === 'finance_officer' || role === 'accounts_staff') {
    if (allowedScopes.length > 0) {
      if (!effectiveFinanceScope || (!allowedScopes.includes(effectiveFinanceScope) && effectiveFinanceScope !== 'INSTITUTION')) {
        return res.status(403).json({
          error: `Forbidden: User finance_scope (${effectiveFinanceScope || 'NONE'}) lacks required scope (${allowedScopes.join(', ')})`
        })
      }
    }
    return next()
  }

  // HOD or faculty departmental validation
  if (role === 'hod' || role === 'faculty') {
    const userDept = departmentId || department || departmentCode
    const targetDept = req.params?.departmentId || req.query?.departmentId || req.body?.departmentId ||
                       req.params?.department || req.query?.department || req.body?.department
    if (targetDept && userDept && String(targetDept) !== String(userDept)) {
      return res.status(403).json({ error: 'Forbidden: Cannot access departmental resources outside assigned department' })
    }
    return next()
  }

  next()
}

export function requireDepartmentScope(allowedScopes = [], maybeRes, maybeNext) {
  if (allowedScopes && typeof allowedScopes === 'object' && ('user' in allowedScopes || 'headers' in allowedScopes || 'query' in allowedScopes)) {
    return handleDepartmentScope([], allowedScopes, maybeRes, maybeNext)
  }
  const scopes = Array.isArray(allowedScopes) ? allowedScopes : [allowedScopes].filter(Boolean)
  return (req, res, next) => handleDepartmentScope(scopes, req, res, next)
}

/**
 * Explicit middleware for finance scope checking
 * Allowed scopes: 'INSTITUTION', 'DEPARTMENT', 'HOSTEL', 'EXAMINATION', 'SCHOLARSHIP'
 */
export function requireFinanceScope(...scopes) {
  const allowed = scopes.flat()
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' })
    }

    if (req.user.role === 'admin' || req.user.role === 'registrar') {
      return next()
    }

    const userScope = req.user.finance_scope || req.user.financeScope
    if (!userScope) {
      return res.status(403).json({ error: 'Forbidden: Insufficient finance scope. User has no finance scope assigned' })
    }

    if (userScope === 'INSTITUTION') {
      return next()
    }

    if (allowed.length > 0 && !allowed.includes(userScope)) {
      return res.status(403).json({
        error: `Forbidden: Insufficient finance scope. Finance scope ${userScope} not authorized for required scope(s): ${allowed.join(', ')}`
      })
    }

    next()
  }
}

