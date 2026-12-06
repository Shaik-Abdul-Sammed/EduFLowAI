import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import { createApp } from '../../src/app.js'

describe('Integration Edge Cases: Student Management, Faculty CRUD, Photos & Bulk Import', () => {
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

  it('allows faculty full CRUD and non-biometric student ID photo updates while blocking students (403)', async () => {
    const facultyToken = makeToken({ id: 20, role: 'faculty', email: 'faculty@eduflow.edu' })
    const studentToken = makeToken({ id: 80, role: 'student', email: 'student@eduflow.edu' })

    const blockedRes = await fetch(`${baseUrl}/api/admin/students`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    })
    assert.equal(blockedRes.status, 403, 'Students must not access student roster management')

    // Valid tiny 1x1 PNG base64 photo (standard non-biometric student ID avatar)
    const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    const createRes = await fetch(`${baseUrl}/api/admin/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({
        name: 'Meera Nair',
        roll: '00123',
        stream: 'CSE',
        section: 'CSE-A',
        year: 2,
        phone: '9876543219',
        photoUrl: samplePng,
      }),
    })
    assert.equal(createRes.status, 201)
    const created = await createRes.json()
    assert.equal(created.student.roll, '00123', 'Leading zeros in roll numbers must be preserved verbatim')
    assert.equal(created.student.photoUrl, samplePng)

    // Faculty updates student name and section via PUT
    const putRes = await fetch(`${baseUrl}/api/admin/students/${created.student.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({
        name: 'Meera K Nair',
        section: 'CSE-B',
        photoUrl: 'https://example.edu/id-cards/00123.jpg',
      }),
    })
    assert.equal(putRes.status, 200)
    const updated = await putRes.json()
    assert.equal(updated.student.name, 'Meera K Nair')
    assert.equal(updated.student.section, 'CSE-B')
    assert.equal(updated.student.photoUrl, 'https://example.edu/id-cards/00123.jpg')

    // Faculty uploads/clears photo via dedicated /photo endpoint
    const photoClearRes = await fetch(`${baseUrl}/api/admin/students/${created.student.id}/photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({ photoUrl: '' }),
    })
    assert.equal(photoClearRes.status, 200)
    assert.equal((await photoClearRes.json()).student.photoUrl, '')

    // Faculty soft-deletes student and preserves deletedBy audit metadata
    const delRes = await fetch(`${baseUrl}/api/admin/students/${created.student.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${facultyToken}` },
    })
    assert.equal(delRes.status, 200)
    const delBody = await delRes.json()
    assert.equal(delBody.removed.status, 'Dismissed')
    assert.equal(delBody.removed.deletedBy, 'faculty@eduflow.edu')

    // Dismissed student excluded from default active list
    const listAfter = await fetch(`${baseUrl}/api/admin/students?search=00123`, {
      headers: { Authorization: `Bearer ${facultyToken}` },
    })
    assert.equal((await listAfter.json()).data.length, 0)
  })

  it('rejects XSS/SVG/javascript photo URLs, invalid phones, duplicate rolls (409), and handles adversarial searches safely', async () => {
    const facultyToken = makeToken({ id: 20, role: 'faculty', email: 'faculty@eduflow.edu' })

    const badPhotos = [
      'javascript:alert(1)',
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'https://example.edu/<script>.png',
    ]
    for (const photoUrl of badPhotos) {
      const res = await fetch(`${baseUrl}/api/admin/students`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
        body: JSON.stringify({
          name: 'Safe Student',
          roll: `SEC-TEST-${Math.random()}`,
          phone: '9876543210',
          photoUrl,
        }),
      })
      assert.equal(res.status, 400, `Unsafe photoUrl "${photoUrl}" must be rejected`)
    }

    // Duplicate roll -> 409
    const dupRes = await fetch(`${baseUrl}/api/admin/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({
        name: 'Duplicate Roll',
        roll: '1ST21CS001',
        phone: '9876543210',
      }),
    })
    assert.equal(dupRes.status, 409)

    // SQL injection & 500-char search string returns 200 empty array safely
    for (const q of ["' OR 1=1 --", 'A'.repeat(500)]) {
      const sRes = await fetch(`${baseUrl}/api/admin/students?search=${encodeURIComponent(q)}`, {
        headers: { Authorization: `Bearer ${facultyToken}` },
      })
      assert.equal(sRes.status, 200)
      const sBody = await sRes.json()
      assert.deepEqual(sBody.data, [])
    }
  })

  it('processes 500-row bulk student import under 5s and reports calendar-invalid DOB & duplicate rows via inserted/failed', async () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({
      rollNumber: String(i + 1).padStart(5, '0'),
      name: `Batch Student ${i + 1}`,
      dob: '2004-05-15',
      department: 'CSE',
      email: `batch${i + 1}@eduflow.edu`,
    }))
    // Append invalid calendar DOB row (31/02/2026) and duplicate roll row
    rows.push({ rollNumber: '00999', name: 'Bad Date', dob: '31/02/2026', department: 'CSE' })
    rows.push({ rollNumber: '00001', name: 'Dup Roll', dob: '2004-05-15', department: 'CSE' })

    const startMs = Date.now()
    const res = await fetch(`${baseUrl}/api/v1/auth/bulk-student-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ students: rows, institutionId: 1 }),
    })
    const elapsedMs = Date.now() - startMs

    assert.equal(res.status, 201)
    assert.ok(elapsedMs < 5000, `Expected 500-row import < 5s, took ${elapsedMs}ms`)
    const body = await res.json()
    assert.equal(body.inserted, 500)
    assert.equal(body.failed, 2)
    assert.equal(body.totalProcessed, 500)
    assert.equal(body.errors.length, 2)
  })
})
