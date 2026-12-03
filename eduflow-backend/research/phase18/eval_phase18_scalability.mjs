import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { performance, monitorEventLoopDelay } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import jwt from 'jsonwebtoken'
import { createApp } from '../../src/app.js'
import { JWT_SECRET } from '../../src/middleware/auth.js'
import { AdvancedRagService } from '../../src/services/ai/AdvancedRagService.js'
import { IntentClassifier } from '../../src/services/ai/IntentClassifier.js'
import { getDefaultSecurityStore } from '../../src/services/RedisSecurityStore.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT_DIR = __dirname
const REDIS_BIN = '/tmp/redis_root/usr/bin/redis-server'
const REDIS_CLI = '/tmp/redis_root/usr/bin/redis-cli'
const REDIS_LIB = '/tmp/redis_root/usr/lib/x86_64-linux-gnu:/tmp/redis_root/lib/x86_64-linux-gnu'
const REDIS_DIR = '/tmp/eduflow_redis_scale18'
const REDIS_PORT = 56380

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
    const batchSize = Math.min(concurrency, totalReqs - idx)
    await Promise.all(
      Array.from({ length: batchSize }, async () => {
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
  const cpuPct = Number((((cpuDelta.user + cpuDelta.system) / 1000) / Math.max(1, wallMs) * 100).toFixed(1))
  const loopLagP95Ms = Number((h.percentile(95) / 1e6).toFixed(3))
  const rssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1))

  return {
    completed,
    total: totalReqs,
    rps: Number(((completed / wallMs) * 1000).toFixed(1)),
    p50: percentile(lats, 50),
    p95: percentile(lats, 95),
    p99: percentile(lats, 99),
    errRate: Number(((errors / totalReqs) * 100).toFixed(2)),
    timeoutRate: Number(((timeouts / totalReqs) * 100).toFixed(2)),
    cpuPct,
    rssMb,
    loopLagP95Ms,
  }
}

async function main() {
  const mode = process.env.BENCH_MODE || 'memory'
  const outRows = []

  // Seed RAG corpus cleanly (120 synthetic policies for warm/cold endpoint cache profiling)
  AdvancedRagService.clearCache()
  for (let i = 0; i < 60; i++) {
    await AdvancedRagService.upsertDocument(1, {
      id: `bench-doc-${i}`,
      title: `UGC Compliance Policy ${i}`,
      content: `Institutional regulation ${i}: minimum 75% attendance required for university examination eligibility and NAAC criteria ${i % 7}.`,
      authorityWeight: 1.2,
      verified: true,
    })
  }

  let redisProc = null
  if (mode === 'redis') {
    const pass = process.env.REDIS_PASS
    fs.rmSync(REDIS_DIR, { recursive: true, force: true })
    fs.mkdirSync(REDIS_DIR, { recursive: true })
    const confPath = path.join(REDIS_DIR, 'redis.conf')
    fs.writeFileSync(confPath, `bind 127.0.0.1\nport ${REDIS_PORT}\ndir ${REDIS_DIR}\ndaemonize no\nsave ""\nmaxmemory 64mb\nrequirepass ${pass}\n`)
    redisProc = spawn(REDIS_BIN, [confPath], { env: { ...process.env, LD_LIBRARY_PATH: REDIS_LIB }, stdio: 'ignore' })
    for (let i = 0; i < 40; i++) {
      try {
        const pong = execFileSync(REDIS_CLI, ['-h', '127.0.0.1', '-p', String(REDIS_PORT), '-a', pass, '--no-auth-warning', 'PING'], {
          env: { ...process.env, LD_LIBRARY_PATH: REDIS_LIB }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
        }).trim()
        if (pong === 'PONG') break
      } catch {
        await new Promise((r) => setTimeout(r, 100))
      }
    }
    await getDefaultSecurityStore().ensureConnected(3000)
  }

  const app = createApp()
  const server = http.createServer(app)
  // Phase 18 Optimization: 30s keepAlive + 2048 listen backlog prevents socket exhaustion & drops at C=500/1000
  server.keepAliveTimeout = 30000
  server.headersTimeout = 35000
  server.maxRequestsPerSocket = 0

  const token = jwt.sign({ id: '11111111-1111-4111-8111-111111111112', role: 'admin', institutionId: '11111111-1111-4111-8111-111111111111' }, JWT_SECRET, { expiresIn: '1h' })

  if (mode === 'postgres') {
    const { pool: appPool, runWithInstitutionContext } = await import('../../src/db/pool.js')
    const { authMiddleware } = await import('../../src/middleware/auth.js')
    const instA = '00000000-0000-4000-8000-000000000001'
    app.get('/__bench/pg14-rls', authMiddleware, async (_req, res) => {
      try {
        const r = await runWithInstitutionContext({ institutionId: instA, bypassRls: false }, () =>
          appPool.query(
            `SELECT id, code, name FROM departments WHERE institution_id = $1 ORDER BY id LIMIT 5`,
            [instA]
          )
        )
        res.json({ count: r.rows.length })
      } catch (err) {
        res.status(500).json({ error: err.message })
      }
    })
    const stack = app._router.stack
    const pgLayer = stack.pop()
    stack.splice(Math.max(0, stack.length - 2), 0, pgLayer)
  }

  await new Promise((r) => server.listen(0, '127.0.0.1', 2048, r))
  const port = server.address().port
  const baseUrl = `http://127.0.0.1:${port}`

  try {
    const levels = [
      [1, 20],
      [10, 40],
      [25, 75],
      [50, 150],
      [100, 200],
      [250, 250],
      [500, 500],
      [1000, 1000],
    ]

    if (mode === 'memory') {
      // Profile 1: Optimized Memory HTTP + AutoCorrect LRU Cache (RAG Off)
      for (const [c, n] of levels) {
        const m = await runHttpBatch(c, n, async (i) => {
          const r = await fetch(`${baseUrl}/api/v1/officers/autocorrect`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: `attandance student report ${i % 20}` }),
            signal: AbortSignal.timeout(15000),
          })
          return r.ok
        })
        console.error(`[memory_opt rag_off] C=${c}: ${m.rps} req/s, p95=${m.p95}ms, err=${m.errRate}%`)
        outRows.push(`http_memory_opt_rag_off,${c},${m.completed},${m.rps},${m.p50},${m.p95},${m.p99},${m.errRate},${m.timeoutRate},${m.cpuPct},${m.rssMb},${m.loopLagP95Ms}`)
      }

      // Profile 2: Optimized Memory HTTP + Warm RAG Cache
      for (const [c, n] of levels) {
        const m = await runHttpBatch(c, n, async (i) => {
          IntentClassifier.classify(`Check attendance shortage #${i % 10}`)
          await AdvancedRagService.searchKnowledgeBase(`UGC attendance rule ${i % 10}`, 1, { topK: 3, bypassCache: false })
          const r = await fetch(`${baseUrl}/api/v1/officers/autocorrect`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: `naac ssr ${i % 10}` }),
            signal: AbortSignal.timeout(15000),
          })
          return r.ok
        })
        console.error(`[memory_opt rag_warm] C=${c}: ${m.rps} req/s, p95=${m.p95}ms, err=${m.errRate}%`)
        outRows.push(`http_memory_opt_rag_warm,${c},${m.completed},${m.rps},${m.p50},${m.p95},${m.p99},${m.errRate},${m.timeoutRate},${m.cpuPct},${m.rssMb},${m.loopLagP95Ms}`)
      }

      fs.writeFileSync(
        path.join(OUT_DIR, 'Phase18_Scalability_Results.csv'),
        'profile,concurrency,completed_reqs,req_per_sec,p50_ms,p95_ms,p99_ms,error_rate_pct,timeout_rate_pct,cpu_pct,rss_mb,event_loop_lag_p95_ms\n' + outRows.join('\n') + '\n'
      )
    } else if (mode === 'redis') {
      for (const [c, n] of levels.filter(([c]) => c <= 500)) {
        const m = await runHttpBatch(c, n, async (i) => {
          const r = await fetch(`${baseUrl}/api/v1/officers/autocorrect`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: `naac ssr ${i % 10}` }),
            signal: AbortSignal.timeout(15000),
          })
          return r.ok
        })
        console.error(`[redis_cluster_sec] C=${c}: ${m.rps} req/s, p95=${m.p95}ms, err=${m.errRate}%`)
        outRows.push(`http_redis_security,${c},${m.completed},${m.rps},${m.p50},${m.p95},${m.p99},${m.errRate},${m.timeoutRate},${m.cpuPct},${m.rssMb},${m.loopLagP95Ms}`)
      }
      fs.appendFileSync(path.join(OUT_DIR, 'Phase18_Scalability_Results.csv'), outRows.join('\n') + '\n')
    } else if (mode === 'postgres') {
      for (const [c, n] of levels.filter(([c]) => c <= 500)) {
        const m = await runHttpBatch(c, n, async () => {
          const r = await fetch(`${baseUrl}/__bench/pg14-rls`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(15000),
          })
          return r.ok
        })
        console.error(`[pg14_rls_live] C=${c}: ${m.rps} req/s, p95=${m.p95}ms, err=${m.errRate}%`)
        outRows.push(`http_postgres14_live,${c},${m.completed},${m.rps},${m.p50},${m.p95},${m.p99},${m.errRate},${m.timeoutRate},${m.cpuPct},${m.rssMb},${m.loopLagP95Ms}`)
      }
      fs.appendFileSync(path.join(OUT_DIR, 'Phase18_Scalability_Results.csv'), outRows.join('\n') + '\n')
    }
  } finally {
    await getDefaultSecurityStore().close()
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
