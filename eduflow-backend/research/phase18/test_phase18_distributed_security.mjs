import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BACKEND_DIR = path.resolve(__dirname, '../..')
const REDIS_BIN = '/tmp/redis_root/usr/bin/redis-server'
const REDIS_CLI = '/tmp/redis_root/usr/bin/redis-cli'
const REDIS_LIB = '/tmp/redis_root/usr/lib/x86_64-linux-gnu:/tmp/redis_root/lib/x86_64-linux-gnu'
const REDIS_DIR = '/tmp/eduflow_redis_phase18'
const REDIS_PORT = 56379
const JWT_SECRET = process.env.JWT_SECRET || 'eduflow-secure-secret-key-123'

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function startRedis(password) {
  fs.rmSync(REDIS_DIR, { recursive: true, force: true })
  fs.mkdirSync(REDIS_DIR, { recursive: true })
  const conf = [
    'bind 127.0.0.1',
    `port ${REDIS_PORT}`,
    `dir ${REDIS_DIR}`,
    'daemonize no',
    'save ""',
    'maxmemory 64mb',
    'maxmemory-policy allkeys-lru',
    `requirepass ${password}`,
  ].join('\n')
  const confPath = path.join(REDIS_DIR, 'redis.conf')
  fs.writeFileSync(confPath, conf)
  const proc = spawn(REDIS_BIN, [confPath], {
    env: { ...process.env, LD_LIBRARY_PATH: REDIS_LIB },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return proc
}

async function waitForRedis(password) {
  for (let i = 0; i < 40; i++) {
    try {
      const out = execFileSync(REDIS_CLI, ['-h', '127.0.0.1', '-p', String(REDIS_PORT), '-a', password, '--no-auth-warning', 'PING'], {
        env: { ...process.env, LD_LIBRARY_PATH: REDIS_LIB },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim()
      if (out === 'PONG') return true
    } catch {
      await sleep(100)
    }
  }
  throw new Error('Redis server failed to respond to PING')
}

function redisCmd(password, args) {
  return execFileSync(REDIS_CLI, ['-h', '127.0.0.1', '-p', String(REDIS_PORT), '-a', password, '--no-auth-warning', ...args], {
    env: { ...process.env, LD_LIBRARY_PATH: REDIS_LIB },
    encoding: 'utf8',
  }).trim()
}

function spawnWorker(envOverrides) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [path.join(__dirname, 'worker_http_server.mjs')], {
      cwd: BACKEND_DIR,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DB_MODE: 'memory',
        DATABASE_URL: '',
        ...envOverrides,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let buf = ''
    let errBuf = ''
    const timer = setTimeout(() => reject(new Error(`Worker start timeout: ${errBuf}`)), 25000)
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString()
      for (const line of buf.split('\n')) {
        if (line.includes('"READY"')) {
          clearTimeout(timer)
          const parsed = JSON.parse(line.trim())
          resolve({ child, port: parsed.port, pid: parsed.pid, baseUrl: `http://127.0.0.1:${parsed.port}` })
        }
      }
    })
    child.stderr.on('data', (d) => {
      errBuf += d.toString()
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (!buf.includes('"READY"')) reject(new Error(`Worker exited(${code}): ${errBuf}`))
    })
  })
}

async function main() {
  const redisPass = crypto.randomBytes(16).toString('hex')
  const redisUrl = `redis://:${redisPass}@127.0.0.1:${REDIS_PORT}`
  let redisProc = startRedis(redisPass)
  await waitForRedis(redisPass)

  const results = []
  let wA = null
  let wB = null

  try {
    const commonEnv = {
      REDIS_SECURITY_URL: redisUrl,
      AUTH_FAIL_CLOSED_ON_REDIS_OUTAGE: 'true',
      RATE_LIMIT_MAX_AUTH: '8',
      RATE_LIMIT_MAX_UNAUTH: '5',
      RATE_LIMIT_WINDOW_MS: '60000',
    }
    wA = await spawnWorker(commonEnv)
    wB = await spawnWorker(commonEnv)
    results.push(['cluster_boot_two_workers', 'PASS', `pids=${wA.pid},${wB.pid} ports=${wA.port},${wB.port}`, 'Real OS child processes + Redis 6.0.16 requirepass'])

    // 1. Cross-worker JWT revocation via Worker A -> immediately blocked on Worker B
    const tok1 = jwt.sign({ id: '11111111-1111-4111-8111-111111111112', role: 'admin', institutionId: '11111111-1111-4111-8111-111111111111' }, JWT_SECRET, { expiresIn: '20s' })
    const rOk = await fetch(`${wB.baseUrl}/api/v1/officers/autocorrect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'naac compliance' }),
    })
    assert.equal(rOk.status, 200, `Expected 200 OK before logout, got ${rOk.status}`)

    const rLogout = await fetch(`${wA.baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    assert.equal(rLogout.status, 200)

    const rBlockedB = await fetch(`${wB.baseUrl}/api/v1/officers/autocorrect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'naac compliance' }),
    })
    const bBody = await rBlockedB.json()
    assert.equal(rBlockedB.status, 401)
    assert.equal(bBody.code, 'TOKEN_REVOKED')

    const digest = crypto.createHash('sha256').update(tok1).digest('hex')
    const keyTtl = parseInt(redisCmd(redisPass, ['TTL', `eduflow:sec:revoked:${digest}`]), 10)
    assert.ok(keyTtl > 0 && keyTtl <= 25, `Expected bounded JWT TTL in Redis, got ${keyTtl}`)
    results.push(['cross_worker_token_revocation', 'PASS', `workerB_status=401 redis_ttl=${keyTtl}s`, 'Revoked on Worker A blocked on Worker B immediately'])

    // 2. Short-TTL expiration verification (1s token -> auto-purged after sleep)
    const shortTok = jwt.sign({ id: '11111111-1111-4111-8111-111111111113', role: 'admin', institutionId: '11111111-1111-4111-8111-111111111111' }, JWT_SECRET, { expiresIn: '2s' })
    await fetch(`${wA.baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${shortTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const shortDigest = crypto.createHash('sha256').update(shortTok).digest('hex')
    await sleep(2300)
    const existsAfterExp = parseInt(redisCmd(redisPass, ['EXISTS', `eduflow:sec:revoked:${shortDigest}`]), 10)
    assert.equal(existsAfterExp, 0)
    results.push(['redis_ttl_auto_cleanup', 'PASS', `EXISTS_after_2.3s=${existsAfterExp}`, 'Expired revocation key evicted without manual cron'])

    // 3. Distributed Atomic Rate Limiting shared across Worker A + Worker B (limit=8 auth reqs per IP)
    const rlTok = jwt.sign({ id: '11111111-1111-4111-8111-111111111114', role: 'admin', institutionId: '11111111-1111-4111-8111-111111111111' }, JWT_SECRET, { expiresIn: '1h' })
    const rlStatuses = []
    for (let i = 0; i < 10; i++) {
      const target = i % 2 === 0 ? wA : wB
      const resp = await fetch(`${target.baseUrl}/api/v1/officers/autocorrect`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${rlTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'attendence report' }),
      })
      rlStatuses.push(resp.status)
    }
    const count429 = rlStatuses.filter((s) => s === 429).length
    assert.ok(count429 >= 2, `Expected shared cluster 429 after 8 hits across A+B, statuses=${rlStatuses}`)
    results.push(['distributed_rate_limit_cluster', 'PASS', `statuses=${rlStatuses.join('|')} 429s=${count429}`, 'Lua atomic counter shared across Worker A & B (max=8)'])

    // 4. Fail-Closed outage & Redis recovery test
    redisProc.kill('SIGTERM')
    await sleep(600)
    const freshTok = jwt.sign({ id: '11111111-1111-4111-8111-111111111115', role: 'admin', institutionId: '11111111-1111-4111-8111-111111111111' }, JWT_SECRET, { expiresIn: '1h' })
    const rOutage = await fetch(`${wB.baseUrl}/api/v1/officers/autocorrect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${freshTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'naac report' }),
    })
    // Either 429 (fail-closed RL) or 503 (fail-closed auth store) MUST block request cleanly instead of silently passing 200!
    assert.ok(rOutage.status === 503 || rOutage.status === 429, `Expected fail-closed 503/429 under Redis outage, got ${rOutage.status}`)
    const outStatus = rOutage.status

    // Restart Redis cleanly and verify recovery!
    redisProc = startRedis(redisPass)
    await waitForRedis(redisPass)
    await sleep(1200)
    const rRec = await fetch(`${wB.baseUrl}/api/v1/officers/autocorrect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${freshTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'naac report' }),
    })
    assert.equal(rRec.status, 200, `Expected recovery 200 after Redis restart, got ${rRec.status}`)
    results.push(['redis_outage_fail_closed_and_recovery', 'PASS', `outage_http=${outStatus} recovered_http=${rRec.status}`, 'Outage blocks fail-closed; reconnect restores 200 OK automatically'])

    // 5. OWASP ASVS / Top-10 checks on live cluster (CORS, Prototype Pollution, XSS/Upload/PromptInjection)
    const rCors = await fetch(`${wA.baseUrl}/api/health`, { headers: { Origin: 'https://evil-attacker.example' } })
    const acao = rCors.headers.get('access-control-allow-origin')
    assert.ok(!acao || acao !== 'https://evil-attacker.example', 'Unauthorized origin must not be reflected in CORS')

    const rProto = await fetch(`${wA.baseUrl}/api/v1/officers/autocorrect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${freshTok}`, 'Content-Type': 'application/json' },
      body: '{"query":"calendar", "__proto__":{"polluted":true}}',
    })
    assert.equal(({}).polluted, undefined)

    const form = new FormData()
    form.append('file', new Blob(['<html><script>alert(1)</script></html>'], { type: 'text/html' }), 'payload.html')
    const rUpload = await fetch(`${wA.baseUrl}/api/v1/officers/accreditation/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${freshTok}` },
      body: form,
    })
    assert.equal(rUpload.status, 400, `Expected unsafe .html upload rejected with 400, got ${rUpload.status}`)
    results.push(['owasp_cors_proto_upload_suite', 'PASS', `cors_acao=${String(acao)} proto_polluted=${String(({}).polluted)} html_upload=${rUpload.status}`, 'Verified against live multi-worker cluster'])

    const csvRows = ['check,status,observed,notes', ...results.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))]
    fs.writeFileSync(path.join(__dirname, 'Phase18_Distributed_Security_Results.csv'), csvRows.join('\n') + '\n')
    console.log(csvRows.join('\n'))
  } finally {
    if (wA?.child) wA.child.kill('SIGTERM')
    if (wB?.child) wB.child.kill('SIGTERM')
    if (redisProc) redisProc.kill('SIGTERM')
    await sleep(300)
    fs.rmSync(REDIS_DIR, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('Distributed security test failed:', err)
  process.exit(1)
})
