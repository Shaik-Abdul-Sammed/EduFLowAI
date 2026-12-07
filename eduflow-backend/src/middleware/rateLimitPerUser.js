/**
 * Per-user role-aware sliding-window rate limiter across /api/v1/* routes:
 * - admin: 100 req / 15m
 * - hod: 50 req / 15m
 * - staff / faculty: 30 req / 15m
 * - student / parent / other: 25 req / 15m
 */
import jwt from 'jsonwebtoken'

const userRequestMap = new Map()

const ROLE_LIMITS = {
  admin: 100,
  hod: 50,
  staff: 30,
  faculty: 30,
  student: 25,
  parent: 25,
  default: 20,
}

export function resetUserRateLimitsForTest() {
  userRequestMap.clear()
}

function resolveAuthenticatedUser(req) {
  if (req.user && req.user.id) return req.user
  const authHeader = req.headers?.authorization || ''
  if (!authHeader.startsWith('Bearer ')) return null
  const token = authHeader.slice(7).trim()
  if (!token) return null
  try {
    const secret = process.env.JWT_SECRET || 'eduflow-secure-secret-key-123'
    const decoded = jwt.verify(token, secret)
    return decoded && decoded.id ? decoded : null
  } catch {
    return null
  }
}

export function rateLimitPerUser(req, res, next) {
  const user = resolveAuthenticatedUser(req)
  if (!user) {
    return next()
  }

  const userId = String(user.id)
  const role = user.role || 'default'
  const baseLimit = ROLE_LIMITS[role] || ROLE_LIMITS.default
  const mult = Math.max(1, Number(process.env.USER_RATE_LIMIT_MULTIPLIER) || 1)
  const maxRequests = baseLimit * mult
  const windowMs = Number(process.env.RATE_LIMIT_WINDOW_MS) || (15 * 60 * 1000)
  const now = Date.now()

  let userBucket = userRequestMap.get(userId)
  if (!userBucket) {
    userBucket = { timestamps: [] }
    userRequestMap.set(userId, userBucket)
  }

  userBucket.timestamps = userBucket.timestamps.filter(ts => now - ts < windowMs)

  if (userBucket.timestamps.length >= maxRequests) {
    const retryAfter = Math.max(1, Math.ceil(windowMs / 1000))
    if (typeof res?.setHeader === 'function') {
      res.setHeader('Retry-After', String(retryAfter))
    }
    return res.status(429).json({
      error: `Per-user rate limit exceeded (${maxRequests} requests per 15 minutes for role ${role}). Please try again later.`,
      code: 'USER_RATE_LIMIT_EXCEEDED',
      limit: maxRequests,
      retryAfter,
      role,
    })
  }

  userBucket.timestamps.push(now)
  next()
}
