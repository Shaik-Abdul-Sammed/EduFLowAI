import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import { createApp } from '../../src/app.js'

describe('Task C: Empty States & Zero-Record Resilience Suite', () => {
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

  function makeToken(user) {
    return jwt.sign(user, secret, { expiresIn: '15m' })
  }

  it('returns clean empty pagination metadata when student search has zero matches', async () => {
    const facultyToken = makeToken({ id: 20, role: 'faculty', email: 'faculty@eduflow.edu' })
    const res = await fetch(`${baseUrl}/api/admin/students?search=__ZERO_MATCH_999__`, {
      headers: { Authorization: `Bearer ${facultyToken}` },
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.equal(body.count, 0)
    assert.equal(body.total, 0)
    assert.deepEqual(body.data, [])
    assert.equal(body.totalPages, 0)
  })

  it('handles zero detected BLE hashes without crashing and marks roster ABSENT cleanly', async () => {
    const facultyToken = makeToken({ id: 20, role: 'faculty', email: 'faculty@eduflow.edu' })
    const res = await fetch(`${baseUrl}/api/v1/attendance/ble-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({ course_id: 'CS301', ble_hashes: [] }),
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.matchedHashesCount, 0)
    assert.equal(body.presentCount, 0)
    assert.ok(body.absentCount >= 0)
  })

  it('returns empty marks map for subject with no entered marks and rejects empty bulk CSV cleanly', async () => {
    const studentToken = makeToken({ id: 80, role: 'student', email: 'student@eduflow.edu' })
    const marksRes = await fetch(`${baseUrl}/api/academics/marks?subject=BIO101`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    })
    assert.equal(marksRes.status, 200)
    const marksBody = await marksRes.json()
    assert.equal(marksBody.published, false)
    assert.deepEqual(marksBody.marks, {})

    const bulkEmptyRes = await fetch(`${baseUrl}/api/v1/auth/bulk-student-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ students: [] }),
    })
    assert.equal(bulkEmptyRes.status, 400)
  })

  it('handles student-fees lookup for a student roll with empty DB records without error', async () => {
    const studentToken = makeToken({
      id: 88,
      role: 'student',
      rollNumber: 'NEWROLL999',
      email: 'newroll999@eduflow.edu',
    })
    const res = await fetch(`${baseUrl}/api/v1/payments/student-fees?studentRoll=NEWROLL999`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.ok(Array.isArray(body.transactions))
  })
})
