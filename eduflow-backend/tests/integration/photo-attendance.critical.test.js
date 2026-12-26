import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawnSync } from 'node:child_process'
import jwt from 'jsonwebtoken'
import { createApp } from '../../src/app.js'
import { setPrivacyConsent } from '../../src/services/presence.js'

function buildRealFaceFixtures() {
  const py = `
import base64, json, cv2, numpy as np
from sklearn.datasets import fetch_olivetti_faces

data = fetch_olivetti_faces(shuffle=False, download_if_missing=True)

def to_data_url(bgr):
    ok, buf = cv2.imencode('.jpg', bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
    return 'data:image/jpeg;base64,' + base64.b64encode(buf.tobytes()).decode('ascii')

def face_bgr(idx):
    img = (data.images[idx] * 255).astype(np.uint8)
    bgr = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    return cv2.resize(bgr, (224, 224), interpolation=cv2.INTER_CUBIC)

# Enrollment ID portraits (distinct people 0, 1, 2, 4)
ref_a = to_data_url(face_bgr(0))   # Person 0 - idx 0 (Aarav CSE-6A)
ref_b = to_data_url(face_bgr(10))  # Person 1 - idx 10 (Diya CSE-6A)
ref_c = to_data_url(face_bgr(20))  # Person 2 - idx 20 (Rohan ECE-6A - wrong class!)
ref_e = to_data_url(face_bgr(40))  # Person 4 - idx 40 (Absent CSE-6A)

# Classroom group shot: Person 0 (different expression idx 1!), Person 1 (idx 11),
# Wrong-class Student C (idx 21), Unregistered Visitor D (Person 5 idx 50)
canvas = np.full((340, 1120, 3), 235, dtype=np.uint8)
tiles = [face_bgr(1), face_bgr(11), face_bgr(21), face_bgr(50)]
for i, tile in enumerate(tiles):
    x0 = 40 + i * 265
    canvas[58:282, x0:x0+224] = tile

print(json.dumps({
    'refA': ref_a,
    'refB': ref_b,
    'refC': ref_c,
    'refE': ref_e,
    'classroomPhoto': to_data_url(canvas)
}))
`
  const out = spawnSync('python3', ['-c', py], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  if (out.status !== 0) {
    throw new Error(`Failed building Olivetti fixtures: ${out.stderr}`)
  }
  return JSON.parse(out.stdout)
}

describe('Critical Scenarios: Classroom CV Photo Attendance, Alerts, Delayed CRUD & Retention Lifecycle', () => {
  let server
  let baseUrl
  let fixtures
  const secret = process.env.JWT_SECRET || 'eduflow-secure-secret-key-123'

  before(async () => {
    fixtures = buildRealFaceFixtures()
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

  it('scans full-classroom photo via YuNet+SFace, marks enrolled students, alerts wrong-class & unknown faces, syncs student portal, enforces delayed CRUD and 90-day / semester erasure', async () => {
    const facultyToken = makeToken({ id: 20, role: 'faculty', email: 'faculty.cv@eduflow.edu', name: 'Dr. Ananya Sen' })
    const studentAToken = makeToken({ id: 'CV_STU_A', role: 'student', rollNumber: '22CV001', email: 'a@eduflow.edu' })
    const studentEToken = makeToken({ id: 'CV_STU_E', role: 'student', rollNumber: '22CV005', email: 'e@eduflow.edu' })

    // Configure DPDP consent: A, B, C, E consented; F opted out
    for (const sid of ['CV_STU_A', 'CV_STU_B', 'CV_STU_C', 'CV_STU_E']) {
      setPrivacyConsent({ studentId: sid, consented: true })
    }
    setPrivacyConsent({ studentId: 'CV_STU_F', consented: false, optOutReason: 'Prefer manual attendance' })

    const rosterOverrides = [
      { id: 'CV_STU_A', roll: '22CV001', name: 'Aarav CSE', section: 'CSE-6A', photoUrl: fixtures.refA },
      { id: 'CV_STU_B', roll: '22CV002', name: 'Diya CSE', section: 'CSE-6A', photoUrl: fixtures.refB },
      { id: 'CV_STU_E', roll: '22CV005', name: 'Ishaan Absent', section: 'CSE-6A', photoUrl: fixtures.refE },
      { id: 'CV_STU_F', roll: '22CV006', name: 'Meera OptOut', section: 'CSE-6A', photoUrl: fixtures.refA },
    ]
    const galleryOverrides = [
      ...rosterOverrides,
      { id: 'CV_STU_C', roll: '22EC099', name: 'Rohan WrongSec', section: 'ECE-6A', photoUrl: fixtures.refC },
    ]

    const today = new Date().toISOString().split('T')[0]
    const scanRes = await fetch(`${baseUrl}/api/v1/attendance/photo-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({
        classroomImage: fixtures.classroomPhoto,
        courseCode: 'CS301',
        courseName: 'Operating Systems',
        section: 'CSE-6A',
        periodLabel: 'Period 2: 10:00 - 11:00 AM',
        sessionDate: today,
        semesterCode: '2026-EVEN',
        retentionDays: 90,
        rosterOverrides,
        galleryOverrides,
      }),
    })

    assert.equal(scanRes.status, 201)
    const { session } = await scanRes.json()
    assert.equal(session.engine, 'OpenCV-YuNet-SFace-Hungarian')
    assert.equal(session.detectedFacesCount, 4, 'All 4 faces in classroom group shot must be detected')
    assert.equal(session.matchedCount, 2, 'Enrolled consented present students A and B must match')
    assert.equal(session.consentExcludedCount, 1, 'Opted-out student F must be excluded cleanly')
    assert.equal(session.unknownPersonCount, 2, 'Wrong-class C and unregistered outsider D must raise faculty alerts')
    assert.equal(session.status, 'REQUIRES_ALERT_REVIEW')

    const recA = session.records.find(r => r.rollNumber === '22CV001')
    const recB = session.records.find(r => r.rollNumber === '22CV002')
    const recE = session.records.find(r => r.rollNumber === '22CV005')
    const recF = session.records.find(r => r.rollNumber === '22CV006')
    assert.equal(recA.status, 'PRESENT')
    assert.ok(recA.matchConfidence >= 0.363)
    assert.equal(recB.status, 'PRESENT')
    assert.equal(recE.status, 'ABSENT')
    assert.equal(recF.consentExcluded, true)

    const wrongClassAlert = session.nonClassAlerts.find(a => a.classification === 'WRONG_CLASS_STUDENT')
    const outsiderAlert = session.nonClassAlerts.find(a => a.classification === 'UNREGISTERED_PERSON')
    assert.ok(wrongClassAlert, 'Must flag student belonging to ECE-6A')
    assert.equal(wrongClassAlert.matchedRoll, '22EC099')
    assert.equal(wrongClassAlert.matchedSection, 'ECE-6A')
    assert.ok(wrongClassAlert.cropDataUrl.startsWith('data:image/jpeg;base64,'))
    assert.ok(outsiderAlert, 'Must flag unregistered visitor')

    // 2. Period & attendance visible immediately in Student Portal API
    const portalARes = await fetch(`${baseUrl}/api/v1/attendance/student/CV_STU_A`, {
      headers: { Authorization: `Bearer ${studentAToken}` },
    })
    assert.equal(portalARes.status, 200)
    const portalABody = await portalARes.json()
    assert.ok(portalABody.periodRecords.length >= 1)
    assert.equal(portalABody.periodRecords[0].period, 'Period 2: 10:00 - 11:00 AM')
    assert.equal(portalABody.periodRecords[0].courseCode, 'CS301')
    assert.equal(portalABody.periodRecords[0].status, 'PRESENT')

    // Student E cannot read Student A period records
    const crossPortalRes = await fetch(`${baseUrl}/api/v1/attendance/student/CV_STU_A`, {
      headers: { Authorization: `Bearer ${studentEToken}` },
    })
    assert.equal(crossPortalRes.status, 403)

    // 3. Teacher Delayed Update CRUD: requires reason, blocks invalid status, records auditTrail
    const missingReasonRes = await fetch(`${baseUrl}/api/v1/attendance/photo-session/${session.sessionId}/records/22CV005`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({ status: 'PRESENT', reason: '' }),
    })
    assert.equal(missingReasonRes.status, 400)

    const delayedTwoHoursLater = new Date(new Date(session.capturedAt).getTime() + 2 * 3600000).toISOString()
    const updateRes = await fetch(`${baseUrl}/api/v1/attendance/photo-session/${session.sessionId}/records/22CV005`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({
        status: 'PRESENT',
        reason: 'Delayed verification: medical pass submitted 2h after lecture',
        simulatedNow: delayedTwoHoursLater,
      }),
    })
    assert.equal(updateRes.status, 200)
    const updateBody = await updateRes.json()
    assert.equal(updateBody.record.status, 'PRESENT')
    assert.equal(updateBody.record.source, 'FACULTY_OVERRIDE')
    assert.equal(updateBody.auditEntry.previousStatus, 'ABSENT')
    assert.equal(updateBody.auditEntry.hoursAfterCapture, 2)

    // Verify Student E period portal immediately reflects updated status
    const portalERes = await fetch(`${baseUrl}/api/v1/attendance/student/CV_STU_E`, {
      headers: { Authorization: `Bearer ${studentEToken}` },
    })
    assert.equal((await portalERes.json()).periodRecords[0].status, 'PRESENT')

    // Delayed update past 7-day correction window must reject cleanly with 400
    const nineDaysLater = new Date(new Date(session.capturedAt).getTime() + 9 * 86400000).toISOString()
    const expiredEditRes = await fetch(`${baseUrl}/api/v1/attendance/photo-session/${session.sessionId}/records/22CV005`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({ status: 'ABSENT', reason: 'Late edit', simulatedNow: nineDaysLater }),
    })
    assert.equal(expiredEditRes.status, 400)

    // Resolve both non-class alerts -> session transitions to COMMITTED
    for (const alert of session.nonClassAlerts) {
      const resolveRes = await fetch(
        `${baseUrl}/api/v1/attendance/photo-session/${session.sessionId}/alerts/${alert.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
          body: JSON.stringify({
            resolutionStatus: alert.classification === 'WRONG_CLASS_STUDENT' ? 'ESCALATED_SECURITY' : 'DISMISSED_VISITOR',
            note: 'Reviewed by faculty',
          }),
        }
      )
      assert.equal(resolveRes.status, 200)
    }
    const afterAlerts = await (await fetch(`${baseUrl}/api/v1/attendance/photo-session/${session.sessionId}`, {
      headers: { Authorization: `Bearer ${facultyToken}` },
    })).json()
    assert.equal(afterAlerts.session.status, 'COMMITTED')

    // 4. Retention Lifecycle: still stored at +89 days; purged at +91 days while preserving period attendance
    const day89 = new Date(new Date(session.capturedAt).getTime() + 89 * 86400000).toISOString()
    const sweep89 = await (await fetch(`${baseUrl}/api/v1/attendance/photo-retention/purge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({ asOfDate: day89 }),
    })).json()
    assert.equal(sweep89.purgedCount, 0)

    const day91 = new Date(new Date(session.capturedAt).getTime() + 91 * 86400000).toISOString()
    const sweep91 = await (await fetch(`${baseUrl}/api/v1/attendance/photo-retention/purge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({ asOfDate: day91 }),
    })).json()
    assert.ok(sweep91.purgedCount >= 1)
    assert.ok(sweep91.purgedSessionIds.includes(session.sessionId))

    const purgedSessionRes = await (await fetch(`${baseUrl}/api/v1/attendance/photo-session/${session.sessionId}`, {
      headers: { Authorization: `Bearer ${facultyToken}` },
    })).json()
    assert.equal(purgedSessionRes.session.imageErased, true)
    assert.equal(purgedSessionRes.session.imageDataUrl, null)
    assert.equal(purgedSessionRes.session.erasureReason, 'RETENTION_90_DAYS_EXPIRED')
    assert.equal(purgedSessionRes.session.nonClassAlerts[0].cropDataUrl, null)

    // Student period attendance ledger stays intact after photo erasure
    const portalAfterErase = await (await fetch(`${baseUrl}/api/v1/attendance/student/CV_STU_A`, {
      headers: { Authorization: `Bearer ${studentAToken}` },
    })).json()
    assert.equal(portalAfterErase.periodRecords[0].status, 'PRESENT')
    assert.equal(portalAfterErase.periodRecords[0].imageErased, true)
  })

  it('supports end-of-semester immediate photo erasure, session DELETE CRUD, and blocks unauthorized/malformed requests', async () => {
    const facultyToken = makeToken({ id: 20, role: 'faculty', email: 'faculty.cv@eduflow.edu' })
    const studentToken = makeToken({ id: 'CV_STU_A', role: 'student', rollNumber: '22CV001' })

    // Students are strictly blocked from CV photo scan & CRUD
    const studentScan = await fetch(`${baseUrl}/api/v1/attendance/photo-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ classroomImage: fixtures.classroomPhoto }),
    })
    assert.equal(studentScan.status, 403)

    // Rejects unsafe SVG or future date
    for (const badBody of [
      { classroomImage: 'data:image/svg+xml;base64,PHN2Zz4=' },
      { classroomImage: fixtures.classroomPhoto, sessionDate: '2099-05-01' },
      { classroomImage: 'javascript:alert(1)' },
    ]) {
      const res = await fetch(`${baseUrl}/api/v1/attendance/photo-scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
        body: JSON.stringify(badBody),
      })
      assert.equal(res.status, 400)
    }

    // Create fresh session for semester-end purge + DELETE CRUD check
    const createRes = await fetch(`${baseUrl}/api/v1/attendance/photo-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({
        classroomImage: fixtures.classroomPhoto,
        courseCode: 'CS304',
        section: 'CSE-6A',
        periodLabel: 'Period 4: 02:00 - 03:00 PM',
        semesterCode: 'SEM-FALL-2026',
        rosterOverrides: [{ id: 'CV_STU_A', roll: '22CV001', name: 'Aarav CSE', section: 'CSE-6A', photoUrl: fixtures.refA, dpdpConsent: true }],
        galleryOverrides: [],
      }),
    })
    assert.equal(createRes.status, 201)
    const { session } = await createRes.json()

    // Semester completion immediately erases photo before 90 days
    const semPurge = await (await fetch(`${baseUrl}/api/v1/attendance/photo-retention/purge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: JSON.stringify({ semesterComplete: true, semesterCode: 'SEM-FALL-2026' }),
    })).json()
    assert.ok(semPurge.purgedSessionIds.includes(session.sessionId))

    const fetched = await (await fetch(`${baseUrl}/api/v1/attendance/photo-session/${session.sessionId}`, {
      headers: { Authorization: `Bearer ${facultyToken}` },
    })).json()
    assert.equal(fetched.session.imageErased, true)
    assert.match(fetched.session.erasureReason, /END_OF_SEMESTER_ERASURE/)

    // Teacher deletes session cleanly
    const delRes = await fetch(`${baseUrl}/api/v1/attendance/photo-session/${session.sessionId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${facultyToken}` },
    })
    assert.equal(delRes.status, 200)

    const delMissing = await fetch(`${baseUrl}/api/v1/attendance/photo-session/${session.sessionId}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${facultyToken}` },
    })
    assert.equal(delMissing.status, 404)
  })

  it('connects real login + faculty roster photo enrollment + classroom photo scan + student portal period display end-to-end', async () => {
    const facultyLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'faculty@eduflow.edu', password: 'Demo@2026' }),
    })
    assert.equal(facultyLogin.status, 200)
    const { token: facultyJwt } = await facultyLogin.json()

    // Faculty attaches real face ID photo to Ananya Sharma (SS26 / student@eduflow.edu) in Student Management
    const photoUpdate = await fetch(`${baseUrl}/api/admin/students/STU000/photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyJwt}` },
      body: JSON.stringify({ photoUrl: fixtures.refA }),
    })
    assert.equal(photoUpdate.status, 200)
    await fetch(`${baseUrl}/api/admin/students/STU000`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyJwt}` },
      body: JSON.stringify({ dpdpConsent: true }),
    })

    // Faculty captures classroom photo containing Aarav Sharma
    const scanRes = await fetch(`${baseUrl}/api/v1/attendance/photo-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyJwt}` },
      body: JSON.stringify({
        classroomImage: fixtures.classroomPhoto,
        courseCode: 'CS301',
        section: 'CSE-6A',
        periodLabel: 'Period 1: 09:00 - 10:00 AM',
      }),
    })
    assert.equal(scanRes.status, 201)

    // Real Student (student@eduflow.edu) logs in and checks Student Portal attendance endpoint
    const studentLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'student@eduflow.edu', password: 'Demo@2026' }),
    })
    assert.equal(studentLogin.status, 200)
    const { token: studentJwt, user: studentUser } = await studentLogin.json()

    const portalRes = await fetch(`${baseUrl}/api/v1/attendance/student/${studentUser.id}`, {
      headers: { Authorization: `Bearer ${studentJwt}` },
    })
    assert.equal(portalRes.status, 200)
    const portalData = await portalRes.json()
    assert.ok(portalData.periodRecords.length >= 1, 'Logged-in student must immediately see live CV period attendance')
    assert.equal(portalData.periodRecords[0].period, 'Period 1: 09:00 - 10:00 AM')
    assert.equal(portalData.periodRecords[0].status, 'PRESENT')
  })
})
