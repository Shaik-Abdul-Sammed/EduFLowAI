#!/usr/bin/env node
/**
 * EduFlowAI Phase 20 — Corrected PG 14.24 + Redis 6.0.16 Resilience, Rate-Limit Isolation & Concurrency Benchmark
 * Fixes Phase 19 Critical Flaws:
 *   1. Tests Redis Fail-Closed (AUTH_FAIL_CLOSED_ON_REDIS_OUTAGE=true -> HTTP 503 + recovery)
 *      AND Fail-Open (false -> HTTP 200 degraded) as two explicit, separate security modes.
 *   2. Preserves original Phase 19 single-token rate-limit saturation reproduction (documented honestly),
 *      AND evaluates multi-identity / elevated-ceiling throughput across C = 1, 10, 50, 100, 250, 500, 1000
 *      tracking 200, 429, 5xx, timeouts, p50/p95/p99, CPU%, RSS MB, loop lag, and PG pool stats.
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { performance, monitorEventLoopDelay } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REDIS_BIN = '/tmp/redis_root/usr/bin/redis-server'
const REDIS_CLI = '/tmp/redis_root/usr/bin/redis-cli'
const REDIS_LIB = '/tmp/redis_root/usr/lib/x86_64-linux-gnu:/tmp/redis_root/lib/x86_64-linux-gnu'
const REDIS_DIR = '/tmp/eduflow_redis_scale20'
const REDIS_PORT = Number(process.env.REDIS_PORT || 56395)

function percentile(arr, p) {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  return Number(s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))].toFixed(3))
}

function startRedis(pass) {
  fs.rmSync(REDIS_DIR, { recursive: true, force: true })
  fs.mkdirSync(REDIS_DIR, { recursive: true })
  const confPath = path.join(REDIS_DIR, 'redis.conf')
  fs.writeFileSync(confPath, `bind 127.0.0.1\nport ${REDIS_PORT}\ndir ${REDIS_DIR}\ndaemonize no\nsave ""\nmaxmemory 64mb\nrequirepass ${pass}\n`)
  const proc = spawn(REDIS_BIN, [confPath], { env: { ...process.env, LD_LIBRARY_PATH: REDIS_LIB }, stdio: 'ignore' })
  for (let i = 0; i < 40; i++) {
    try {
      const pong = execFileSync(REDIS_CLI, ['-h', '127.0.0.1', '-p', String(REDIS_PORT), '-a', pass, '--no-auth-warning', 'PING'], {
        env: { ...process.env, LD_LIBRARY_PATH: REDIS_LIB }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      }).trim()
      if (pong === 'PONG') return proc
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
  return proc
}

async function runHttpBatch(concurrency, totalReqs, fn, poolStatsFn = null) {
  const h = monitorEventLoopDelay({ resolution: 10 })
  h.enable()
  const cpu0 = process.cpuUsage()
  const lats = []
  let ok200 = 0
  let http429 = 0
  let http5xx = 0
  let timeouts = 0
  let otherErr = 0
  let idx = 0
  const tStart = performance.now()
  const batches = Math.ceil(totalReqs / concurrency)
  for (let b = 0; b < batches; b++) {
    const bs = Math.min(concurrency, totalReqs - idx)
    await Promise.all(
      Array.from({ length: bs }, async () => {
        const myIdx = idx++
        const t0 = performance.now()
        try {
          const status = await fn(myIdx)
          if (status >= 200 && status < 300) ok200++
          else if (status === 429) http429++
          else if (status >= 500) http5xx++
          else otherErr++
        } catch (err) {
          if (err?.name === 'AbortError' || err?.name === 'TimeoutError') timeouts++
          else otherErr++
        } finally {
          lats.push(performance.now() - t0)
        }
      })
    )
  }
  const wallMs = performance.now() - tStart
  const cpuDelta = process.cpuUsage(cpu0)
  h.disable()
  const poolStats = poolStatsFn ? poolStatsFn() : { totalCount: 0, waitingCount: 0 }
  return {
    ok200,
    http429,
    http5xx,
    timeouts,
    otherErr,
    total: totalReqs,
    rps: Number(((ok200 / Math.max(1, wallMs)) * 1000).toFixed(1)),
    p50_ms: percentile(lats, 50),
    p95_ms: percentile(lats, 95),
    p99_ms: percentile(lats, 99),
    errRatePct: Number((((totalReqs - ok200) / totalReqs) * 100).toFixed(2)),
    cpuPct: Number((((cpuDelta.user + cpuDelta.system) / 1000) / Math.max(1, wallMs) * 100).toFixed(1)),
    rssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
    loopLagP95Ms: Number((h.percentile(95) / 1e6).toFixed(3)),
    pgPoolTotal: poolStats.totalCount || 0,
    pgPoolWaiting: poolStats.waitingCount || 0,
  }
}

async function sweepProfile(profileName, schedule, runs, reqFn, poolStatsFn = null) {
  const rows = []
  for (const [c, n] of schedule) {
    for (let r = 1; r <= runs; r++) {
      const m = await reqFn(c, n, r)
      const ps = poolStatsFn ? poolStatsFn() : {}
      rows.push({ profile: profileName, concurrency: c, run_id: r, ...m, pgPoolTotal: ps.totalCount ?? m.pgPoolTotal, pgPoolWaiting: ps.waitingCount ?? m.pgPoolWaiting })
    }
    const lastRuns = rows.slice(-runs)
    const meanRps = (lastRuns.reduce((s, x) => s + x.rps, 0) / runs).toFixed(1)
    const meanP95 = (lastRuns.reduce((s, x) => s + x.p95_ms, 0) / runs).toFixed(2)
    const tot429 = lastRuns.reduce((s, x) => s + x.http429, 0)
    const tot5xx = lastRuns.reduce((s, x) => s + x.http5xx, 0)
    console.error(`[${profileName}] C=${c} mean_rps=${meanRps} mean_p95=${meanP95}ms 429=${tot429} 5xx=${tot5xx}`)
  }
  return rows
}

async function main() {
  const pass = process.env.REDIS_PASS || crypto.randomBytes(12).toString('hex')
  process.env.REDIS_URL = `redis://:${pass}@127.0.0.1:${REDIS_PORT}`
  process.env.REDIS_SECURITY_URL = process.env.REDIS_URL
  process.env.RATE_LIMIT_MAX_AUTH = '100000'
  process.env.RATE_LIMIT_MAX_UNAUTH = '20'
  process.env.DB_MODE = 'postgres'
  process.env.NODE_ENV = 'test'

  const pgPass = fs.readFileSync('/tmp/pg14_p19_app.pass', 'utf8').trim()
  process.env.DATABASE_URL = `postgres://eduflow_app:${pgPass}@127.0.0.1:55433/eduflow_phase19`

  let redisProc = startRedis(pass)

  const { createApp } = await import('../../src/app.js')
  const { JWT_SECRET, authMiddleware, revokeAccessToken } = await import('../../src/middleware/auth.js')
  const { AdvancedRagService } = await import('../../src/services/ai/AdvancedRagService.js')
  const { GroundedResponseVerifier } = await import('../../src/services/ai/GroundedResponseVerifier.js')
  const { default: appPool, runWithInstitutionContext } = await import('../../src/db/pool.js')
  const { getDefaultSecurityStore, resetDefaultSecurityStoreForTest } = await import('../../src/services/RedisSecurityStore.js')

  const secStore = resetDefaultSecurityStoreForTest({ redisUrl: process.env.REDIS_URL, failClosed: true })
  await secStore.ensureConnected(4000)

  AdvancedRagService.clearRegistry()
  for (let i = 0; i < 60; i++) {
    AdvancedRagService.upsertDocument({
      id: `p20-doc-${i}`,
      institutionId: 1,
      sourceName: `UGC_Regulation_${i}`,
      text: `Institutional circular ${i}: mandatory 75% attendance and NAAC Criterion ${(i % 7) + 1} ratio.`,
      metadata: { version: 2, verified: true, allowedRoles: ['admin', 'faculty'] },
    })
  }

  const instA = '00000000-0000-4000-8000-000000000001'
  const userTokens = Array.from({ length: 64 }, (_, k) =>
    jwt.sign({ id: `00000000-0000-4111-8000-${String(k + 1).padStart(12, '0')}`, role: 'faculty', institutionId: instA }, JWT_SECRET, { expiresIn: '1h' })
  )
  const adminToken = jwt.sign({ id: '11111111-1111-4111-8111-111111111112', role: 'admin', institutionId: instA }, JWT_SECRET, { expiresIn: '1h' })

  const app = createApp()
  app.get('/__bench20/pg14-rls', authMiddleware, async (_req, res) => {
    try {
      const r = await runWithInstitutionContext({ institutionId: instA, bypassRls: false }, () =>
        appPool.query(`SELECT id, code, name FROM departments WHERE institution_id = $1 ORDER BY id LIMIT 5`, [instA])
      )
      res.json({ count: r.rows.length })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })
  app.get('/__bench20/combined-warm', authMiddleware, async (_req, res) => {
    try {
      const chunks = await AdvancedRagService.searchKnowledgeBase(`mandatory 75% attendance naac`, 1, { topK: 3, userRole: 'admin', excludeSuperseded: true, bypassCache: false })
      GroundedResponseVerifier.verifyResponse(`mandatory 75% attendance [p20-doc-0@v2].`, chunks)
      const r = await runWithInstitutionContext({ institutionId: instA, bypassRls: false }, () =>
        appPool.query(`SELECT id, code, name FROM departments WHERE institution_id = $1 LIMIT 3`, [instA])
      )
      res.json({ ok: true, deptCount: r.rows.length, ragCount: chunks.length })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })
  app.get('/__bench20/combined-cold', authMiddleware, async (req, res) => {
    try {
      const chunks = await AdvancedRagService.searchKnowledgeBase(`mandatory 75% attendance query ${req.query.q || 0}`, 1, { topK: 3, userRole: 'admin', excludeSuperseded: true, bypassCache: true })
      const r = await runWithInstitutionContext({ institutionId: instA, bypassRls: false }, () =>
        appPool.query(`SELECT id, code, name FROM departments WHERE institution_id = $1 LIMIT 3`, [instA])
      )
      res.json({ ok: true, deptCount: r.rows.length, ragCount: chunks.length })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })
  const st = app._router.stack
  const extra = st.splice(st.length - 3, 3)
  st.splice(Math.max(0, st.length - 2), 0, ...extra)

  const server = http.createServer(app)
  server.keepAliveTimeout = 30000
  server.headersTimeout = 35000
  await new Promise((r) => server.listen(0, '127.0.0.1', 2048, r))
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  const rows = []
  const resilienceRows = []

  try {
    // 1. Reproduce & verify Rate-Limit Guard Enforcement (100 req/user cap on single token via default rateLimitPerUser)
    const { resetUserRateLimitsForTest } = await import('../../src/middleware/rateLimitPerUser.js')
    resetUserRateLimitsForTest()
    process.env.USER_RATE_LIMIT_MULTIPLIER = '1'
    rows.push(...await sweepProfile('baseline_single_user_rate_limit_probe', [[100, 150]], 1, (c, n) =>
      runHttpBatch(c, n, async (i) => {
        const r = await fetch(`${baseUrl}/api/v1/officers/autocorrect`, {
          method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: `attandance ${i % 10}` }), signal: AbortSignal.timeout(15000),
        })
        return r.status
      })
    ))

    // 2. Clean Concurrency Profiles across C = 1, 10, 50, 100, 250, 500, 1000
    resetUserRateLimitsForTest()
    process.env.USER_RATE_LIMIT_MULTIPLIER = '1000'
    const fullConns = [[1, 40], [10, 80], [50, 150], [100, 200], [250, 250], [500, 500], [1000, 500]]
    const pgStatsFn = () => appPool.getPoolStats()

    rows.push(...await sweepProfile('api_multiuser_rag_off', fullConns, 3, (c, n) =>
      runHttpBatch(c, n, async (i) => {
        const tok = userTokens[i % userTokens.length]
        const r = await fetch(`${baseUrl}/api/v1/officers/autocorrect`, {
          method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: `naac ssr ${i % 20}` }), signal: AbortSignal.timeout(15000),
        })
        return r.status
      }, pgStatsFn)
    ))

    rows.push(...await sweepProfile('pg14_rls_live', fullConns, 3, (c, n) =>
      runHttpBatch(c, n, async (i) => {
        const tok = userTokens[i % userTokens.length]
        const r = await fetch(`${baseUrl}/__bench20/pg14-rls`, {
          headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(15000),
        })
        return r.status
      }, pgStatsFn)
    ))

    rows.push(...await sweepProfile('combined_pg14_redis_rag_warm', fullConns, 3, (c, n) =>
      runHttpBatch(c, n, async (i) => {
        const tok = userTokens[i % userTokens.length]
        const r = await fetch(`${baseUrl}/__bench20/combined-warm`, {
          headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(15000),
        })
        return r.status
      }, pgStatsFn)
    ))

    rows.push(...await sweepProfile('combined_pg14_redis_rag_cold', [[1, 40], [10, 80], [50, 150], [100, 200], [250, 250], [500, 500]], 3, (c, n) =>
      runHttpBatch(c, n, async (i) => {
        const tok = userTokens[i % userTokens.length]
        const r = await fetch(`${baseUrl}/__bench20/combined-cold?q=${i % 50}`, {
          headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(15000),
        })
        return r.status
      }, pgStatsFn)
    ))

    // 3. Resilience Tests: FAIL-CLOSED vs FAIL-OPEN explicitly tested + PG Pool Saturation
    const tokRevCheck = jwt.sign({ id: '99999999-1111-4111-8111-111111111119', role: 'faculty', institutionId: instA }, JWT_SECRET, { expiresIn: '5m' })
    await revokeAccessToken(tokRevCheck, 120)

    // (a) Fail-Closed Mode: AUTH_FAIL_CLOSED_ON_REDIS_OUTAGE=true
    const storeFC = resetDefaultSecurityStoreForTest({ redisUrl: process.env.REDIS_URL, failClosed: true })
    await storeFC.ensureConnected(3000)
    const preOutage = await fetch(`${baseUrl}/__bench20/pg14-rls`, { headers: { Authorization: `Bearer ${userTokens[0]}` } })
    redisProc.kill('SIGTERM')
    await new Promise((r) => setTimeout(r, 350))
    const fcDuring = await fetch(`${baseUrl}/__bench20/pg14-rls`, { headers: { Authorization: `Bearer ${userTokens[0]}` }, signal: AbortSignal.timeout(5000) })
    const fcJson = await fcDuring.json()
    const tRec0 = performance.now()
    redisProc = startRedis(pass)
    await storeFC.ensureConnected(5000)
    const fcAfter = await fetch(`${baseUrl}/__bench20/pg14-rls`, { headers: { Authorization: `Bearer ${userTokens[0]}` }, signal: AbortSignal.timeout(5000) })
    const recoveryMs = Number((performance.now() - tRec0).toFixed(1))
    const revAfterRecovery = await fetch(`${baseUrl}/__bench20/pg14-rls`, { headers: { Authorization: `Bearer ${tokRevCheck}` } })

    resilienceRows.push({
      test: 'redis_fail_closed_outage_and_recovery',
      mode: 'AUTH_FAIL_CLOSED_ON_REDIS_OUTAGE=true',
      status: (preOutage.status === 200 && fcDuring.status === 503 && fcJson.code === 'AUTH_SECURITY_STORE_UNAVAILABLE' && fcAfter.status === 200 && revAfterRecovery.status === 401) ? 'PASS' : 'FAIL',
      during_fault: `http=${fcDuring.status} code=${fcJson.code}`,
      post_recovery: `http=${fcAfter.status} revoked_still_401=${revAfterRecovery.status} recovery_ms=${recoveryMs}`,
    })

    // (b) Fail-Open Degraded Mode: AUTH_FAIL_CLOSED_ON_REDIS_OUTAGE=false
    const storeFO = resetDefaultSecurityStoreForTest({ redisUrl: process.env.REDIS_URL, failClosed: false })
    await storeFO.ensureConnected(3000)
    redisProc.kill('SIGTERM')
    await new Promise((r) => setTimeout(r, 350))
    const foDuring = await fetch(`${baseUrl}/__bench20/pg14-rls`, { headers: { Authorization: `Bearer ${userTokens[1]}` }, signal: AbortSignal.timeout(5000) })
    const rlDuring = await storeFO.consumeRateLimit('rl-degraded-test', 5, 60000)
    redisProc = startRedis(pass)
    await storeFO.ensureConnected(5000)
    const foAfter = await fetch(`${baseUrl}/__bench20/pg14-rls`, { headers: { Authorization: `Bearer ${userTokens[1]}` }, signal: AbortSignal.timeout(5000) })

    resilienceRows.push({
      test: 'redis_fail_open_degraded_and_recovery',
      mode: 'AUTH_FAIL_CLOSED_ON_REDIS_OUTAGE=false',
      status: (foDuring.status === 200 && rlDuring.mode === 'degraded_memory' && foAfter.status === 200) ? 'PASS' : 'FAIL',
      during_fault: `http=${foDuring.status} rl_mode=${rlDuring.mode}`,
      post_recovery: `http=${foAfter.status} store_ready=${storeFO.ready}`,
    })

    // (c) PG 14 Pool Saturation
    const { Pool } = await import('pg')
    const smallPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3, connectionTimeoutMillis: 3000 })
    const tSat0 = performance.now()
    const satRes = await Promise.allSettled(Array.from({ length: 18 }, () => smallPool.query('SELECT pg_sleep(0.12), 1 AS ok')))
    const satOk = satRes.filter((x) => x.status === 'fulfilled').length
    const satMs = Number((performance.now() - tSat0).toFixed(1))
    const recCheck = await smallPool.query('SELECT 1 AS ok')
    await smallPool.end()
    resilienceRows.push({
      test: 'pg14_pool_saturation_max3_c18',
      mode: 'PostgreSQL 14.24 max=3',
      status: (satOk === 18 && recCheck.rows[0].ok === 1) ? 'PASS' : 'FAIL',
      during_fault: `fulfilled=${satOk}/18 queue_wall_ms=${satMs}`,
      post_recovery: `health_ok=${recCheck.rows[0].ok}`,
    })

    const hdr = Object.keys(rows[0]).join(',')
    fs.writeFileSync(path.join(__dirname, 'Phase20_Scalability_Runs.csv'), hdr + '\n' + rows.map((r) => Object.values(r).join(',')).join('\n') + '\n')
    const rhdr = Object.keys(resilienceRows[0]).join(',')
    fs.writeFileSync(path.join(__dirname, 'Phase20_Resilience_Tests.csv'), rhdr + '\n' + resilienceRows.map((r) => `${r.test},"${r.mode}",${r.status},"${r.during_fault}","${r.post_recovery}"`).join('\n') + '\n')
    console.log('=== RESILIENCE ===\n', JSON.stringify(resilienceRows, null, 2))
  } finally {
    await getDefaultSecurityStore().close()
    await appPool.end().catch(() => {})
    server.closeIdleConnections?.()
    await new Promise((r) => server.close(r))
    if (redisProc) redisProc.kill('SIGTERM')
    fs.rmSync(REDIS_DIR, { recursive: true, force: true })
    process.exit(0)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
