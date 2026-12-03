import crypto from 'node:crypto'
import Redis from 'ioredis'
import { logger } from '../utils/logger.js'

const LUA_FIXED_WINDOW_RATE_LIMIT = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex')
}

export class RedisSecurityStore {
  constructor(options = {}) {
    this.redisUrl = options.redisUrl ?? process.env.REDIS_SECURITY_URL ?? process.env.REDIS_URL ?? ''
    this.keyPrefix = options.keyPrefix ?? 'eduflow:sec:'
    this.failClosed = options.failClosed ?? (String(process.env.AUTH_FAIL_CLOSED_ON_REDIS_OUTAGE || '').toLowerCase() === 'true')
    this.localFallbackRevoked = new Map() // tokenHash -> expiresAtMs (bounded)
    this.localFallbackMax = 10000
    this.client = null
    this.ready = false
    this.degradedReason = null

    if (this.redisUrl) {
      this._connect(this.redisUrl)
    }
  }

  _connect(url) {
    this.client = new Redis(url, {
      lazyConnect: false,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: 1500,
      retryStrategy: (times) => Math.min(times * 250, 2000),
    })

    this.client.on('ready', () => {
      this.ready = true
      this.degradedReason = null
    })

    this.client.on('error', (err) => {
      this.ready = false
      this.degradedReason = err?.message || 'redis_error'
    })

    this.client.on('end', () => {
      this.ready = false
      this.degradedReason = 'redis_connection_closed'
    })
  }

  async ensureConnected(timeoutMs = 2000) {
    if (!this.client) return false
    if (this.ready || this.client.status === 'ready') {
      this.ready = true
      return true
    }
    return new Promise((resolve) => {
      let done = false
      const finish = (ok) => {
        if (done) return
        done = true
        resolve(ok)
      }
      const timer = setTimeout(() => finish(this.client.status === 'ready'), timeoutMs)
      this.client.once('ready', () => {
        clearTimeout(timer)
        this.ready = true
        finish(true)
      })
      this.client.once('error', () => {
        clearTimeout(timer)
        finish(false)
      })
    })
  }

  _pruneLocalFallback() {
    const now = Date.now()
    for (const [k, exp] of this.localFallbackRevoked.entries()) {
      if (exp <= now) this.localFallbackRevoked.delete(k)
    }
    if (this.localFallbackRevoked.size >= this.localFallbackMax) {
      const oldestKey = this.localFallbackRevoked.keys().next().value
      if (oldestKey) this.localFallbackRevoked.delete(oldestKey)
    }
  }

  async revokeToken(token, ttlSeconds = 3600) {
    if (!token) return { stored: false, mode: 'noop' }
    const digest = hashToken(token)
    const ttl = Math.max(1, Math.min(86400 * 30, Math.floor(Number(ttlSeconds) || 3600)))

    this._pruneLocalFallback()
    this.localFallbackRevoked.set(digest, Date.now() + ttl * 1000)

    if (this.client && this.client.status === 'ready') {
      try {
        await this.client.set(`${this.keyPrefix}revoked:${digest}`, '1', 'EX', ttl)
        return { stored: true, mode: 'redis', ttlSeconds: ttl }
      } catch (err) {
        this.ready = false
        this.degradedReason = err.message
        if (this.failClosed) {
          throw new Error(`Redis security store outage (fail-closed on revoke): ${err.message}`)
        }
        logger.warn('RedisSecurityStore revoke degraded to local memory', { reason: err.message })
        return { stored: true, mode: 'degraded_memory', ttlSeconds: ttl }
      }
    }

    if (this.redisUrl && this.failClosed) {
      throw new Error('Redis security store unreachable (fail-closed on revoke)')
    }
    return { stored: true, mode: this.redisUrl ? 'degraded_memory' : 'memory', ttlSeconds: ttl }
  }

  async isTokenRevoked(token) {
    if (!token) return true
    const digest = hashToken(token)
    const localExp = this.localFallbackRevoked.get(digest)
    if (localExp && localExp > Date.now()) {
      return true
    }

    if (this.client && this.client.status === 'ready') {
      try {
        const val = await this.client.get(`${this.keyPrefix}revoked:${digest}`)
        return val !== null
      } catch (err) {
        this.ready = false
        this.degradedReason = err.message
        if (this.failClosed) {
          throw new Error(`Redis security store outage (fail-closed on verify): ${err.message}`)
        }
        logger.warn('RedisSecurityStore check degraded to local memory', { reason: err.message })
        return false
      }
    }

    if (this.redisUrl && this.failClosed) {
      throw new Error('Redis security store unreachable (fail-closed on verify)')
    }
    return false
  }

  async consumeRateLimit(key, limit, windowMs) {
    const res = await this.incrementRateLimitKey(key, windowMs)
    const remaining = Math.max(0, limit - res.totalHits)
    return {
      allowed: res.totalHits <= limit,
      totalHits: res.totalHits,
      remaining,
      resetAtMs: res.resetTime.getTime(),
      mode: res.mode,
    }
  }

  async incrementRateLimitKey(key, windowMs) {
    const redisKey = `${this.keyPrefix}rl:${key}`
    if (this.client && this.client.status === 'ready') {
      try {
        const [count, ttlMs] = await this.client.eval(LUA_FIXED_WINDOW_RATE_LIMIT, 1, redisKey, String(windowMs))
        const totalHits = Number(count)
        return {
          totalHits,
          resetTime: new Date(Date.now() + Math.max(1, Number(ttlMs) || windowMs)),
          mode: 'redis',
        }
      } catch (err) {
        this.ready = false
        this.degradedReason = err.message
        if (this.failClosed) {
          return { totalHits: 1000000000, resetTime: new Date(Date.now() + windowMs), mode: 'fail_closed' }
        }
      }
    } else if (this.redisUrl && this.failClosed) {
      return { totalHits: 1000000000, resetTime: new Date(Date.now() + windowMs), mode: 'fail_closed' }
    }
    // Single-process degraded local fallback
    const now = Date.now()
    if (!this._localRl) this._localRl = new Map()
    const entry = this._localRl.get(key)
    if (!entry || entry.resetAt <= now) {
      const nextEntry = { count: 1, resetAt: now + windowMs }
      this._localRl.set(key, nextEntry)
      return { totalHits: 1, resetTime: new Date(nextEntry.resetAt), mode: 'degraded_memory' }
    }
    entry.count += 1
    return { totalHits: entry.count, resetTime: new Date(entry.resetAt), mode: 'degraded_memory' }
  }

  async decrementRateLimitKey(key) {
    const redisKey = `${this.keyPrefix}rl:${key}`
    if (this.client && this.client.status === 'ready') {
      try {
        await this.client.decr(redisKey)
      } catch {
        // ignore
      }
    }
  }

  async resetRateLimitKey(key) {
    const redisKey = `${this.keyPrefix}rl:${key}`
    if (this._localRl) this._localRl.delete(key)
    if (this.client && this.client.status === 'ready') {
      try {
        await this.client.del(redisKey)
      } catch {
        // ignore
      }
    }
  }

  async appendAuditEvent(event) {
    const streamKey = `${this.keyPrefix}audit_stream`
    const payload = JSON.stringify({ ...event, ts: new Date().toISOString() })
    if (this.client && this.client.status === 'ready') {
      try {
        await this.client.xadd(streamKey, 'MAXLEN', '~', '2000', '*', 'event', payload)
        return { mode: 'redis_stream' }
      } catch (err) {
        this.ready = false
        this.degradedReason = err.message
      }
    }
    return { mode: 'memory_only' }
  }

  clearLocal() {
    this.localFallbackRevoked.clear()
  }

  async close() {
    if (this.client) {
      try {
        await this.client.quit()
      } catch {
        this.client.disconnect()
      }
      this.client = null
      this.ready = false
    }
  }
}

let defaultSecurityStore = null

export function getDefaultSecurityStore() {
  if (!defaultSecurityStore) {
    defaultSecurityStore = new RedisSecurityStore()
  }
  return defaultSecurityStore
}

export function resetDefaultSecurityStoreForTest(options) {
  if (defaultSecurityStore) {
    defaultSecurityStore.close().catch(() => {})
  }
  defaultSecurityStore = new RedisSecurityStore(options)
  return defaultSecurityStore
}
