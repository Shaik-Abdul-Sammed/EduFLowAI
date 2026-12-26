import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pool } from '../../db/pool.js'
import { adminStudents, upsertRosterStudentPhoto } from '../studentRosterStore.js'
import { hasPrivacyConsent, studentPrivacyConsents } from '../presence.js'
import { logger } from '../../utils/logger.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PYTHON_MATCHER_PATH = path.resolve(__dirname, '../../../services/cv/classroom_face_matcher.py')

const DEFAULT_RETENTION_DAYS = 90 // 3 months default retention before automated image purge
const DEFAULT_CORRECTION_WINDOW_DAYS = 7
const MAX_PHOTO_SESSIONS = 250
const VALID_STATUSES = new Set(['PRESENT', 'ABSENT', 'LATE', 'OD'])

// Resilient in-memory session stores for instant operation & integration testing
export const photoAttendanceSessions = new Map()
export const studentPeriodAttendanceIndex = new Map()

function storePhotoSessionBounded(sessionId, session) {
  if (photoAttendanceSessions.size >= MAX_PHOTO_SESSIONS && !photoAttendanceSessions.has(sessionId)) {
    const oldestKey = photoAttendanceSessions.keys().next().value
    if (oldestKey) {
      photoAttendanceSessions.delete(oldestKey)
      for (const [k, list] of studentPeriodAttendanceIndex.entries()) {
        const filtered = list.filter((item) => item.sessionId !== oldestKey)
        if (filtered.length > 0) studentPeriodAttendanceIndex.set(k, filtered)
        else studentPeriodAttendanceIndex.delete(k)
      }
    }
  }
  photoAttendanceSessions.set(sessionId, session)
}

function validateDateNotFutureOrStale(dateStr, maxPastDays = 7) {
  const isoMatch = typeof dateStr === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim())
  if (!isoMatch) return { ok: false, error: 'Invalid sessionDate; expected YYYY-MM-DD' }
  const year = Number(isoMatch[1])
  const month = Number(isoMatch[2])
  const day = Number(isoMatch[3])
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) {
    return { ok: false, error: 'Invalid calendar sessionDate' }
  }
  const diffDays = (Date.now() - parsed.getTime()) / (1000 * 60 * 60 * 24)
  if (diffDays < -1) return { ok: false, error: 'Cannot take classroom photo attendance for a future date' }
  if (diffDays > maxPastDays) return { ok: false, error: `Attendance date exceeds ${maxPastDays}-day statutory window` }
  return { ok: true, date: isoMatch[0] }
}

function validateSafeImage(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return { ok: false, error: 'Classroom photo image is required' }
  const trimmed = dataUrl.trim()
  const lower = trimmed.toLowerCase()
  if (lower.includes('<svg') || lower.startsWith('javascript:') || lower.startsWith('data:text')) {
    return { ok: false, error: 'Unsupported or unsafe image URI' }
  }
  if (trimmed.length > 12 * 1024 * 1024) {
    return { ok: false, error: 'Classroom photo exceeds 8 MB maximum limit' }
  }
  const isDataUrl = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
  const isSafeUrl = /^(https?:\/\/|\/)/i.test(trimmed) && !/[\s"'<>]/.test(trimmed)
  if (!isDataUrl && !isSafeUrl) {
    return { ok: false, error: 'Invalid classroomImage: PNG, JPEG, or WEBP data URL required' }
  }
  return { ok: true, value: trimmed }
}

function invokePythonMatcher(payload) {
  return new Promise((resolve, reject) => {
    const child = spawn('python3', [PYTHON_MATCHER_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('Computer vision matcher timed out after 25s'))
    }, 25000)

    child.stdout.on('data', chunk => { stdout += chunk.toString() })
    child.stderr.on('data', chunk => { stderr += chunk.toString() })

    child.on('error', err => {
      clearTimeout(timer)
      reject(err)
    })

    child.on('close', code => {
      clearTimeout(timer)
      try {
        const parsed = JSON.parse(stdout || '{}')
        if (code !== 0 || parsed.success === false) {
          return reject(new Error(parsed.error || stderr || `CV matcher exited with code ${code}`))
        }
        resolve(parsed)
      } catch {
        reject(new Error(`Invalid CV matcher output (code ${code}): ${stderr || stdout.slice(0, 200)}`))
      }
    })

    child.stdin.write(JSON.stringify(payload))
    child.stdin.end()
  })
}

function syncStudentPeriodIndex(session) {
  for (const rec of session.records) {
    const rosterMatch = adminStudents.find(
      s => s.id === rec.studentId || String(s.roll || '').toLowerCase() === String(rec.rollNumber || '').toLowerCase()
    )
    const keys = new Set(
      [
        rec.studentId,
        rec.rollNumber,
        String(rec.rollNumber || '').toLowerCase(),
        rosterMatch?.email,
        rec.name ? `name:${String(rec.name).trim().toLowerCase()}` : null,
      ]
        .filter(Boolean)
        .map(String)
    )
    for (const k of keys) {
      const existing = (studentPeriodAttendanceIndex.get(k) || []).filter(
        item => item.sessionId !== session.sessionId
      )
      existing.unshift({
        sessionId: session.sessionId,
        institutionId: session.institutionId,
        date: session.sessionDate,
        period: session.periodLabel,
        course_code: session.courseCode,
        courseCode: session.courseCode,
        courseName: session.courseName,
        section: session.section,
        status: rec.status,
        source: rec.source,
        review_state: rec.source === 'FACULTY_OVERRIDE' ? 'faculty_override' : 'cv_verified',
        matchConfidence: rec.matchConfidence,
        badge: rec.source === 'FACULTY_OVERRIDE' ? 'Updated by faculty' : 'CV Photo Scan',
        overriddenBy: rec.overriddenBy || null,
        overrideReason: rec.overrideReason || null,
        updatedAt: rec.updatedAt,
        photoExpiresAt: session.photoExpiresAt,
        imageErased: session.imageErased,
      })
      studentPeriodAttendanceIndex.set(k, existing)
    }
  }
}

export class PhotoAttendanceService {
  static async scanClassroomPhoto(input, actor = {}) {
    const {
      classroomImage,
      courseCode = 'CS301',
      courseName = 'Operating Systems & System Calls',
      section = 'CSE-6A',
      periodLabel = 'Period 2: 10:00 - 11:00 AM',
      sessionDate = new Date().toISOString().split('T')[0],
      semesterCode = '2026-EVEN',
      retentionDays = DEFAULT_RETENTION_DAYS,
      correctionWindowDays = DEFAULT_CORRECTION_WINDOW_DAYS,
      rosterOverrides,
      galleryOverrides,
      capturedAtOverride,
      cosineThreshold,
      marginThreshold,
    } = input || {}

    const imgCheck = validateSafeImage(classroomImage)
    if (!imgCheck.ok) {
      const err = new Error(imgCheck.error)
      err.status = 400
      throw err
    }

    const dateCheck = validateDateNotFutureOrStale(sessionDate, 7)
    if (!dateCheck.ok) {
      const err = new Error(dateCheck.error)
      err.status = 400
      throw err
    }

    // Enforce unassigned course restriction for faculty
    if (actor?.role === 'faculty' || actor?.role === 'teacher') {
      const assigned = actor.assignedCourses || actor.assigned_courses || []
      if (assigned.length > 0 && !assigned.includes(courseCode)) {
        const err = new Error('Forbidden: Faculty not assigned to this course')
        err.status = 403
        throw err
      }
    }

    // Hydrate persisted student portraits from PostgreSQL (users / students / demo_students) when DB is active
    try {
      const isMemoryDb = !pool || typeof pool.query !== 'function' || pool._isMemoryStore || pool.isMemoryMode || (pool.getDbStatus?.()?.mode || '') === 'memory'
      if (!Array.isArray(rosterOverrides) && !isMemoryDb) {
        const dbPortraits = await pool.query(
          `SELECT roll_number, full_name, email, phone, department, section, photo_url, dpdp_consent
           FROM demo_students WHERE photo_url IS NOT NULL AND photo_url <> ''
           LIMIT 500`
        ).catch(() => ({ rows: [] }))
        for (const r of dbPortraits.rows || []) {
          upsertRosterStudentPhoto({
            rollNumber: r.roll_number,
            name: r.full_name,
            email: r.email,
            phone: r.phone,
            department: r.department,
            section: r.section,
            photoUrl: r.photo_url,
            dpdpConsent: r.dpdp_consent,
          })
        }
        const studentsTablePortraits = await pool.query(
          `SELECT id, roll_number, name, email, phone, department, section, photo_url
           FROM students WHERE photo_url IS NOT NULL AND photo_url <> ''
           LIMIT 500`
        ).catch(() => ({ rows: [] }))
        for (const st of studentsTablePortraits.rows || []) {
          upsertRosterStudentPhoto({
            id: st.id,
            rollNumber: st.roll_number,
            name: st.name,
            email: st.email,
            phone: st.phone,
            department: st.department || 'CSE',
            section: st.section,
            photoUrl: st.photo_url,
            dpdpConsent: true,
          })
        }
        const userPortraits = await pool.query(
          `SELECT id, name, email, phone, photo_url, metadata
           FROM users WHERE role = 'student' AND photo_url IS NOT NULL AND photo_url <> ''
           LIMIT 500`
        ).catch(() => ({ rows: [] }))
        for (const u of userPortraits.rows || []) {
          upsertRosterStudentPhoto({
            id: u.id,
            rollNumber: u.metadata?.rollNumber || u.metadata?.roll_number || u.email,
            name: u.name,
            email: u.email,
            phone: u.phone,
            department: u.metadata?.branch || 'CSE',
            section: u.metadata?.section,
            photoUrl: u.photo_url,
            dpdpConsent: true,
          })
        }
      }
    } catch {
      // Non-blocking DB portrait hydration
    }

    // Build target class roster + institution cross-section gallery with DPDP consent state
    const baseRoster = Array.isArray(rosterOverrides)
      ? rosterOverrides
      : adminStudents.filter(s => s.status !== 'Dismissed' && (!section || s.section === section || s.stream === section.split('-')[0]))

    const resolveConsent = (sid, fallbackFlag, roll = null, hasPhoto = false) => {
      const normalized = String(sid).trim()
      if (studentPrivacyConsents.has(normalized)) return hasPrivacyConsent(normalized)
      const normRoll = roll ? String(roll).trim() : ''
      if (normRoll && studentPrivacyConsents.has(normRoll)) return hasPrivacyConsent(normRoll)
      if (fallbackFlag !== undefined) return Boolean(fallbackFlag)
      // Students without a portrait have not necessarily opted out; keep them in NO_ENROLLED_PHOTO rather than false DPDP opt-out
      if (!hasPhoto) return true
      return hasPrivacyConsent(normalized)
    }

    const enrichedRoster = (baseRoster.length > 0 ? baseRoster : adminStudents).map(s => {
      const sid = s.id || s.roll
      const roll = s.roll || s.rollNumber
      const photoUrl = s.photoUrl || ''
      return {
        id: sid,
        roll,
        name: s.name,
        section: s.section || section,
        photoUrl,
        dpdpConsent: resolveConsent(sid, s.dpdpConsent, roll, Boolean(photoUrl)),
      }
    })

    const baseGallery = Array.isArray(galleryOverrides) ? galleryOverrides : adminStudents
    const enrichedGallery = baseGallery
      .filter(s => s.status !== 'Dismissed')
      .map(s => {
        const sid = s.id || s.roll
        const roll = s.roll || s.rollNumber
        const photoUrl = s.photoUrl || ''
        return {
          id: sid,
          roll,
          name: s.name,
          section: s.section || 'OTHER',
          photoUrl,
          dpdpConsent: resolveConsent(sid, s.dpdpConsent, roll, Boolean(photoUrl)),
        }
      })

    const cvResult = await invokePythonMatcher({
      classroomImage: imgCheck.value,
      roster: enrichedRoster,
      institutionGallery: enrichedGallery,
      targetSection: section,
      cosineThreshold,
      marginThreshold,
    })

    const capturedAtMs = capturedAtOverride ? new Date(capturedAtOverride).getTime() : Date.now()
    const capturedAt = new Date(capturedAtMs).toISOString()
    const safeRetentionDays = Math.min(Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS), 180)
    const safeCorrectionDays = Math.max(1, Number(correctionWindowDays) || DEFAULT_CORRECTION_WINDOW_DAYS)
    const photoExpiresAt = new Date(capturedAtMs + safeRetentionDays * 86400000).toISOString()
    const correctionWindowExpiresAt = new Date(capturedAtMs + safeCorrectionDays * 86400000).toISOString()

    const sessionId = `CV-${courseCode}-${dateCheck.date}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
    const imageHash = crypto.createHash('sha256').update(imgCheck.value).digest('hex')

    const records = [
      ...(cvResult.matchedStudents || []),
      ...(cvResult.absentStudents || []),
    ].map(r => ({
      ...r,
      sessionId,
      courseCode,
      courseName,
      periodLabel,
      sessionDate: dateCheck.date,
      overriddenBy: null,
      overrideReason: null,
      auditTrail: [],
      updatedAt: capturedAt,
    }))

    const nonClassAlerts = (cvResult.nonClassAlerts || []).map((a, idx) => ({
      id: `ALERT-${sessionId}-${idx + 1}`,
      sessionId,
      ...a,
      resolutionStatus: 'OPEN',
      resolvedBy: null,
      resolutionNote: null,
      resolvedAt: null,
    }))

    const session = {
      sessionId,
      institutionId: actor?.institutionId || 1,
      courseCode,
      courseName,
      section,
      periodLabel,
      sessionDate: dateCheck.date,
      semesterCode,
      facultyId: actor?.id || actor?.email || 'faculty-1',
      facultyName: actor?.name || actor?.email || 'Faculty',
      imageDataUrl: imgCheck.value,
      imageHash,
      imageErased: false,
      capturedAt,
      retentionDays: safeRetentionDays,
      photoExpiresAt,
      correctionWindowExpiresAt,
      semesterCompleted: false,
      erasedAt: null,
      erasureReason: null,
      engine: cvResult.engine,
      imageWidth: cvResult.imageWidth || null,
      imageHeight: cvResult.imageHeight || null,
      processingMs: cvResult.processingMs,
      detectedFacesCount: cvResult.detectedFacesCount,
      matchedCount: cvResult.matchedCount,
      absentCount: cvResult.absentCount,
      unknownPersonCount: nonClassAlerts.length,
      consentExcludedCount: cvResult.consentExcludedCount || 0,
      noPhotoCount: cvResult.noPhotoCount || 0,
      blurryFacesCount: cvResult.blurryFacesCount || 0,
      diagnosticReasons: cvResult.diagnosticReasons || [],
      records,
      nonClassAlerts,
      status: nonClassAlerts.length > 0 ? 'REQUIRES_ALERT_REVIEW' : 'COMMITTED',
    }

    storePhotoSessionBounded(sessionId, session)
    syncStudentPeriodIndex(session)

    try {
      const isMemoryWrite = !pool || typeof pool.query !== 'function' || pool._isMemoryStore || pool.isMemoryMode || (pool.getDbStatus?.()?.mode || '') === 'memory'
      if (!isMemoryWrite) {
        await pool.query(
          `INSERT INTO classroom_photo_sessions
           (id, institution_id, course_code, course_name, section, period_label, session_date, faculty_id,
            image_data_url, image_hash, captured_at, retention_days, photo_expires_at, correction_window_expires_at,
            semester_code, detected_faces_count, matched_count, unknown_person_count, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
          [
            sessionId, session.institutionId, courseCode, courseName, section, periodLabel, dateCheck.date,
            String(session.facultyId), session.imageDataUrl, imageHash, capturedAt, safeRetentionDays,
            photoExpiresAt, correctionWindowExpiresAt, semesterCode, session.detectedFacesCount,
            session.matchedCount, session.unknownPersonCount, session.status,
          ]
        )
      }
    } catch (dbErr) {
      logger.debug?.('Photo session DB write fallback:', dbErr.message)
    }

    return session
  }

  static assertSameInstitution(session, actor) {
    if (actor?.institutionId != null && String(session.institutionId) !== String(actor.institutionId)) {
      const err = new Error('Forbidden: Cross-institution photo session access denied')
      err.status = 403
      throw err
    }
  }

  static listPhotoSessions({ courseCode, section, date, institutionId } = {}) {
    let list = Array.from(photoAttendanceSessions.values())
    if (institutionId != null) list = list.filter(s => String(s.institutionId) === String(institutionId))
    if (courseCode) list = list.filter(s => s.courseCode === courseCode)
    if (section) list = list.filter(s => s.section === section)
    if (date) list = list.filter(s => s.sessionDate === date)
    return list
      .sort((a, b) => new Date(b.capturedAt).getTime() - new Date(a.capturedAt).getTime())
      .map(s => ({
        ...s,
        // Omit full classroom photo blob from list summaries to keep payloads lightweight
        imageDataUrl: s.imageErased ? null : undefined,
        hasStoredImage: !s.imageErased && Boolean(s.imageDataUrl),
      }))
  }

  static getPhotoSession(sessionId, actor = {}) {
    const session = photoAttendanceSessions.get(sessionId) || null
    if (session) this.assertSameInstitution(session, actor)
    return session
  }

  static async updateStudentRecord(sessionId, rollNumber, { status, reason }, actor = {}, { nowMs } = {}) {
    const session = photoAttendanceSessions.get(sessionId)
    if (!session) {
      const err = new Error('Classroom photo attendance session not found')
      err.status = 404
      throw err
    }
    this.assertSameInstitution(session, actor)

    const checkTime = typeof nowMs === 'number' ? nowMs : Date.now()
    const windowEnd = new Date(session.correctionWindowExpiresAt).getTime()
    if (checkTime > windowEnd && actor?.role !== 'admin') {
      const err = new Error('Teacher delayed-update window has expired; contact HOD/Admin for exception override')
      err.status = 400
      throw err
    }

    const cleanStatus = String(status || '').trim().toUpperCase()
    if (!VALID_STATUSES.has(cleanStatus)) {
      const err = new Error('Status must be PRESENT, ABSENT, LATE, or OD')
      err.status = 400
      throw err
    }

    const cleanReason = String(reason || '').trim()
    if (!cleanReason) {
      const err = new Error('A brief reason is required for teacher delayed attendance updates')
      err.status = 400
      throw err
    }

    const target = session.records.find(
      r => String(r.rollNumber).toLowerCase() === String(rollNumber).toLowerCase() || r.studentId === rollNumber
    )
    if (!target) {
      const err = new Error(`Student ${rollNumber} is not in session ${sessionId}`)
      err.status = 404
      throw err
    }

    const editedAt = new Date(checkTime).toISOString()
    const hoursAfterCapture = Math.max(
      0,
      Math.round(((checkTime - new Date(session.capturedAt).getTime()) / 3600000) * 100) / 100
    )

    const entry = {
      previousStatus: target.status,
      newStatus: cleanStatus,
      reason: cleanReason.slice(0, 200),
      editedBy: actor?.email || actor?.role || 'faculty',
      editedAt,
      hoursAfterCapture,
    }

    target.auditTrail = [...(target.auditTrail || []), entry]
    target.status = cleanStatus
    target.source = 'FACULTY_OVERRIDE'
    target.overriddenBy = entry.editedBy
    target.overrideReason = entry.reason
    target.updatedAt = editedAt

    session.matchedCount = session.records.filter(r => r.status === 'PRESENT' || r.status === 'LATE').length
    session.absentCount = session.records.filter(r => r.status === 'ABSENT').length
    syncStudentPeriodIndex(session)

    return { session, record: target, auditEntry: entry }
  }

  static resolveUnknownAlert(sessionId, alertId, { resolutionStatus, assignRoll, note }, actor = {}) {
    const session = photoAttendanceSessions.get(sessionId)
    if (!session) {
      const err = new Error('Classroom photo attendance session not found')
      err.status = 404
      throw err
    }
    this.assertSameInstitution(session, actor)
    const alert = session.nonClassAlerts.find(a => a.id === alertId)
    if (!alert) {
      const err = new Error('Unknown person alert not found')
      err.status = 404
      throw err
    }

    const allowed = new Set(['DISMISSED_VISITOR', 'REASSIGNED_STUDENT', 'ESCALATED_SECURITY'])
    const cleanResolution = String(resolutionStatus || '').trim().toUpperCase()
    if (!allowed.has(cleanResolution)) {
      const err = new Error('Invalid alert resolution status')
      err.status = 400
      throw err
    }

    const resolvedAt = new Date().toISOString()
    alert.resolutionStatus = cleanResolution
    alert.resolvedBy = actor?.email || actor?.role || 'faculty'
    alert.resolutionNote = String(note || '').trim().slice(0, 300)
    alert.resolvedAt = resolvedAt

    if (cleanResolution === 'REASSIGNED_STUDENT' && assignRoll) {
      let rec = session.records.find(
        r => String(r.rollNumber).toLowerCase() === String(assignRoll).toLowerCase()
      )
      if (!rec) {
        rec = {
          studentId: assignRoll,
          rollNumber: assignRoll,
          name: alert.matchedName || assignRoll,
          section: session.section,
          status: 'ABSENT',
          source: 'FACULTY_OVERRIDE',
          matchConfidence: alert.similarity || 0,
          faceBox: alert.faceBox || null,
          auditTrail: [],
        }
        session.records.push(rec)
      }
      rec.auditTrail = [
        ...(rec.auditTrail || []),
        {
          previousStatus: rec.status,
          newStatus: 'PRESENT',
          reason: `Reassigned from face alert ${alertId}: ${alert.resolutionNote || 'Verified visually'}`,
          editedBy: alert.resolvedBy,
          editedAt: resolvedAt,
          hoursAfterCapture: 0,
        },
      ]
      rec.status = 'PRESENT'
      rec.source = 'FACULTY_OVERRIDE'
      rec.overriddenBy = alert.resolvedBy
      rec.overrideReason = 'Visual verification from photo scan'
      rec.updatedAt = resolvedAt
      session.matchedCount = session.records.filter(r => r.status === 'PRESENT' || r.status === 'LATE').length
      session.absentCount = session.records.filter(r => r.status === 'ABSENT').length
      syncStudentPeriodIndex(session)
    }

    const openAlerts = session.nonClassAlerts.filter(a => a.resolutionStatus === 'OPEN')
    session.status = openAlerts.length === 0 ? 'COMMITTED' : 'REQUIRES_ALERT_REVIEW'
    return { session, alert }
  }

  static deletePhotoSession(sessionId, actor = {}) {
    const session = photoAttendanceSessions.get(sessionId)
    if (!session) return null
    this.assertSameInstitution(session, actor)
    photoAttendanceSessions.delete(sessionId)
    for (const [key, list] of studentPeriodAttendanceIndex.entries()) {
      studentPeriodAttendanceIndex.set(
        key,
        list.filter(item => item.sessionId !== sessionId)
      )
    }
    return session
  }

  /**
   * Automatically purge classroom images and unknown-face crops when either:
   *  1) 90-day (3-month) default retention window expires (asOfMs >= photoExpiresAt), OR
   *  2) End of semester completes (semesterComplete === true).
   * Preserves scalar statutory period attendance records intact.
   */
  static purgeExpiredSessionPhotos({ asOfDate, semesterComplete = false, semesterCode, institutionId } = {}) {
    const asOfMs = asOfDate ? new Date(asOfDate).getTime() : Date.now()
    const erasedAt = new Date(asOfMs).toISOString()
    let purgedCount = 0
    const purgedSessionIds = []

    for (const session of photoAttendanceSessions.values()) {
      if (session.imageErased) continue
      if (institutionId != null && String(session.institutionId) !== String(institutionId)) continue
      const expiredBy90DayRule = asOfMs >= new Date(session.photoExpiresAt).getTime()
      const matchesSemester = !semesterCode || session.semesterCode === semesterCode
      const erasedBySemesterEnd = Boolean(semesterComplete) && matchesSemester

      if (expiredBy90DayRule || erasedBySemesterEnd) {
        session.imageDataUrl = null
        session.imageErased = true
        session.erasedAt = erasedAt
        session.semesterCompleted = session.semesterCompleted || Boolean(erasedBySemesterEnd)
        session.erasureReason = erasedBySemesterEnd
          ? `END_OF_SEMESTER_ERASURE (${session.semesterCode})`
          : 'RETENTION_90_DAYS_EXPIRED'
        for (const alert of session.nonClassAlerts) {
          alert.cropDataUrl = null
          alert.erasedAt = erasedAt
        }
        syncStudentPeriodIndex(session)
        purgedCount += 1
        purgedSessionIds.push(session.sessionId)
      }
    }

    // DB retention parity: asynchronously nullify stored classroom images & unknown crops in PostgreSQL
    if (!pool.isMemoryMode) {
      Promise.resolve(
        pool.query(
          `UPDATE classroom_photo_sessions
           SET image_data_url = NULL,
               image_erased = TRUE,
               erased_at = $1,
               erasure_reason = COALESCE(erasure_reason, 'RETENTION_90_DAYS_EXPIRED')
           WHERE image_erased = FALSE
             AND ($2::INTEGER IS NULL OR institution_id = $2)
             AND (
               photo_expires_at <= $1
               OR ($3::BOOLEAN = TRUE AND ($4::TEXT IS NULL OR semester_code = $4))
             )`,
          [
            erasedAt,
            institutionId != null ? Number(institutionId) : null,
            Boolean(semesterComplete),
            semesterCode || null,
          ]
        )
      ).catch((err) => {
        logger.debug?.('Photo retention DB purge fallback:', err?.message)
      })
    }

    return {
      success: true,
      purgedCount,
      purgedSessionIds,
      erasedAt,
      scalarAttendancePreserved: true,
    }
  }

  static getStudentPeriodRecords(studentIdentifiers = [], institutionId = null) {
    const seenSessions = new Set()
    const combined = []
    for (const key of studentIdentifiers.filter(Boolean).map(String)) {
      const items = studentPeriodAttendanceIndex.get(key) || studentPeriodAttendanceIndex.get(key.toLowerCase()) || []
      for (const item of items) {
        if (institutionId != null && item.institutionId != null && String(item.institutionId) !== String(institutionId)) {
          continue
        }
        if (!seenSessions.has(item.sessionId)) {
          seenSessions.add(item.sessionId)
          combined.push(item)
        }
      }
    }
    return combined.sort((a, b) => new Date(b.updatedAt || b.date).getTime() - new Date(a.updatedAt || a.date).getTime())
  }
}
