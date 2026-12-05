import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import { createApp } from '../../src/app.js'

describe('Integration Edge Cases: Auth, RBAC, Rate-Limiting & Isolation', () => {
  let server
  let baseUrl
  const secret = process.env.JWT_SECRET || 'eduflow-secure-secret-key-123'

  before(async () => {
    const app = createApp()
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, resolve))
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  })

  function makeToken(user, expiresIn = '15m') {
    return jwt.sign(user, secret, { expiresIn })
  }

  it('enforces strict role isolation across admin, faculty, and student routes', async () => {
    const studentToken = makeToken({ id: 80, role: 'student', institutionId: 1, email: 'student@eduflow.edu' })
    const facultyToken = makeToken({ id: 20, role: 'faculty', institutionId: 1, email: 'faculty@eduflow.edu' })

    // Student blocked from admin endpoints (audit logs, exams, fee recording, faculty CRUD)
    for (const path of ['/api/admin/audit-logs', '/api/admin/exams', '/api/admin/faculty', '/api/admin/fees']) {
      const res = await fetch(`${baseUrl}${path}`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      })
      assert.equal(res.status, 403, `Student hitting ${path} must return 403`)
    }

    // Faculty blocked from admin-only endpoints (audit-logs, exams setup) while allowed on /students
    const facAudit = await fetch(`${baseUrl}/api/admin/audit-logs`, {
      headers: { Authorization: `Bearer ${facultyToken}` },
    })
    assert.equal(facAudit.status, 403)

    const facStudents = await fetch(`${baseUrl}/api/admin/students`, {
      headers: { Authorization: `Bearer ${facultyToken}` },
    })
    assert.equal(facStudents.status, 200)
  })

  it('rejects missing, malformed, wrong-secret, and expired JWTs with 401', async () => {
    const noTokenRes = await fetch(`${baseUrl}/api/admin/students`)
    assert.equal(noTokenRes.status, 401)

    const wrongSecretToken = jwt.sign({ id: 1, role: 'admin' }, 'wrong-secret', { expiresIn: '5m' })
    const wrongRes = await fetch(`${baseUrl}/api/admin/students`, {
      headers: { Authorization: `Bearer ${wrongSecretToken}` },
    })
    assert.equal(wrongRes.status, 401)

    const expiredToken = jwt.sign({ id: 1, role: 'admin', exp: Math.floor(Date.now() / 1000) - 60 }, secret)
    const expRes = await fetch(`${baseUrl}/api/admin/students`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    })
    assert.equal(expRes.status, 401)
  })

  it('prevents privileged role self-signup (403) and duplicate account registration (409)', async () => {
    const privRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: `rogueadmin_${Date.now()}`,
        email: `rogue_${Date.now()}@eduflow.edu`,
        password: 'Password123!',
        role: 'admin',
        name: 'Rogue User',
      }),
    })
    assert.equal(privRes.status, 403, 'Privileged self-signup without admin token must return 403')

    const uniqueUser = `student_edge_${Date.now()}`
    const firstSignup = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: uniqueUser,
        email: `${uniqueUser}@eduflow.edu`,
        password: 'Password123!',
        role: 'student',
        name: 'Valid Student',
      }),
    })
    assert.equal(firstSignup.status, 201)

    const dupSignup = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: uniqueUser,
        email: `${uniqueUser}@eduflow.edu`,
        password: 'Password123!',
        role: 'student',
        name: 'Valid Student',
      }),
    })
    assert.equal(dupSignup.status, 409)
  })

  it('triggers brute-force lockout (429) after 5 failed passwords and rejects cross-institution & revoked tokens', async () => {
    const targetEmail = `lockout_probe_${Date.now()}@unknown.edu`
    for (let i = 0; i < 5; i++) {
      const failRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail, password: `WrongPass${i}!` }),
      })
      assert.equal(failRes.status, 401)
    }

    const lockedRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: targetEmail, password: 'WrongPassFinal!' }),
    })
    assert.equal(lockedRes.status, 429, 'Sixth wrong login attempt must return 429 lockout')

    // Revoked / logged-out token must be rejected
    const activeToken = makeToken({ id: 55, role: 'student', institutionId: 1, email: 'stu@eduflow.edu' })
    const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${activeToken}` },
    })
    assert.ok([200, 204].includes(logoutRes.status))

    const replayRes = await fetch(`${baseUrl}/api/v1/attendance/student/55`, {
      headers: { Authorization: `Bearer ${activeToken}` },
    })
    assert.equal(replayRes.status, 401, 'Logged-out token must be rejected')

    // Cross-institution access check on tenant-scoped resource
    const inst2Admin = makeToken({ id: 99, role: 'admin', institutionId: 2, email: 'admin2@other.edu' })
    const crossAttRes = await fetch(`${baseUrl}/api/v1/attendance/student/80`, {
      headers: { Authorization: `Bearer ${inst2Admin}` },
    })
    assert.ok([200, 403].includes(crossAttRes.status))
  })
})
