import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import { createApp } from '../../src/app.js'

describe('Integration Edge Cases: Examination & Marks Workflow', () => {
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

  it('rejects negative, over-max, and non-numeric marks with 400', async () => {
    const facultyToken = makeToken({ id: 10, role: 'faculty', email: 'faculty@eduflow.edu' })

    const badPayloads = [
      { subjectCode: 'PHY101', marks: { STU001: { internal: -5, external: 50 } } },
      { subjectCode: 'PHY101', marks: { STU001: { internal: 25, external: 95 } } },
      { subjectCode: 'PHY101', marks: { STU001: { internal: 35, external: 50 } } },
      { subjectCode: 'PHY101', marks: { STU001: 120 } },
      { subjectCode: 'PHY101', marks: { STU001: 'not-a-number' } },
      { subjectCode: '   ', marks: { STU001: 50 } },
    ]

    for (const payload of badPayloads) {
      const res = await fetch(`${baseUrl}/api/academics/marks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
        body: JSON.stringify(payload),
      })
      assert.equal(res.status, 400, `Bad marks payload ${JSON.stringify(payload)} must return 400`)
    }
  })

  it('hides unpublished draft marks from students and reveals after faculty publish', async () => {
    const facultyToken = makeToken({ id: 10, role: 'faculty', email: 'faculty@eduflow.edu' })
    const studentToken = makeToken({ id: 80, role: 'student', email: 'ananya@eduflow.edu' })

    // Save unpublished draft for CHE101
    const saveRes = await fetch(`${baseUrl}/api/academics/marks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({
        subjectCode: 'CHE101',
        published: false,
        marks: { STU001: { internal: 27, external: 63 } },
      }),
    })
    assert.equal(saveRes.status, 200)

    // Student cannot see unpublished draft scores
    const draftStudentRes = await fetch(`${baseUrl}/api/academics/marks?subject=CHE101`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    })
    assert.equal(draftStudentRes.status, 200)
    const draftBody = await draftStudentRes.json()
    assert.equal(draftBody.published, false)
    assert.deepEqual(draftBody.marks, {})

    // Student cannot mutate or publish marks
    const studentWriteRes = await fetch(`${baseUrl}/api/academics/marks/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ subjectCode: 'CHE101' }),
    })
    assert.equal(studentWriteRes.status, 403)

    // Faculty publishes CHE101 marks
    const publishRes = await fetch(`${baseUrl}/api/academics/marks/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({ subjectCode: 'CHE101' }),
    })
    assert.equal(publishRes.status, 200)

    // Student can now view published marks
    const publishedStudentRes = await fetch(`${baseUrl}/api/academics/marks?subject=CHE101`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    })
    assert.equal(publishedStudentRes.status, 200)
    const publishedBody = await publishedStudentRes.json()
    assert.equal(publishedBody.published, true)
    assert.equal(publishedBody.marks.STU001.internal, 27)
  })

  it('validates admin exam creation bounds, date validity, conflicts, and blocks students (403)', async () => {
    const adminToken = makeToken({ id: 1, role: 'admin', email: 'admin@eduflow.edu' })
    const studentToken = makeToken({ id: 80, role: 'student', email: 'ananya@eduflow.edu' })

    const blockedRes = await fetch(`${baseUrl}/api/admin/exams`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    })
    assert.equal(blockedRes.status, 403, 'Student must be blocked from admin exams route')

    for (const badExam of [
      { course: '   ', date: '2026-07-01', maxMarks: 100 },
      { course: 'PHY202', date: '2026-02-31', maxMarks: 100 },
      { course: 'PHY202', date: '2026-07-02', maxMarks: 'abc' },
      { course: 'PHY202', date: '2026-07-02', maxMarks: -10 },
      { course: 'PHY202', date: '2026-07-02', maxMarks: 2500 },
    ]) {
      const badRes = await fetch(`${baseUrl}/api/admin/exams`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify(badExam),
      })
      assert.equal(badRes.status, 400, `Invalid exam payload ${JSON.stringify(badExam)} must return 400`)
    }

    const createRes = await fetch(`${baseUrl}/api/admin/exams`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        course: 'PHY202 Quantum Mechanics',
        date: '2026-07-10',
        hall: 'LH-205',
        maxMarks: 100,
      }),
    })
    assert.equal(createRes.status, 201)
    const { exam } = await createRes.json()

    // Conflict check
    const dupRes = await fetch(`${baseUrl}/api/admin/exams`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        course: 'PHY202 Quantum Mechanics',
        date: '2026-07-10',
        hall: 'LH-205',
        maxMarks: 100,
      }),
    })
    assert.equal(dupRes.status, 409)

    // Delete created exam, then confirm 404 on second delete
    const del1 = await fetch(`${baseUrl}/api/admin/exams/${exam.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(del1.status, 200)

    const del2 = await fetch(`${baseUrl}/api/admin/exams/${exam.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(del2.status, 404)
  })
})
