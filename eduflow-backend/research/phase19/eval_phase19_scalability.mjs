#!/usr/bin/env node
/**
 * EduFlowAI Phase 19 — Priority G: Repeated-Run PG 14.24 + Redis 6.0.16 + RAG Scalability & Failure Audit
 * Modes:
 *   BENCH_MODE=memory_matrix   -> memory_rag_off, memory_rag_warm (3 runs each @ C=100,250,500,1000)
 *   BENCH_MODE=infra_matrix    -> redis_live, pg14_rls_live, combined_cold, combined_warm + resilience/failover tests
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { performance, monitorEventLoopDelay } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import jwt from 'jsonwebtoken'
import { createApp } from '../../src/app.js'
import { JWT_SECRET, authMiddleware } from '../../src/middleware/auth.js'
import { AdvancedRagService } from '../../src/services/ai/AdvancedRagService.js'
import { GroundedResponseVerifier } from '../../src/services/ai/GroundedResponseVerifier.js'
import { getDefaultSecurityStore } from '../../src/services/RedisSecurityStore.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT_DIR = __dirname
const REDIS_BIN = '/tmp/redis_root/usr/bin/redis-server'
const REDIS_CLI = '/tmp/redis_root/usr/bin/redis-cli'
const REDIS_LIB = '/tmp/redis_root/usr/lib/x86_64-linux-gnu:/tmp/redis_root/lib/x86_64-linux-gnu'
const REDIS_DIR = '/tmp/eduflow_redis_scale19'
const REDIS_PORT = Number(process.env.REDIS_PORT || 56389)

function percentile(arr, p) {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  return Number(s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))].toFixed(3))
}

async function runHttpBatch(concurrency, totalReqs, fn) {
  const h = monitorEventLoopDelay({ resolution: 10 })
  h.enable()
  const cpu0 = process.cpuUsage()
  const lats = []
  let errors = 0
  let timeouts = 0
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
          const ok = await fn(myIdx)
          if (!ok) errors++
        } catch (err) {
          errors++
          if (err?.name === 'AbortError' || err?.name === 'TimeoutError') timeouts++
        } finally {
          lats.push(performance.now() - t0)
        }
      })
    )
  }
  const wallMs = performance.now() - tStart
  const cpuDelta = process.cpuUsage(cpu0)
  h.disable()
  const completed = totalReqs - errors
  return {
    completed,
    total: totalReqs,
    rps: Number(((completed / Math.max(1, wallMs)) * 1000).toFixed(1)),
    p50: percentile(lats, 50),
    p95: percentile(lats, 95),
    p99: percentile(lats, 99),
    errRate: Number(((errors / totalReqs) * 100).toFixed(2)),
    timeoutRate: Number(((timeouts / totalReqs) * 100).toFixed(2)),
    cpuPct: Number((((cpuDelta.user + cpuDelta.system) / 1000) / Math.max(1, wallMs) * 100).toFixed(1)),
    rssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
    loopLagP95Ms: Number((h.percentile(95) / 1e6).toFixed(3)),
  }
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

async function sweepProfile(profileName, baseConns, runs, reqFn) {
  const rows = []
  for (const [c, n] of baseConns) {
    const perRun = []
    for (let r = 1; r <= runs; r++) {
      const m = await reqFn(c, n, r)
      perRun.push(m)
      rows.push({ profile: profileName, concurrency: c, run_id: r, ...m })
    }
    const avgRps = (perRun.reduce((s, x) => s + x.rps, 0) / perRun.length).toFixed(1)
    const sdRps = Math.sqrt(perRun.reduce((s, x) => s + (x.rps - Number(avgRps)) ** 2, 0) / perRun.length).toFixed(1)
    const avgP95 = (perRun.reduce((s, x) => s + x.p95, 0) / perRun.length).toFixed(2)
    console.error(`[${profileName}] C=${c} (${runs} runs): mean=${avgRps}+-${sdRps} req/s, p95=${avgP95}ms, err=${perRun[0].errRate}%`)
  }
  return rows
}

async function main() {
  const mode = process.env.BENCH_MODE || 'memory_matrix'
  AdvancedRagService.clearRegistry()
  for (let i = 0; i < 60; i++) {
    AdvancedRagService.upsertDocument({
      id: `p19-doc-${i}`,
      institutionId: 1,
      sourceName: `UGC_Regulation_${i}`,
      text: `Institutional circular ${i}: mandatory 75% attendance and NAAC Criterion ${(i % 7) + 1} compliance ratio.`,
      metadata: { version: 2, verified: true, allowedRoles: ['admin', 'faculty'] },
    })
  }

  const token = jwt.sign({ id: '11111111-1111-4111-8111-111111111112', role: 'admin', institutionId: '00000000-0000-4000-8000-000000000001' }, JWT_SECRET, { expiresIn: '1h' })
  const conns = [[100, 200], [250, 250], [500, 500], [1000, 1000]]

  if (mode === 'memory_matrix') {
    const app = createApp()
    const server = http.createServer(app)
    server.keepAliveTimeout = 30000
    server.headersTimeout = 35000
    await new Promise((r) => server.listen(0, '127.0.0.1', 2048, r))
    const baseUrl = `http://127.0.0.1:${server.address().port}`
    const rows = []
    try {
      rows.push(...await sweepProfile('memory_rag_off', conns, 3, (c, n) =>
        runHttpBatch(c, n, async (i) => {
          const r = await fetch(`${baseUrl}/api/v1/officers/autocorrect`, {
            method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: `attandance report ${i % 20}` }), signal: AbortSignal.timeout(15000),
          })
          return r.ok
        })
      ))
      rows.push(...await sweepProfile('memory_rag_warm', conns, 3, (c, n) =>
        runHttpBatch(c, n, async (i) => {
          const chunks = await AdvancedRagService.searchKnowledgeBase(`attendance compliance circular ${i % 10}`, 1, { topK: 3, userRole: 'admin', excludeSuperseded: true, bypassCache: false })
          GroundedResponseVerifier.verifyResponse(`mandatory 75% attendance [p19-doc-0@v2].`, chunks)
          const r = await fetch(`${baseUrl}/api/v1/officers/autocorrect`, {
            method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: `naac ssr ${i % 10}` }), signal: AbortSignal.timeout(15000),
          })
          return r.ok
        })
      ))
      const hdr = Object.keys(rows[0]).join(',')
      fs.writeFileSync(path.join(OUT_DIR, 'Phase19_Scalability_Runs.csv'), hdr + '\n' + rows.map((r) => Object.values(r).join(',')).join('\n') + '\n')
    } finally {
      server.closeIdleConnections?.()
      await new Promise((r) => server.close(r))
      process.exit(0)
    }
  } else if (mode === 'infra_matrix') {
    const pass = process.env.REDIS_PASS
    let redisProc = startRedis(pass)
    await getDefaultSecurityStore().ensureConnected(3000)

    const { pool: appPool, runWithInstitutionContext } = await import('../../src/db/pool.js')
    const instA = '00000000-0000-4000-8000-000000000001'
    const app = createApp()
    app.get('/__bench/pg14-rls', authMiddleware, async (_req, res) => {
      try {
        const r = await runWithInstitutionContext({ institutionId: instA, bypassRls: false }, () =>
          appPool.query(`SELECT id, code, name FROM departments WHERE institution_id = $1 ORDER BY id LIMIT 5`, [instA])
        )
        res.json({ count: r.rows.length })
      } catch (err) {
        res.status(500).json({ error: err.message })
      }
    })
    app.get('/__bench/combined-warm', authMiddleware, async (req, res) => {
      try {
        const chunks = await AdvancedRagService.searchKnowledgeBase(`mandatory 75% attendance naac compliance`, 1, { topK: 3, userRole: 'admin', excludeSuperseded: true, bypassCache: false })
        const r = await runWithInstitutionContext({ institutionId: instA, bypassRls: false }, () =>
          appPool.query(`SELECT id, code, name FROM departments WHERE institution_id = $1 LIMIT 3`, [instA])
        )
        res.json({ ok: true, deptCount: r.rows.length, ragCount: chunks.length })
      } catch (err) {
        res.status(500).json({ error: err.message })
      }
    })
    app.get('/__bench/combined-cold', authMiddleware, async (req, res) => {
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
    const stack = app._router.stack
    const extra = stack.splice(stack.length - 3, 3)
    stack.splice(Math.max(0, stack.length - 2), 0, ...extra)

    const server = http.createServer(app)
    server.keepAliveTimeout = 30000
    server.headersTimeout = 35000
    await new Promise((r) => server.listen(0, '127.0.0.1', 2048, r))
    const baseUrl = `http://127.0.0.1:${server.address().port}`
    const infraConns = [[100, 200], [250, 250], [500, 500], [1000, 500]]
    const rows = []
    const resilienceRows = []

    try {
      rows.push(...await sweepProfile('redis_live', infraConns, 3, (c, n) =>
        runHttpBatch(c, n, async (i) => {
          const r = await fetch(`${baseUrl}/api/v1/officers/autocorrect`, {
            method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: `naac ssr ${i % 10}` }), signal: AbortSignal.timeout(15000),
          })
          return r.ok
        })
      ))

      rows.push(...await sweepProfile('pg14_rls_live', infraConns, 3, (c, n) =>
        runHttpBatch(c, n, async () => {
          const r = await fetch(`${baseUrl}/__bench/pg14-rls`, {
            headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
          })
          return r.ok
        })
      ))

      rows.push(...await sweepProfile('combined_pg14_redis_rag_warm', infraConns, 3, (c, n) =>
        runHttpBatch(c, n, async () => {
          const r = await fetch(`${baseUrl}/__bench/combined-warm`, {
            headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
          })
          return r.ok
        })
      ))

      rows.push(...await sweepProfile('combined_pg14_redis_rag_cold', [[100, 200], [250, 250], [500, 500]], 3, (c, n) =>
        runHttpBatch(c, n, async (i) => {
          const r = await fetch(`${baseUrl}/__bench/combined-cold?q=${i % 50}`, {
            headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
          })
          return r.ok
        })
      ))

      fs.appendFileSync(path.join(OUT_DIR, 'Phase19_Scalability_Runs.csv'), rows.map((r) => Object.values(r).join(',')).join('\n') + '\n')

      // Resilience Test 1: Redis Outage Fail-Closed -> Auto-Recovery
      redisProc.kill('SIGTERM')
      await new Promise((r) => setTimeout(r, 350))
      const resDuringOutage = await fetch(`${baseUrl}/__bench/pg14-rls`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) })
      const outageBody = await resDuringOutage.json()
      redisProc = startRedis(pass)
      await new Promise((r) => setTimeout(r, 1200))
      await getDefaultSecurityStore().ensureConnected(3000)
      const resRecovered = await fetch(`${baseUrl}/__bench/pg14-rls`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) })
      resilienceRows.push({
        test: 'redis_outage_fail_closed_and_recovery',
        status: (resDuringOutage.status === 503 && outageBody.code === 'AUTH_SECURITY_STORE_UNAVAILABLE' && resRecovered.status === 200) ? 'PASS' : 'FAIL',
        during_fault: `http=${resDuringOutage.status} code=${outageBody.code}`,
        post_recovery: `http=${resRecovered.status}`,
      })

      // Resilience Test 2: PostgreSQL Tiny Pool Saturation (max=3, pg_sleep(0.12), C=18) -> Queue & Zero Unhandled Drop -> Post-recovery latency
      const { Pool } = await import('pg')
      const smallPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3, connectionTimeoutMillis: 2500 })
      const tSat0 = performance.now()
      const satRes = await Promise.allSettled(Array.from({ length: 18 }, () => smallPool.query('SELECT pg_sleep(0.12), 1 AS ok')))
      const satOk = satRes.filter((x) => x.status === 'fulfilled').length
      const satMs = Number((performance.now() - tSat0).toFixed(1))
      const recCheck = await smallPool.query('SELECT 1 AS ok')
      await smallPool.end()
      resilienceRows.push({
        test: 'pg14_pool_saturation_max3_c18',
        status: (satOk === 18 && recCheck.rows[0].ok === 1) ? 'PASS' : 'PARTIAL',
        during_fault: `fulfilled=${satOk}/18 queue_wall_ms=${satMs}`,
        post_recovery: `health_ok=${recCheck.rows[0].ok}`,
      })

      const rhdr = Object.keys(resilienceRows[0]).join(',')
      fs.writeFileSync(path.join(OUT_DIR, 'Phase19_Resilience_Tests.csv'), rhdr + '\n' + resilienceRows.map((r) => Object.values(r).join(',')).join('\n') + '\n')
      console.error('RESILIENCE:', JSON.stringify(resilienceRows))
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
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
