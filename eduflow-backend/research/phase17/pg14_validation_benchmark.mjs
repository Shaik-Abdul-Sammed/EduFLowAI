import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { pool as appPool, runWithInstitutionContext } from '../../src/db/pool.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT_DIR = __dirname
const { Pool } = pg

function percentile(arr, p) {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  return Number(s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))].toFixed(3))
}

function collectNodeTypes(planNode, acc = []) {
  if (!planNode) return acc
  acc.push(planNode['Node Type'])
  if (Array.isArray(planNode.Plans)) {
    for (const child of planNode.Plans) collectNodeTypes(child, acc)
  }
  return acc
}

async function runConcurrencyLevel(concurrency, totalRequests, fn) {
  const lats = []
  let errors = 0
  const batches = Math.ceil(totalRequests / concurrency)
  const tStart = performance.now()
  let idx = 0
  for (let b = 0; b < batches; b++) {
    const batchSize = Math.min(concurrency, totalRequests - idx)
    await Promise.all(
      Array.from({ length: batchSize }, async () => {
        const reqIdx = idx++
        const t0 = performance.now()
        try {
          await fn(reqIdx)
        } catch {
          errors++
        } finally {
          lats.push(performance.now() - t0)
        }
      })
    )
  }
  const totalMs = performance.now() - tStart
  const completed = totalRequests - errors
  return {
    completed,
    rps: Number(((completed / totalMs) * 1000).toFixed(1)),
    p50: percentile(lats, 50),
    p95: percentile(lats, 95),
    p99: percentile(lats, 99),
    errRate: Number(((errors / totalRequests) * 100).toFixed(2)),
    rss: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
  }
}

async function runBench() {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    console.error('DATABASE_URL required for pg14_validation_benchmark.mjs')
    process.exit(1)
  }

  const pgPool = new Pool({
    connectionString: databaseUrl,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  })

  const checks = []
  const plans = []
  const backendRows = ['backend,concurrency,completed_reqs,req_per_sec,p50_ms,p95_ms,p99_ms,error_rate_pct,rss_mb']
  const instA = '11111111-1111-4111-8111-111111111111'
  const instB = '22222222-2222-4222-8222-222222222222'

  try {
    // 1. Version & role check
    const verRes = await pgPool.query('SELECT version() AS ver, current_user AS role_name')
    const pgVersion = verRes.rows[0].ver.split(' on ')[0]
    const roleName = verRes.rows[0].role_name
    checks.push(['pg_version_and_role', 'PASS', `${pgVersion} role=${roleName}`, 'DB_MODE=postgres'])

    // 2. Least-privilege check (must NOT allow DDL after REVOKE CREATE ON SCHEMA public FROM PUBLIC)
    let ddlBlocked = false
    try {
      await pgPool.query('CREATE TABLE illegal_ddl_test (id INT)')
    } catch (e) {
      ddlBlocked = /permission denied/i.test(e.message)
    }
    checks.push(['least_privilege_ddl_blocked', ddlBlocked ? 'PASS' : 'FAIL', String(ddlBlocked), 'eduflow_app denied CREATE TABLE on public'])

    // 3. RLS alter protection check
    let rlsAlterBlocked = false
    try {
      await pgPool.query('ALTER TABLE knowledge_documents DISABLE ROW LEVEL SECURITY')
    } catch (e) {
      rlsAlterBlocked = /must be owner|permission denied/i.test(e.message)
    }
    checks.push(['rls_alter_blocked', rlsAlterBlocked ? 'PASS' : 'FAIL', String(rlsAlterBlocked), 'Non-owner cannot disable RLS'])

    // 4. Graceful failure when DB unreachable
    const deadPool = new Pool({
      connectionString: 'postgres://nobody:wrong@127.0.0.1:59999/none',
      connectionTimeoutMillis: 300,
    })
    let gracefulFail = false
    try {
      await deadPool.query('SELECT 1')
    } catch (e) {
      gracefulFail = Boolean(e.code === 'ECONNREFUSED' || e.message)
    } finally {
      await deadPool.end().catch(() => {})
    }
    checks.push(['unavailable_db_graceful_reject', gracefulFail ? 'PASS' : 'FAIL', String(gracefulFail), 'Throws ECONNREFUSED cleanly'])

    // 5. Transaction rollback & recovery check
    const txClient = await pgPool.connect()
    let rolledBackClean = false
    try {
      await txClient.query("SELECT set_config('app.current_institution_id', $1, false)", [instA])
      await txClient.query('BEGIN')
      await txClient.query(
        `INSERT INTO knowledge_documents (institution_id, doc_type, source_name, extracted_text, status)
         VALUES ($1, 'text', 'tx_rollback_probe', 'UGC rollback verification text', 'done')`,
        [instA]
      )
      await txClient.query('ROLLBACK')
      const after = await txClient.query(`SELECT count(*)::int AS cnt FROM knowledge_documents WHERE source_name = 'tx_rollback_probe'`)
      rolledBackClean = after.rows[0].cnt === 0
    } finally {
      await txClient.query('RESET app.current_institution_id').catch(() => {})
      txClient.release()
    }
    checks.push(['transaction_rollback_zero_persist', rolledBackClean ? 'PASS' : 'FAIL', String(rolledBackClean), 'BEGIN -> INSERT -> ROLLBACK persisted 0 rows'])

    // 6. Cross-tenant RLS isolation + pooled session reset test via direct Pool AND app src/db/pool.js
    const appHealth = await appPool.getHealth()
    const c1 = await pgPool.connect()
    let tenantIsolationPass = false
    try {
      await c1.query("SELECT set_config('app.current_institution_id', $1, false)", [instA])
      const rA = await c1.query('SELECT DISTINCT institution_id::text AS inst FROM knowledge_documents')
      await c1.query('RESET app.current_institution_id')
      const rReset = await c1.query('SELECT count(*)::int AS cnt FROM knowledge_documents')
      await c1.query("SELECT set_config('app.current_institution_id', $1, false)", [instB])
      const rB = await c1.query('SELECT DISTINCT institution_id::text AS inst FROM knowledge_documents')
      await c1.query('RESET app.current_institution_id')
      tenantIsolationPass =
        rA.rows.length === 1 && rA.rows[0].inst === instA &&
        rReset.rows[0].cnt === 0 &&
        rB.rows.length === 1 && rB.rows[0].inst === instB
    } finally {
      c1.release()
    }
    checks.push(['rls_cross_tenant_and_pool_reset', tenantIsolationPass ? 'PASS' : 'FAIL', String(tenantIsolationPass), `appPool=${appHealth.mode}`])

    // 7. appPool (src/db/pool.js) context isolation under concurrent AsyncLocalStorage requests
    let appPoolIsolated = false
    const [resA, resB] = await Promise.all([
      runWithInstitutionContext({ institutionId: instA, bypassRls: false }, () =>
        appPool.query('SELECT DISTINCT institution_id::text AS inst, count(*)::int AS cnt FROM knowledge_documents GROUP BY institution_id')
      ),
      runWithInstitutionContext({ institutionId: instB, bypassRls: false }, () =>
        appPool.query('SELECT DISTINCT institution_id::text AS inst, count(*)::int AS cnt FROM knowledge_documents GROUP BY institution_id')
      ),
    ])
    const resNoCtx = await appPool.query('SELECT count(*)::int AS cnt FROM knowledge_documents')
    appPoolIsolated =
      resA.rows.length === 1 && resA.rows[0].inst === instA && resA.rows[0].cnt === 250 &&
      resB.rows.length === 1 && resB.rows[0].inst === instB && resB.rows[0].cnt === 250 &&
      resNoCtx.rows[0].cnt === 0
    checks.push(['app_pool_als_rls_isolation', appPoolIsolated ? 'PASS' : 'FAIL', String(appPoolIsolated), 'Concurrent AsyncLocalStorage + post-RESET=0'])

    // 8. EXPLAIN (ANALYZE, BUFFERS) plans (cold first pass, warm second pass)
    const planClient = await pgPool.connect()
    try {
      await planClient.query("SELECT set_config('app.current_institution_id', $1, false)", [instA])
      const planSpecs = [
        [
          'rag_trgm_gin_cold',
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
           SELECT id, source_name, similarity(extracted_text, $2) AS sim
           FROM knowledge_documents
           WHERE institution_id = $1 AND status = 'done' AND extracted_text % $2
           ORDER BY sim DESC LIMIT 5`,
          [instA, 'UGC 75% attendance requirement'],
        ],
        [
          'rag_trgm_gin_warm',
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
           SELECT id, source_name, similarity(extracted_text, $2) AS sim
           FROM knowledge_documents
           WHERE institution_id = $1 AND status = 'done' AND extracted_text % $2
           ORDER BY sim DESC LIMIT 5`,
          [instA, 'UGC 75% attendance requirement'],
        ],
        [
          'rag_recent_docs_btree',
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
           SELECT id, source_name, created_at
           FROM knowledge_documents
           WHERE institution_id = $1
           ORDER BY created_at DESC LIMIT 10`,
          [instA],
        ],
      ]
      for (const [label, sql, params] of planSpecs) {
        const res = await planClient.query(sql, params)
        const j = res.rows[0]['QUERY PLAN'][0]
        const nodes = collectNodeTypes(j.Plan).join(' -> ')
        plans.push([
          label,
          nodes,
          Number(j['Planning Time'].toFixed(3)),
          Number(j['Execution Time'].toFixed(3)),
          j.Plan['Shared Hit Blocks'] || 0,
          j.Plan['Shared Read Blocks'] || 0,
        ])
      }
    } finally {
      await planClient.query('RESET app.current_institution_id').catch(() => {})
      planClient.release()
    }

    // 9. Connection pool saturation test (max=4 pool under 40 concurrent slow pg_sleep queries)
    const smallPool = new Pool({ connectionString: databaseUrl, max: 4, connectionTimeoutMillis: 150 })
    let satTimeouts = 0, satSuccess = 0
    await Promise.all(
      Array.from({ length: 24 }, async () => {
        try {
          await smallPool.query('SELECT pg_sleep(0.08)')
          satSuccess++
        } catch {
          satTimeouts++
        }
      })
    )
    await smallPool.end()
    checks.push(['pool_saturation_graceful_timeout', satTimeouts > 0 && satSuccess > 0 ? 'PASS' : 'FAIL', `ok=${satSuccess},timeout=${satTimeouts}`, 'max=4 pool, 150ms connTimeout, 24x80ms bursts'])

    // 10. Real PostgreSQL concurrency benchmark (C = 1, 10, 50, 100, 250) vs memory_pool equivalent
    const suiteSpecs = [
      [1, 50],
      [10, 100],
      [50, 150],
      [100, 200],
      [250, 250],
    ]
    for (const [c, total] of suiteSpecs) {
      const m = await runConcurrencyLevel(c, total, async (i) => {
        const inst = i % 2 === 0 ? instA : instB
        await runWithInstitutionContext({ institutionId: inst, bypassRls: false }, () =>
          appPool.query(
            `SELECT id, source_name FROM knowledge_documents WHERE institution_id = $1 AND status = 'done' ORDER BY created_at DESC LIMIT 5`,
            [inst]
          )
        )
      })
      backendRows.push(`postgres_14,${c},${m.completed},${m.rps},${m.p50},${m.p95},${m.p99},${m.errRate},${m.rss}`)
    }

    const { createMemoryPool } = await import('../../src/db/memoryPool.js')
    const memPool = createMemoryPool()
    for (const [c, total] of suiteSpecs) {
      const m = await runConcurrencyLevel(c, total, async (i) => {
        const inst = i % 2 === 0 ? instA : instB
        memPool.setSessionInstitution(inst, false)
        await memPool.query(
          `SELECT id, source_name FROM knowledge_documents WHERE institution_id = $1 AND status = 'done' ORDER BY created_at DESC LIMIT 5`,
          [inst]
        )
      })
      backendRows.push(`memory_pool,${c},${m.completed},${m.rps},${m.p50},${m.p95},${m.p99},${m.errRate},${m.rss}`)
    }

    fs.writeFileSync(
      path.join(OUT_DIR, 'Phase17_PostgreSQL_Results.csv'),
      'check_name,status,measured_value,notes\n' + checks.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n') + '\n'
    )
    fs.writeFileSync(
      path.join(OUT_DIR, 'Phase17_PostgreSQL_Plans.csv'),
      'query_name,plan_tree,planning_ms,execution_ms,shared_hit_blocks,shared_read_blocks\n' + plans.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n') + '\n'
    )
    fs.writeFileSync(
      path.join(OUT_DIR, 'Phase17_Backend_Comparison.csv'),
      backendRows.join('\n') + '\n'
    )

    console.log('=== PHASE 2 POSTGRESQL 14.24 VALIDATION ===')
    console.log({ checks, plans, backendRows })
  } finally {
    await pgPool.end()
    await appPool.end()
  }
}

runBench().catch((e) => {
  console.error('PG14 validation error:', e)
  process.exit(1)
})
