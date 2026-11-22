import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createApp } from '../../src/app.js'

describe('API Gateway URL Normalization & Route Aliases', () => {
  let server
  let baseUrl

  before(async () => {
    const app = createApp()
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, resolve))
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }
  })

  it('1. Normalizes accidental double /api/api prefix seamlessly', async () => {
    const res = await fetch(`${baseUrl}/api/api/health`)
    assert.strictEqual(res.status, 200)
    const body = await res.json()
    assert.strictEqual(body.ok, true)
    assert.strictEqual(body.service, 'eduflow-backend')
  })

  it('2. Rewrites /v1/* without /api prefix into /api/v1/* properly', async () => {
    const res = await fetch(`${baseUrl}/v1/auth/default-institution`)
    assert.strictEqual(res.status, 200)
    const body = await res.json()
    assert.ok(body.id !== undefined)
  })

  it('3. Handles double /api/api on /api/v1 endpoints', async () => {
    const res = await fetch(`${baseUrl}/api/api/v1/auth/default-institution`)
    assert.strictEqual(res.status, 200)
    const body = await res.json()
    assert.ok(body.id !== undefined)
  })

  it('4. Standard /api/health and /health endpoints remain responsive', async () => {
    const res1 = await fetch(`${baseUrl}/health`)
    assert.strictEqual(res1.status, 200)

    const res2 = await fetch(`${baseUrl}/api/health`)
    assert.strictEqual(res2.status, 200)
  })

  it('5. Resolves raw un-prefixed /admin, /backup, /user, /version.json and telemetry endpoints', async () => {
    const adminRes = await fetch(`${baseUrl}/admin/parents`)
    assert.notStrictEqual(adminRes.status, 404)

    const backupRes = await fetch(`${baseUrl}/backup/status`)
    assert.notStrictEqual(backupRes.status, 404)

    const userRes = await fetch(`${baseUrl}/user/profile`)
    assert.notStrictEqual(userRes.status, 404)

    const telemetryRes = await fetch(`${baseUrl}/analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'test_event' }),
    })
    assert.strictEqual(telemetryRes.status, 200)

    const versionRes = await fetch(`${baseUrl}/version.json`)
    assert.strictEqual(versionRes.status, 200)
  })
})
