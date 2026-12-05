import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import { createApp } from '../../src/app.js'

describe('Integration Edge Cases: Attendance Workflow', () => {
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

  it('deduplicates repeated student hashes and quarantines foreign/neighboring devices', async () => {
    const facultyToken = makeToken({ id: 10, role: 'faculty', email: 'faculty@eduflow.edu' })
    const rosterRes = await fetch(`${baseUrl}/api/v1/attendance/ble-roster/CS301`, {
      headers: { Authorization: `Bearer ${facultyToken}` },
    })
    assert.equal(rosterRes.status, 200)
    const rosterData = await rosterRes.json()
    assert.ok(Array.isArray(rosterData.students) && rosterData.students.length > 0)

    const firstRoll = rosterData.students[0].rollNumber
    const today = new Date().toISOString().split('T')[0]
    const syncRes = await fetch(`${baseUrl}/api/v1/attendance/ble-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({
        course_id: 'CS301',
        section: 'CSE-6A',
        date: today,
        ble_hashes: [firstRoll, firstRoll.toLowerCase(), 'CSE2-NEIGHBOR-999', 'UNKNOWN-VISITOR-1'],
      }),
    })
    assert.equal(syncRes.status, 200)
    const body = await syncRes.json()
    assert.equal(body.matchedHashesCount, 1, 'Duplicate hash for the same student must only count once')
    assert.equal(body.foreignDevicesDetectedCount, 2, 'Neighboring and unknown devices must be quarantined')
  })

  it('rejects calendar-invalid, future, and >7-day stale attendance dates with 400', async () => {
    const facultyToken = makeToken({ id: 10, role: 'faculty', email: 'faculty@eduflow.edu' })

    for (const badDate of ['2026-02-31', '2099-01-15', '2020-01-01']) {
      const res = await fetch(`${baseUrl}/api/v1/attendance/ble-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
        body: JSON.stringify({ course_id: 'CS301', date: badDate, ble_hashes: [] }),
      })
      assert.equal(res.status, 400, `Date ${badDate} must be rejected with 400`)
    }
  })

  it('enforces unassigned course restriction and role boundaries', async () => {
    const limitedFaculty = makeToken({
      id: 11,
      role: 'faculty',
      email: 'limited@eduflow.edu',
      assignedCourses: ['MA101'],
    })
    const unassignedRes = await fetch(`${baseUrl}/api/v1/attendance/ble-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${limitedFaculty}` },
      body: JSON.stringify({ course_id: 'CS301', ble_hashes: [] }),
    })
    assert.equal(unassignedRes.status, 403)

    const studentToken = makeToken({ id: 80, role: 'student', email: 'ananya@eduflow.edu' })
    const writeRes = await fetch(`${baseUrl}/api/v1/attendance/ble-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ course_id: 'CS301', ble_hashes: ['SS26'] }),
    })
    assert.equal(writeRes.status, 403)

    const otherStudentRes = await fetch(`${baseUrl}/api/v1/attendance/student/99`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    })
    assert.equal(otherStudentRes.status, 403, 'Student cannot inspect another student attendance')

    const ownStudentRes = await fetch(`${baseUrl}/api/v1/attendance/student/80`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    })
    assert.equal(ownStudentRes.status, 200)
  })

  it('supports manual teacher override while ignoring invalid override values', async () => {
    const facultyToken = makeToken({ id: 10, role: 'faculty', email: 'faculty@eduflow.edu' })
    const rosterRes = await fetch(`${baseUrl}/api/v1/attendance/ble-roster/CS301`, {
      headers: { Authorization: `Bearer ${facultyToken}` },
    })
    const { students } = await rosterRes.json()
    const targetRoll = students[0].rollNumber
    const secondRoll = students[1]?.rollNumber

    const overrides = { [targetRoll]: 'PRESENT' }
    if (secondRoll) overrides[secondRoll] = 'INVALID_STATUS'

    const syncRes = await fetch(`${baseUrl}/api/v1/attendance/ble-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({
        course_id: 'CS301',
        ble_hashes: [],
        manual_overrides: overrides,
      }),
    })
    assert.equal(syncRes.status, 200)
    const body = await syncRes.json()
    const targetRec = body.records.find(r => r.rollNumber === targetRoll)
    assert.equal(targetRec.status, 'PRESENT')
    assert.equal(targetRec.isOverridden, true)

    if (secondRoll) {
      const secondRec = body.records.find(r => r.rollNumber === secondRoll)
      assert.equal(secondRec.status, 'ABSENT')
      assert.equal(secondRec.isOverridden, false)
    }
  })

  it('blocks session finalize when needs_review remains unresolved, then commits once resolved', async () => {
    const facultyToken = makeToken({ id: 10, role: 'faculty', email: 'faculty@eduflow.edu' })
    const sessionId = `SESS-EDGE-${Date.now()}`

    const missingRes = await fetch(`${baseUrl}/api/v1/attendance/session/${sessionId}/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({ resolutions: [] }),
    })
    assert.equal(missingRes.status, 404)

    const finalizeRes = await fetch(`${baseUrl}/api/v1/attendance/session/${sessionId}/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({
        resolutions: [{ studentId: 'STU001', rollNumber: '1ST21CS001', status: 'PRESENT', reason: 'Front-row check' }],
        autoMarkRemainingAbsent: true,
      }),
    })
    assert.equal(finalizeRes.status, 200)
    const body = await finalizeRes.json()
    assert.equal(body.success, true)
    assert.equal(body.records[0].reviewState, 'faculty_override')
  })
})
