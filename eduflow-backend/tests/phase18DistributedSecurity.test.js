import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import AutoCorrectService from '../src/services/ai/AutoCorrectService.js'
import { RedisSecurityStore } from '../src/services/RedisSecurityStore.js'

test('Phase 18 Hardening: RedisSecurityStore fail-closed outage behavior & AutoCorrectService memo cache', async () => {
  // 1. Fail-closed check when Redis URL is unreachable and AUTH_FAIL_CLOSED_ON_REDIS_OUTAGE=true
  const store = new RedisSecurityStore({
    redisUrl: 'redis://:bad@127.0.0.1:59999',
    failClosed: true,
  })
  try {
    await assert.rejects(
      () => store.isTokenRevoked('sample.jwt.token'),
      /unreachable|outage/i
    )
    const rl = await store.incrementRateLimitKey('ip:test', 60000)
    assert.equal(rl.mode, 'fail_closed')
    assert.ok(rl.totalHits >= 1000000)
  } finally {
    await store.close()
  }

  // 2. Degraded-mode fallback when failClosed=false
  const softStore = new RedisSecurityStore({ redisUrl: '', failClosed: false })
  try {
    await softStore.revokeToken('tok-abc', 10)
    assert.equal(await softStore.isTokenRevoked('tok-abc'), true)
    assert.equal(await softStore.isTokenRevoked('tok-other'), false)
  } finally {
    await softStore.close()
  }

  // 3. AutoCorrectService bounded LRU word cache yields deterministic output
  const r1 = AutoCorrectService.correct('attandance shortage repurt')
  const r2 = AutoCorrectService.correct('attandance shortage repurt')
  assert.equal(r1.correctedText, r2.correctedText)
  assert.equal(r1.hasCorrections, true)

  // 4. Unified UUID reconciliation migration exists
  const mig038 = path.join(process.cwd(), 'src', 'db', 'migrations', '038_unified_uuid_fk_reconciliation.sql')
  assert.equal(fs.existsSync(mig038), true)
  const sql = fs.readFileSync(mig038, 'utf8')
  assert.match(sql, /CREATE TABLE IF NOT EXISTS schema_migrations/i)
})
