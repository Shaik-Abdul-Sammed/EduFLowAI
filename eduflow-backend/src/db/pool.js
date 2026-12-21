import { AsyncLocalStorage } from 'async_hooks'
import dotenv from 'dotenv'
import pg from 'pg'
import jwt from 'jsonwebtoken'
import { createMemoryPool } from './memoryPool.js'
import { logger } from '../utils/logger.js'

dotenv.config()

const { Pool } = pg

export const institutionContext = new AsyncLocalStorage()

export function attachInstitutionContext(req, res, next) {
  let effectiveUser = req.user || null
  if (!effectiveUser && req.headers?.authorization?.startsWith('Bearer ')) {
    const token = req.headers.authorization.split(' ')[1]
    const secret = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? null : 'eduflow-secure-secret-key-123')
    if (token && secret) {
      try {
        effectiveUser = jwt.verify(token, secret)
      } catch {
        // Defer full auth rejection to route-level authMiddleware
      }
    }
  }

  // PHASE 1: Fix RLS Security Bypass
  // An attacker sending x-bypass-rls header without a valid superadmin JWT where institutionId === 'ALL' must be rejected with 403 Forbidden
  if (req.headers && req.headers['x-bypass-rls']) {
    const isSuperadminAll = effectiveUser?.role === 'superadmin' &&
      (String(effectiveUser?.institutionId || effectiveUser?.institution_id).toUpperCase() === 'ALL')
    if (!isSuperadminAll) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Unauthorized RLS bypass attempt. Superadmin credentials required.'
      })
    }
  }

  // RLS bypass must ONLY be allowed if the JWT token explicitly contains role === 'superadmin' AND institutionId === 'ALL'
  const isSuperadminAll = effectiveUser?.role === 'superadmin' &&
    (String(effectiveUser?.institutionId || effectiveUser?.institution_id).toUpperCase() === 'ALL')
  const bypassRls = Boolean(isSuperadminAll)

  const verifiedInst = effectiveUser?.institutionId || effectiveUser?.institution_id
  let institutionId
  if (bypassRls) {
    institutionId = 'ALL'
  } else if (verifiedInst !== undefined && verifiedInst !== null && String(verifiedInst).trim() !== '') {
    institutionId = String(verifiedInst).trim()
  } else if (!effectiveUser) {
    const rawInstId = req.headers?.['x-institution-id'] || req.query?.institutionId || '1'
    institutionId = String(rawInstId).trim() || '1'
  } else {
    institutionId = '1'
  }

  institutionContext.run({ institutionId, bypassRls }, () => {
    next()
  })
}

export function runWithInstitutionContext(context, fn) {
  return institutionContext.run(context, fn)
}

const databaseUrl = String(process.env.DATABASE_URL || '').trim()
const dbMode = String(process.env.DB_MODE || '').trim().toLowerCase()
const isTest = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'test' ||
  process.argv.some(a => String(a).includes('test') || String(a).includes('tests/')) ||
  process.execArgv.some(a => String(a).includes('test'))
const isProduction = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production'
if (process.env.NODE_ENV === 'test' && /render\.com|amazonaws|azure/.test(process.env.DB_HOST || '')) {
  throw new Error('FATAL: tests attempted to connect to a remote database')
}

const forcePostgres = dbMode === 'postgres'
const allowMemoryFallback = isTest || dbMode === 'memory' || process.env.ALLOW_MEMORY_FALLBACK !== 'false'

if (isProduction && !databaseUrl && !allowMemoryFallback) {
  logger.error('FATAL: DATABASE_URL environment variable is required in production (NODE_ENV=production)')
  process.exit(1)
} else if (forcePostgres && !databaseUrl) {
  logger.error('FATAL: DATABASE_URL environment variable is required when DB_MODE=postgres')
}

const useMemoryOnly = (!databaseUrl || dbMode === 'memory' || isTest) && !forcePostgres

if (useMemoryOnly && !isTest && process.env.NODE_ENV !== 'test') {
  console.warn('⚠️ RUNNING IN MEMORY MODE — DATA WILL NOT PERSIST')
}

const memoryPool = createMemoryPool()
let hasLoggedMemoryWarning = useMemoryOnly

let activeFallbackToMemory = false
let fallbackActivatedAt = 0
const MEMORY_FALLBACK_COOLDOWN_MS = Number(process.env.DB_RECOVERY_COOLDOWN_MS) || 30000

function activateMemoryFallback() {
  logMemoryFallbackWarningOnce()
  activeFallbackToMemory = true
  fallbackActivatedAt = Date.now()
}

function shouldAttemptDbRecovery() {
  return (
    activeFallbackToMemory &&
    !useMemoryOnly &&
    Boolean(realPool) &&
    Date.now() - fallbackActivatedAt >= MEMORY_FALLBACK_COOLDOWN_MS
  )
}

let normalizedDatabaseUrl = databaseUrl
if (!process.env.RENDER && /@dpg-[a-z0-9]+-[a-z0-9]+(?=[:/])/.test(normalizedDatabaseUrl) && !normalizedDatabaseUrl.includes('.render.com')) {
  normalizedDatabaseUrl = normalizedDatabaseUrl.replace(/(@dpg-[a-z0-9]+-[a-z0-9]+)(?=[:/])/, '$1.singapore-postgres.render.com')
}

const isRemote = /render\.com|dpg-/.test(normalizedDatabaseUrl);
const isPgBouncer = Boolean(
  process.env.USE_PGBOUNCER === 'true' ||
  normalizedDatabaseUrl.includes(':6432') ||
  normalizedDatabaseUrl.includes('pgbouncer=true')
);

const realPoolConfig = {
  connectionString: normalizedDatabaseUrl,
  max: Number(process.env.DB_POOL_MAX) || (isPgBouncer ? 100 : 50),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  maxUses: isPgBouncer ? 20000 : 7500,
  statement_timeout: 30000,
};
const isInternalRender = normalizedDatabaseUrl.includes('dpg-') && !normalizedDatabaseUrl.includes('.render.com');
const needsSsl = (
  normalizedDatabaseUrl.includes('.render.com') ||
  normalizedDatabaseUrl.includes('sslmode=require') ||
  (isRemote && !normalizedDatabaseUrl.includes('localhost') && !normalizedDatabaseUrl.includes('127.0.0.1') && !isInternalRender)
) && !normalizedDatabaseUrl.includes('sslmode=disable') && !isInternalRender;

if (needsSsl) {
  realPoolConfig.ssl = { rejectUnauthorized: false };
}
const realPool = useMemoryOnly ? null : new Pool(realPoolConfig);

if (realPool) {
  realPool.on('error', (err) => {
    logger.error('Unexpected error on idle PostgreSQL client pool (reconnecting automatically):', err?.message || err)
  })
}

function logMemoryFallbackWarningOnce() {
  if (!hasLoggedMemoryWarning && !isTest && process.env.NODE_ENV !== 'test') {
    console.warn('⚠️ RUNNING IN MEMORY MODE — DATA WILL NOT PERSIST')
    hasLoggedMemoryWarning = true
  }
}

function isConnectionFailure(error) {
  const message = String(error?.message || '')
  return [
    'ECONNREFUSED',
    'ENOTFOUND',
    'ECONNRESET',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'connect ECONNREFUSED',
    'getaddrinfo ENOTFOUND',
    'getaddrinfo EAI_AGAIN',
    'timeout',
    'Connection terminated',
    'ETIMEDOUT',
    'password authentication failed',
    'no pg_hba.conf entry',
    'server does not support SSL',
    'does not support SSL',
  ].some((token) => message.includes(token) || error?.code === token)
}

export const pool = {
  get isMemoryMode() {
    return useMemoryOnly || hasLoggedMemoryWarning || (pool.getDbStatus && pool.getDbStatus().mode === 'memory')
  },

  getDbStatus() {
    if (forcePostgres) {
      return { mode: 'postgres', persistent: true }
    }
    if (useMemoryOnly || hasLoggedMemoryWarning) {
      return { mode: 'memory', persistent: false }
    }
    return { mode: 'postgres', persistent: true }
  },

  async getHealth() {
    if (shouldAttemptDbRecovery()) {
      try {
        await realPool.query('SELECT 1')
        activeFallbackToMemory = false
        fallbackActivatedAt = 0
      } catch {
        fallbackActivatedAt = Date.now()
      }
    }

    if (activeFallbackToMemory || useMemoryOnly) {
      return { mode: 'memory', persistent: false, warning: 'Fallback to memory active' }
    }

    if (realPool) {
      try {
        await realPool.query('SELECT 1')
        return { mode: 'postgres', persistent: true }
      } catch (err) {
        if (allowMemoryFallback) {
          activateMemoryFallback()
          return { mode: 'memory', persistent: false, warning: 'Fallback to memory active: ' + err.message }
        }
        return { mode: 'postgres', persistent: false, error: err.message }
      }
    }

    if (allowMemoryFallback) {
      logMemoryFallbackWarningOnce()
      return { mode: 'memory', persistent: false }
    }

    return { mode: 'memory', persistent: false }
  },

  async connect() {
    const ctx = institutionContext.getStore()

    if (shouldAttemptDbRecovery()) {
      activeFallbackToMemory = false
    }

    if (useMemoryOnly || activeFallbackToMemory) {
      logMemoryFallbackWarningOnce()
      if (memoryPool.setSessionInstitution) {
        memoryPool.setSessionInstitution(ctx?.institutionId || null, ctx?.bypassRls || false)
      }
      return {
        query: (text, params) => memoryPool.query(text, params),
        release: () => {},
      }
    }

    try {
      const client = await realPool.connect()
      if (ctx?.institutionId) {
        try {
          await client.query("SELECT set_config('app.current_institution_id', $1::TEXT, false)", [String(ctx.institutionId)])
          await client.query("SELECT set_config('app.bypass_rls', $1, false)", [ctx.bypassRls ? 'on' : 'off'])
        } catch {
          // Proceed safely if session settings cannot be applied
        }
        const origRelease = client.release.bind(client)
        let released = false
        client.release = async (err) => {
          if (released) return
          released = true
          try {
            await client.query("RESET app.current_institution_id; RESET app.bypass_rls;")
          } catch {
            // Best-effort session GUC reset on connection return
          }
          return origRelease(err)
        }
      }
      return client
    } catch (error) {
      if (isConnectionFailure(error) && allowMemoryFallback) {
        activateMemoryFallback()
        return {
          query: (text, params) => memoryPool.query(text, params),
          release: () => {},
        }
      }
      if (forcePostgres || isProduction) {
        logger.error('PostgreSQL connection failed:', error?.message || error)
        throw error
      }
      throw error
    }
  },

  async query(text, params = []) {
    const ctx = institutionContext.getStore()

    if (shouldAttemptDbRecovery()) {
      activeFallbackToMemory = false
    }

    if (useMemoryOnly || activeFallbackToMemory) {
      logMemoryFallbackWarningOnce()
      if (memoryPool.setSessionInstitution) {
        memoryPool.setSessionInstitution(ctx?.institutionId || null, ctx?.bypassRls || false)
      }
      return memoryPool.query(text, params)
    }

    try {
      if (ctx?.institutionId) {
        const client = await realPool.connect()
        try {
          await client.query("SELECT set_config('app.current_institution_id', $1::TEXT, false)", [String(ctx.institutionId)])
          await client.query("SELECT set_config('app.bypass_rls', $1, false)", [ctx.bypassRls ? 'on' : 'off'])
          return await client.query(text, params)
        } finally {
          try {
            await client.query("RESET app.current_institution_id; RESET app.bypass_rls;")
          } catch (error) {
            console.error('Reset RLS session config error:', error)
          }
          client.release()
        }
      }
      return await realPool.query(text, params)
    } catch (error) {
      if (isConnectionFailure(error) && allowMemoryFallback) {
        activateMemoryFallback()
        return memoryPool.query(text, params)
      }
      if (forcePostgres || isProduction) {
        logger.error('PostgreSQL query failed:', error?.message || error)
        throw error
      }
      throw error
    }
  },

  setSessionInstitution(institutionId, bypassRls = false) {
    if (memoryPool.setSessionInstitution) {
      memoryPool.setSessionInstitution(institutionId, bypassRls)
    }
  },

  getPoolStats() {
    if (useMemoryOnly || activeFallbackToMemory || !realPool) {
      return { mode: 'memory', totalCount: 0, idleCount: 0, waitingCount: 0, max: 0 }
    }
    return {
      mode: 'postgres',
      totalCount: realPool.totalCount,
      idleCount: realPool.idleCount,
      waitingCount: realPool.waitingCount,
      max: realPoolConfig.max,
    }
  },

  async end() {
    const tasks = [memoryPool.end()]
    if (realPool) {
      tasks.unshift(realPool.end().catch(() => {}))
    }
    return Promise.all(tasks)
  },
}

export default pool
