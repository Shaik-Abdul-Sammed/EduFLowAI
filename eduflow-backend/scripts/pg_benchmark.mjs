/**
 * Reproducible PostgreSQL 16 Benchmark Script (Phase 14.7)
 * Run against a live PostgreSQL instance with:
 *   DATABASE_URL=postgres://user:pass@localhost:5434/eduflow node scripts/pg_benchmark.mjs
 */
import { performance } from 'node:perf_hooks'
import pg from 'pg'

const { Pool } = pg

async function runPgBenchmark() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    console.log(JSON.stringify({ status: 'SKIPPED', reason: 'DATABASE_URL not provided (peer auth / credentials required)' }, null, 2))
    return
  }

  const pool = new Pool({ connectionString, max: 20 })
  let createdByScript = false
  try {
    // Use shared persistent/unlogged table so all 20 pooled connections see the exact same relation
    // (Phase 14 used CREATE TEMP TABLE across pool.query, which fails on pooled connections #2..#20).
    try {
      await pool.query(`
        CREATE UNLOGGED TABLE IF NOT EXISTS bench_attendance (
          id SERIAL PRIMARY KEY,
          student_id VARCHAR(32) NOT NULL,
          terminal_id VARCHAR(32) NOT NULL,
          idempotency_key VARCHAR(64) UNIQUE NOT NULL,
          punched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      createdByScript = true
    } catch (ddlErr) {
      if (ddlErr.code !== '42501') throw ddlErr
      // Least-privilege runtime role (e.g. eduflow_app): verify pre-provisioned bench_attendance exists
      await pool.query('SELECT 1 FROM bench_attendance LIMIT 1')
    }
    await pool.query('DELETE FROM bench_attendance')
    if (createdByScript) {
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_bench_student ON bench_attendance(student_id)`)
    }

    const n = 500
    const t0 = performance.now()
    await Promise.all(
      Array.from({ length: n }, (_, i) =>
        pool.query(
          `INSERT INTO bench_attendance (student_id, terminal_id, idempotency_key, punched_at)
           VALUES ($1, $2, $3, NOW())
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [`R210${String(i % 100).padStart(3, '0')}`, 'GATE_1', `pg-evt-${i}`]
        )
      )
    )
    const insertMs = performance.now() - t0

    const t1 = performance.now()
    await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        pool.query(`SELECT * FROM bench_attendance WHERE student_id = $1`, [`R210${String(i % 100).padStart(3, '0')}`])
      )
    )
    const queryMs = performance.now() - t1
    if (createdByScript) {
      await pool.query('DROP TABLE IF EXISTS bench_attendance')
    }

    console.log(JSON.stringify({
      status: 'COMPLETED',
      inserts: n,
      insertTotalMs: Number(insertMs.toFixed(2)),
      insertThroughputPerSec: Number(((n / insertMs) * 1000).toFixed(1)),
      reads: 100,
      readTotalMs: Number(queryMs.toFixed(2)),
      readThroughputPerSec: Number(((100 / queryMs) * 1000).toFixed(1)),
    }, null, 2))
  } finally {
    await pool.end()
  }
}

runPgBenchmark().catch((err) => {
  console.error('PostgreSQL benchmark failed:', err.message)
  process.exit(1)
})
