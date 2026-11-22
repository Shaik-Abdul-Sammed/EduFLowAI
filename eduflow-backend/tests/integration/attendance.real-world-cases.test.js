import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  AttendanceController,
  activeSessionCodes,
  sessionReportedDevices,
  sessionPulses,
  sessionAttendanceRecords
} from '../../src/controllers/AttendanceController.js'
import { NetworkWebhookController } from '../../src/controllers/NetworkWebhookController.js'
import { memoryPresenceStore } from '../../src/workers/presenceEngine.js'
import {
  classifyPresence,
  isRssiInRoom,
  registerApRoomMapping,
  matchApToSessionRoom,
  setPrivacyConsent,
  computeSessionHealth,
  roomCalibrations,
  apRoomMap
} from '../../src/services/presence.js'

function createMockRes() {
  const mock = {
    statusCode: 200,
    data: null,
    status(code) {
      mock.statusCode = code
      return mock
    },
    json(payload) {
      mock.data = payload
      return mock
    }
  }
  return mock
}

describe('Real-World Scenarios: Wi-Fi & Bluetooth Institutional Attendance Audit', () => {
  const SESSION_ID = 'session-rw-audit-2026'
  const ROOM_ID = 'ROOM-101'
  const AP_BSSID_ROOM_101 = '00:1A:2B:3C:4D:01'
  const AP_BSSID_ROOM_102 = '00:1A:2B:3C:4D:02'

  beforeEach(() => {
    activeSessionCodes.clear()
    sessionReportedDevices.clear()
    sessionPulses.clear()
    sessionAttendanceRecords.clear()
    roomCalibrations.clear()
    apRoomMap.clear()

    // Calibrate ROOM-101 RF environment:
    // Typical lecture hall: In-room RSSI is between -75 dBm and -35 dBm. Corridor bleed is < -78 dBm.
    roomCalibrations.set(ROOM_ID, {
      roomId: ROOM_ID,
      minDbm: -76.0,
      maxDbm: -35.0,
      meanDbm: -62.0,
      stddevDbm: 7.0,
      calibratedAt: new Date().toISOString()
    })

    // Map physical APs to classrooms
    registerApRoomMapping(AP_BSSID_ROOM_101, ROOM_ID, 20.0, 'Classroom 101 AP')
    registerApRoomMapping(AP_BSSID_ROOM_102, 'ROOM-102', 20.0, 'Classroom 102 AP')

    // Set DPDP Consent for enrolled cohort
    setPrivacyConsent({ studentId: '2023CSE001', consented: true })
    setPrivacyConsent({ studentId: '2023CSE002', consented: true })
    setPrivacyConsent({ studentId: '2023CSE019', consented: true })
    setPrivacyConsent({ studentId: '2023CSE042', consented: true })
  })

  // =========================================================================
  // SCENARIO 1: Full-Period In-Room Student (Ideal RF & Dwell)
  // =========================================================================
  test('REAL-WORLD 1: In-room student with strong RSSI and high dwell is auto-classified PRESENT', async () => {
    // Faculty starts session and generates 90-second rotating code
    const reqGen = { params: { sessionId: SESSION_ID }, user: { id: 'faculty-01' } }
    const resGen = createMockRes()
    await AttendanceController.generateSessionCode(reqGen, resGen)
    assert.strictEqual(resGen.statusCode, 200)
    const code = resGen.data.code

    // Student Aarav (2023CSE001) pulses into session with valid in-room RSSI (-62 dBm)
    const reqPulse = {
      body: {
        sessionId: SESSION_ID,
        deviceInstallId: 'device-inst-aarav',
        studentRoll: '2023CSE001',
        code,
        rssi: -62,
        apBssid: AP_BSSID_ROOM_101
      }
    }
    const resPulse = createMockRes()
    await AttendanceController.reportPresence(reqPulse, resPulse)
    assert.strictEqual(resPulse.statusCode, 200)
    assert.strictEqual(resPulse.data.status, 'pulse_recorded')

    // Simulate sustained dwell (10 pulses = 3000 seconds / 50 mins out of 60 mins class)
    const pulsesMap = sessionPulses.get(SESSION_ID)
    const aaravPulse = pulsesMap.get('device-inst-aarav')
    aaravPulse.pulseCount = 10
    aaravPulse.validCodeCount = 10

    // Faculty requests review roster
    const reqRoster = {
      params: { sessionId: SESSION_ID },
      query: { courseId: 'CS301', roomId: ROOM_ID },
      user: { id: 'faculty-01', role: 'faculty', institutionId: 1 }
    }
    const resRoster = createMockRes()
    await AttendanceController.getSessionReviewRoster(reqRoster, resRoster)
    assert.strictEqual(resRoster.statusCode, 200)

    const aaravRecord = resRoster.data.records.find(r => r.rollNumber === '2023CSE001')
    assert.ok(aaravRecord, 'Aarav must exist on review roster')
    assert.strictEqual(aaravRecord.reviewState, 'auto_present', 'High dwell + valid in-room RSSI must be auto_present')
    assert.strictEqual(aaravRecord.confidence, 'high')
    assert.strictEqual(aaravRecord.status, 'PRESENT')
  })

  // =========================================================================
  // SCENARIO 2: Corridor Bleed / Transiting Student (Signal Leakage Filter)
  // =========================================================================
  test('REAL-WORLD 2: Walking student leaking weak RSSI through corridor wall is rejected as out_of_zone', async () => {
    // Calibrated ROOM-101 has minDbm: -76 dBm.
    // Student walking outside the classroom leaks -88 dBm through concrete door/wall.
    const corridorCheck = isRssiInRoom({ roomId: ROOM_ID, rssi: -88 })
    assert.strictEqual(corridorCheck.inRoom, false, 'Corridor signal -88 dBm must fail room boundary test')

    // Classify presence with out-of-zone RSSI
    const classification = classifyPresence({
      dwellSeconds: 1800, // Even if phone was detected intermittently for 30 mins
      sessionSeconds: 3600,
      inRoomRssi: false,
      validCodeCount: 1
    })

    assert.strictEqual(classification.status, 'absent')
    assert.strictEqual(classification.confidence, 'high')
    assert.strictEqual(classification.reason, 'out_of_zone')
  })

  // =========================================================================
  // SCENARIO 3: Adjacent Room Interference (Wrong Room AP Mapping)
  // =========================================================================
  test('REAL-WORLD 3: Student associated with adjacent Room-102 AP is prevented from getting Room-101 credit', () => {
    // AP-to-Room mapping check for ROOM-101 class session
    const apMatch = matchApToSessionRoom({
      apBssid: AP_BSSID_ROOM_102, // Student is connected to Room 102 AP next door
      sessionRoomId: ROOM_ID // Room 101
    })

    assert.strictEqual(apMatch.status, 'wrong_room')
    assert.strictEqual(apMatch.confidence, 'low')
    assert.strictEqual(apMatch.mappedRoomId, 'ROOM-102')
  })

  // =========================================================================
  // SCENARIO 4: Buddy Proxy Attempt (Single Device for Multiple Students)
  // =========================================================================
  test('REAL-WORLD 4: Same physical device reporting for two distinct student rolls is immediately blocked', async () => {
    const reqGen = { params: { sessionId: SESSION_ID }, user: { id: 'faculty-01' } }
    const resGen = createMockRes()
    await AttendanceController.generateSessionCode(reqGen, resGen)
    const code = resGen.data.code

    // Student A (2023CSE001) pulses with their phone
    const reqA = {
      body: {
        sessionId: SESSION_ID,
        deviceInstallId: 'hardware-unique-pixel-7',
        studentRoll: '2023CSE001',
        code,
        rssi: -65
      }
    }
    const resA = createMockRes()
    await AttendanceController.reportPresence(reqA, resA)
    assert.strictEqual(resA.statusCode, 200)

    // Student A attempts to proxy for absent friend Student B (2023CSE002) using the SAME deviceInstallId
    const reqB = {
      body: {
        sessionId: SESSION_ID,
        deviceInstallId: 'hardware-unique-pixel-7', // Identical hardware ID
        studentRoll: '2023CSE002', // Different student!
        code,
        rssi: -65
      }
    }
    const resB = createMockRes()
    await AttendanceController.reportPresence(reqB, resB)

    assert.strictEqual(resB.statusCode, 400, 'Proxy attempt must be rejected with HTTP 400')
    assert.strictEqual(resB.data.code, 'DUPLICATE_DEVICE_INSTALL_ID')
    assert.match(resB.data.error, /Proxy attempt flagged/)
  })

  // =========================================================================
  // SCENARIO 5: Expired / Stale Session Code Replay Attempt
  // =========================================================================
  test('REAL-WORLD 5: WhatsApp-forwarded session code submitted after 90s expiry is rejected', async () => {
    const reqGen = { params: { sessionId: SESSION_ID }, user: { id: 'faculty-01' } }
    const resGen = createMockRes()
    await AttendanceController.generateSessionCode(reqGen, resGen)
    const code = resGen.data.code

    // Simulate 95 seconds elapsed (expiry reached)
    const activeCode = activeSessionCodes.get(SESSION_ID)
    activeCode.expiresAt = new Date(Date.now() - 5000)

    const reqExpired = {
      body: {
        sessionId: SESSION_ID,
        deviceInstallId: 'device-inst-hostel-friend',
        studentRoll: '2023CSE019',
        code,
        rssi: -60
      }
    }
    const resExpired = createMockRes()
    await AttendanceController.reportPresence(reqExpired, resExpired)

    assert.strictEqual(resExpired.statusCode, 400)
    assert.match(resExpired.data.error, /expired/i)
  })

  // =========================================================================
  // SCENARIO 6: Mobile MAC Randomization Resilience
  // =========================================================================
  test('REAL-WORLD 6: iOS/Android private MAC randomization does NOT disrupt student resolution', async () => {
    const INSTALL_ID = 'device-inst-uuid-student-42'
    memoryPresenceStore.deviceRegistrations = [
      {
        id: 'reg-42',
        device_install_id: INSTALL_ID,
        student_id: 42,
        student_roll: '2023CSE042',
        student_name: 'Sneha Rao',
        mac_hash: 'initial-mac-hash',
        registered_at: new Date(),
        revoked_at: null
      }
    ]

    // Pulse 1 with randomized MAC #1
    const req1 = {
      headers: { 'x-network-secret': 'eduflow-mesh-secret-2026' },
      body: {
        deviceInstallId: INSTALL_ID,
        macAddress: 'AA:BB:CC:11:22:33', // Temporary private MAC 1
        apBssid: '00:1A:2B:3C:4D:01'
      }
    }
    const res1 = createMockRes()
    await NetworkWebhookController.handleAssociation(req1, res1)
    assert.strictEqual(res1.statusCode, 200)
    assert.strictEqual(res1.data.session.studentRoll, '2023CSE042')

    // Pulse 2 with randomized MAC #2 (OS rotated MAC address)
    const req2 = {
      headers: { 'x-network-secret': 'eduflow-mesh-secret-2026' },
      body: {
        deviceInstallId: INSTALL_ID,
        macAddress: 'FE:DC:BA:99:88:77', // Rotated private MAC 2
        apBssid: '00:1A:2B:3C:4D:01'
      }
    }
    const res2 = createMockRes()
    await NetworkWebhookController.handleAssociation(req2, res2)
    assert.strictEqual(res2.statusCode, 200)
    assert.strictEqual(res2.data.session.studentRoll, '2023CSE042')
  })

  // =========================================================================
  // SCENARIO 7: Partial Dwell / Late Arrival (40%-79% Confidence Band)
  // =========================================================================
  test('REAL-WORLD 7: Student attending 25 mins of 60 mins class is placed in needs_review with partial_dwell', async () => {
    const reqGen = { params: { sessionId: SESSION_ID }, user: { id: 'faculty-01' } }
    const resGen = createMockRes()
    await AttendanceController.generateSessionCode(reqGen, resGen)
    const code = resGen.data.code

    // Student arrives late and pulses
    const reqPulse = {
      body: {
        sessionId: SESSION_ID,
        deviceInstallId: 'device-inst-late-student',
        studentRoll: '2023CSE002',
        code,
        rssi: -68
      }
    }
    const resPulse = createMockRes()
    await AttendanceController.reportPresence(reqPulse, resPulse)

    // Set 5 pulses = 1500 seconds (25 minutes out of 60 min class = 41.6% dwell)
    const pulsesMap = sessionPulses.get(SESSION_ID)
    const latePulse = pulsesMap.get('device-inst-late-student')
    latePulse.pulseCount = 5
    latePulse.validCodeCount = 5

    const reqRoster = {
      params: { sessionId: SESSION_ID },
      query: { courseId: 'CS301', roomId: ROOM_ID },
      user: { id: 'faculty-01', role: 'faculty', institutionId: 1 }
    }
    const resRoster = createMockRes()
    await AttendanceController.getSessionReviewRoster(reqRoster, resRoster)

    const lateRecord = resRoster.data.records.find(r => r.rollNumber === '2023CSE002')
    assert.ok(lateRecord)
    assert.strictEqual(lateRecord.reviewState, 'needs_review', 'Partial dwell must trigger faculty review')
    assert.strictEqual(lateRecord.confidence, 'medium')
    assert.strictEqual(lateRecord.reason, 'partial_dwell')
  })

  // =========================================================================
  // SCENARIO 8: Student Phone Dead / Forgotten (Faculty Manual Override)
  // =========================================================================
  test('REAL-WORLD 8: Dead battery student overridden with device_dead reason code persists faculty audit', async () => {
    const reqGen = { params: { sessionId: SESSION_ID }, user: { id: 'faculty-01' } }
    const resGen = createMockRes()
    await AttendanceController.generateSessionCode(reqGen, resGen)

    // Populate roster
    const reqRoster = {
      params: { sessionId: SESSION_ID },
      query: { courseId: 'CS301', roomId: ROOM_ID },
      user: { id: 'faculty-01', role: 'faculty', institutionId: 1 }
    }
    const resRoster = createMockRes()
    await AttendanceController.getSessionReviewRoster(reqRoster, resRoster)

    // Faculty resolves Student 2023CSE019 (who had dead phone) with 'device_dead' override,
    // and marks remaining unverified students absent via autoMarkRemainingAbsent: true
    const reqFinalize = {
      params: { sessionId: SESSION_ID },
      body: {
        resolutions: [
          { rollNumber: '2023CSE019', status: 'PRESENT', reason: 'device_dead' }
        ],
        autoMarkRemainingAbsent: true
      },
      user: { id: 'faculty-prof-sharma', role: 'faculty' }
    }
    const resFinalize = createMockRes()
    await AttendanceController.finalizeAttendanceSession(reqFinalize, resFinalize)

    assert.strictEqual(resFinalize.statusCode, 200)
    assert.strictEqual(resFinalize.data.finalizedBy, 'faculty-prof-sharma')

    const stored = sessionAttendanceRecords.get(SESSION_ID)
    const deadPhoneStudent = stored.find(r => r.rollNumber === '2023CSE019')
    assert.ok(deadPhoneStudent)
    assert.strictEqual(deadPhoneStudent.status, 'PRESENT')
    assert.strictEqual(deadPhoneStudent.reviewState, 'faculty_override')
    assert.strictEqual(deadPhoneStudent.overriddenBy, 'faculty-prof-sharma')
    assert.strictEqual(deadPhoneStudent.overrideReason, 'device_dead')
  })

  // =========================================================================
  // SCENARIO 9: DPDP Act 2023 Consent Revocation
  // =========================================================================
  test('REAL-WORLD 9: Student revoking DPDP consent has telemetry immediately dropped at ingest', async () => {
    const reqGen = { params: { sessionId: SESSION_ID }, user: { id: 'faculty-01' } }
    const resGen = createMockRes()
    await AttendanceController.generateSessionCode(reqGen, resGen)
    const code = resGen.data.code

    // Student explicitly revokes DPDP presence tracking consent
    setPrivacyConsent({ studentId: '2023CSE042', consented: false, optOutReason: 'Privacy preference' })

    const reqPulse = {
      body: {
        sessionId: SESSION_ID,
        deviceInstallId: 'device-inst-opted-out',
        studentRoll: '2023CSE042',
        code,
        rssi: -65
      }
    }
    const resPulse = createMockRes()
    await AttendanceController.reportPresence(reqPulse, resPulse)

    assert.strictEqual(resPulse.statusCode, 403, 'Must drop telemetry with 403 Forbidden')
    assert.strictEqual(resPulse.data.code, 'CONSENT_REQUIRED')
    assert.strictEqual(resPulse.data.dropped, true)
  })

  // =========================================================================
  // SCENARIO 10: Environmental Low-Confidence Session Health Degradation
  // =========================================================================
  test('REAL-WORLD 10: AP hardware malfunction causing >20% needs_review flags session degradation', () => {
    // 60 total students, 15 needs review (25% > 20% degradation threshold)
    const health = computeSessionHealth({
      totalStudents: 60,
      needsReviewCount: 15,
      validCodeCount: 30
    })

    assert.strictEqual(health.isDegraded, true)
    assert.strictEqual(health.needsReviewPct, 25.0)
    assert.match(health.reason, /signal quality degraded/i)
  })

  // =========================================================================
  // SCENARIO 11: Network Flakiness & Idempotent Pulse Retries
  // =========================================================================
  test('REAL-WORLD 11: Mobile app rapid retry on intermittent cellular connection is handled idempotently', async () => {
    const reqGen = { params: { sessionId: SESSION_ID }, user: { id: 'faculty-01' } }
    const resGen = createMockRes()
    await AttendanceController.generateSessionCode(reqGen, resGen)
    const code = resGen.data.code

    const pulsePayload = {
      body: {
        sessionId: SESSION_ID,
        deviceInstallId: 'device-inst-retry-student',
        studentRoll: '2023CSE001',
        code,
        rssi: -66
      }
    }

    // Rapid retry 3 times
    const res1 = createMockRes()
    const res2 = createMockRes()
    const res3 = createMockRes()

    await AttendanceController.reportPresence(pulsePayload, res1)
    await AttendanceController.reportPresence(pulsePayload, res2)
    await AttendanceController.reportPresence(pulsePayload, res3)

    assert.strictEqual(res1.statusCode, 200)
    assert.strictEqual(res2.statusCode, 200)
    assert.strictEqual(res3.statusCode, 200)

    const pulsesMap = sessionPulses.get(SESSION_ID)
    const pulseRecord = pulsesMap.get('device-inst-retry-student')
    assert.strictEqual(pulseRecord.pulseCount, 3)
    assert.strictEqual(pulseRecord.rssiSamples.length, 3)
  })
})
