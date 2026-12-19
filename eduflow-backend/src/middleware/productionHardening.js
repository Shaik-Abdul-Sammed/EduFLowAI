import { rateLimit } from 'express-rate-limit'
import pinoHttp from 'pino-http'
import { pinoInstance } from '../utils/logger.js'
import { getDefaultSecurityStore } from '../services/RedisSecurityStore.js'

export {
  validateRequest,
  loginSchema,
  registerUserSchema,
  registerInstitutionSchema,
  officerPromptSchema,
  aiChatSchema,
} from './validateRequest.js'

/**
 * E.1: Distributed-Capable Production Rate Limiter
 * - Authenticated routes: 100 requests per 15 mins (RATE_LIMIT_MAX_AUTH)
 * - Unauthenticated routes: 20 requests per 15 mins (RATE_LIMIT_MAX_UNAUTH)
 * - Uses RedisSecurityStore Lua atomic counter when REDIS_SECURITY_URL/REDIS_URL is configured;
 *   falls back to express-rate-limit MemoryStore when Redis is unconfigured.
 */
class DistributedRedisRateLimitStore {
  constructor() {
    this.windowMs = 900000
    this.localKeys = false
  }
  init(options) {
    this.windowMs = options.windowMs
  }
  async increment(key) {
    const res = await getDefaultSecurityStore().incrementRateLimitKey(key, this.windowMs)
    return { totalHits: res.totalHits, resetTime: res.resetTime }
  }
  async decrement(key) {
    await getDefaultSecurityStore().decrementRateLimitKey(key)
  }
  async resetKey(key) {
    await getDefaultSecurityStore().resetRateLimitKey(key)
  }
}

export function createProductionRateLimiter(overrides = {}) {
  const maxAuth = parseInt(overrides.maxAuth ?? process.env.RATE_LIMIT_MAX_AUTH ?? '100', 10)
  const maxUnauth = parseInt(overrides.maxUnauth ?? process.env.RATE_LIMIT_MAX_UNAUTH ?? '20', 10)
  const rlWindowMs = parseInt(overrides.windowMs ?? process.env.RATE_LIMIT_WINDOW_MS ?? '900000', 10)
  const useRedisStore = Boolean(process.env.REDIS_SECURITY_URL || process.env.REDIS_URL)

  return rateLimit({
    windowMs: rlWindowMs,
    ...(useRedisStore ? { store: new DistributedRedisRateLimitStore() } : {}),
    keyGenerator: (req) => {
      const authHeader = req.headers.authorization || ''
      const hasAuth = authHeader.startsWith('Bearer ') && authHeader.length > 10
      return `${req.ip || 'unknown'}:${hasAuth ? 'auth' : 'anon'}`
    },
    limit: (req) => {
      const authHeader = req.headers.authorization || ''
      const hasAuth = authHeader.startsWith('Bearer ') && authHeader.length > 10
      return hasAuth ? maxAuth : maxUnauth
    },
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req) => {
      if (req.method === 'OPTIONS') return true
      const p = (req.originalUrl || req.path || '').split('?')[0]
      return (
        p === '/api/health' ||
        p === '/api/health/db' ||
        p.startsWith('/api/health') ||
        p.startsWith('/health') ||
        p === '/api/v1/default-institution' ||
        p === '/api/v1/auth/default-institution' ||
        p === '/api/v1/version.json' ||
        /^\/api\/v1\/sso\/[^/]+\/providers$/.test(p)
      )
    },
    handler: (req, res, _next, options) => {
      pinoInstance.warn({ ip: req.ip, path: req.path }, 'Rate limit exceeded for client')
      const retryAfter = Math.ceil(options.windowMs / 1000)
      res.setHeader('Retry-After', String(retryAfter))
      res.status(429).json({
        error: 'Too many requests. Please try again later.',
        retryAfter,
      })
    },
  })
}

export const productionRateLimiter = createProductionRateLimiter()

/**
 * E.3: Pino HTTP Logging Middleware
 * - Logs: method, url, statusCode, responseTime, userAgent, ip, userId
 * - Does NOT log request bodies
 */
export const httpLogger = pinoHttp({
  logger: pinoInstance,
  serializers: {
    req(req) {
      return {
        method: req.method,
        url: req.url,
        ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip,
        userAgent: req.headers['user-agent'],
        userId: req.raw?.user?.id || req.user?.id || undefined,
      }
    },
    res(res) {
      return {
        statusCode: res.statusCode,
      }
    },
  },
  customProps: (req) => ({
    userId: req.user?.id || req.raw?.user?.id || undefined,
  }),
  autoLogging: {
    ignore: (req) => {
      const p = req.url || ''
      return p === '/api/health' || p === '/api/health/db'
    },
  },
})

export default {
  productionRateLimiter,
  httpLogger,
}
