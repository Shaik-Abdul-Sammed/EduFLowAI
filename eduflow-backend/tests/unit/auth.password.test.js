import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createApp } from '../../src/app.js'

describe('Unit: Auth Password & Validation', () => {
  let server
  let baseUrl

  before(async () => {
    const app = createApp()
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, resolve))
    const port = server.address().port
    baseUrl = `http://127.0.0.1:${port}`
  })

  after(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  it('correct password returns 200 with token', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@eduflow.edu',
        password: 'admin123',
      }),
    })

    assert.equal(res.status, 200)
    const body = await res.json()
    assert.ok(body.accessToken, 'Expected accessToken')
    assert.ok(body.refreshToken, 'Expected refreshToken')
    assert.equal(body.user.role, 'admin')
  })

  it('wrong password returns 401', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@eduflow.edu',
        password: 'WrongPassword!@#',
      }),
    })

    assert.equal(res.status, 401)
    const body = await res.json()
    assert.equal(body.error, 'Invalid credentials')
  })

  it('missing email returns 400', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: 'admin123',
      }),
    })

    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.error, 'Validation failed')
  })

  it('missing password returns 400', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@eduflow.edu',
      }),
    })

    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.error, 'Validation failed')
  })

  it('malformed email returns 400', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'not-an-email-address',
        password: 'admin123',
      }),
    })

    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.error, 'Validation failed')
  })

  it('case-insensitive email matching', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ADMIN@EduFlow.EDU',
        password: 'admin123',
      }),
    })

    assert.equal(res.status, 200)
    const body = await res.json()
    assert.ok(body.accessToken, 'Expected accessToken on case-insensitive login')
  })

  it('student@eduflow.edu resolves metadata rollNumber SS26 on login', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'student@eduflow.edu',
        password: 'Demo@2026',
      }),
    })

    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.user.role, 'student')
    assert.equal(body.user.rollNumber, 'SS26')
  })

  it('CORS preflight OPTIONS /api/v1/auth/login succeeds with Access-Control-Allow-Origin', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://eduflow-web.onrender.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, Authorization',
      },
    })

    assert.ok([200, 204].includes(res.status), `Expected 200/204 preflight, got ${res.status}`)
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://eduflow-web.onrender.com')
  })

  it('student-login returns consistent mustChangePassword=false for SS26 and supports change-password', async () => {
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/student-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rollNumber: 'SS26', dob: '15082004' }),
    })

    assert.equal(loginRes.status, 200)
    const loginBody = await loginRes.json()
    assert.equal(loginBody.mustChangePassword, false)
    assert.equal(loginBody.user.mustChangePassword, false)
    assert.ok(loginBody.accessToken)

    const pwRes = await fetch(`${baseUrl}/api/v1/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.accessToken}`,
      },
      body: JSON.stringify({ newPassword: 'NewSecurePassword@2026' }),
    })
    assert.equal(pwRes.status, 200)
  })
})
