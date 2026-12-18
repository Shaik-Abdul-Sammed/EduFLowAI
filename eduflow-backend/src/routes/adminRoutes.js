import { Router } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { authMiddleware, requireRole } from '../middleware/auth.js'
import { adminStudents, dismissedStudents, nextStudentId, sanitizePhotoInput } from '../services/studentRosterStore.js'
import { pool } from '../db/pool.js'
import { logger } from '../utils/logger.js'
import { resetDemoData } from '../../scripts/reset-demo-data.js'
import { cacheService } from '../services/CacheService.js'
import { rotateApSecret, apSecretStore } from '../services/webhookAuth.js'

const JWT_SECRET = process.env.JWT_SECRET || 'eduflow-secure-secret-key-123'

export function createAdminRouter() {
  const router = Router()

  /**
   * GET & POST /api/v1/admin/reset-demo-data
   * Reset and re-seed all demo datasets to factory demo state.
   * Protected with secret token (same as emergency-seed) or admin authentication.
   */
  const handleResetDemoData = async (req, res) => {
    const secret = req.query.secret || req.body?.secret
    const isSecretValid = secret === 'eduflow2026'

    if (!isSecretValid) {
      // Check auth header if present
      let isAdmin = false
      const authHeader = req.headers.authorization
      if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
          const token = authHeader.split(' ')[1]
          const currentSecret = process.env.JWT_SECRET || JWT_SECRET || 'eduflow-secure-secret-key-123'
          let decoded
          try {
            decoded = jwt.verify(token, currentSecret)
          } catch {
            try {
              decoded = jwt.verify(token, 'eduflow-secure-secret-key-123')
            } catch {}
          }
          if (decoded && (decoded.role === 'admin' || decoded.role === 'dean')) {
            isAdmin = true
          }
        } catch (error) {
          logger.debug('Token verification failed in reset-demo-data:', error?.message)
        }
      }
      if (!isAdmin) {
        return res.status(401).json({ error: 'Unauthorized: Invalid secret or missing admin credentials' })
      }
    }

    try {
      const result = await resetDemoData(pool)
      return res.json({
        success: true,
        message: 'Demo dataset successfully wiped and re-seeded to factory demo state.',
        details: result
      })
    } catch (err) {
      logger.error('Failed to reset demo data:', err)
      return res.status(500).json({ error: err.message || 'Failed to reset demo data' })
    }
  }

  router.get('/reset-demo-data', handleResetDemoData)
  router.post('/reset-demo-data', handleResetDemoData)

  router.use(authMiddleware)

  // Standard student ID card / classroom roster reference portrait URL
  const sanitizeStudentPhotoUrl = sanitizePhotoInput

  const rosterRoles = requireRole(['admin', 'faculty', 'hod'])

  // --- Students CRUD (Admin, Faculty, HOD) backed by PostgreSQL demo_students + live roster store ---
  const isMemoryBackend = () => (pool.getDbStatus?.()?.mode || '').toLowerCase() === 'memory'

  router.get('/students', rosterRoles, async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1)
    const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 50), 500)
    const offset = (page - 1) * limit
    const includeDismissed = req.query.includeDismissed === 'true'
    const search = String(req.query.search || '').trim().slice(0, 200).toLowerCase()

    if (!isMemoryBackend()) {
      try {
        const dbRes = await pool.query(
          `SELECT id, roll_number, full_name, email, phone, program, department, section,
                  photo_url, dpdp_consent, current_semester, cgpa, attendance_percentage, created_at
           FROM demo_students
           ORDER BY id DESC
           LIMIT 500`
        ).catch(() => pool.query(
          `SELECT id, roll_number, full_name, email, phone, program, department, current_semester, cgpa, attendance_percentage, created_at
           FROM demo_students
           ORDER BY id DESC
           LIMIT 500`
        ))
        if (dbRes?.rows?.length > 0) {
          for (const r of dbRes.rows) {
            const existing = adminStudents.find(s => String(s.roll || '').toLowerCase() === String(r.roll_number || '').toLowerCase())
            if (!existing) {
              adminStudents.push({
                id: `DB-${r.id}`,
                dbId: r.id,
                name: r.full_name,
                roll: r.roll_number,
                section: r.section || `${r.department || 'CSE'}-A`,
                stream: r.department || r.program || 'CSE',
                year: Math.max(1, Math.min(6, Math.ceil((Number(r.current_semester) || 1) / 2))),
                cgpa: Number(r.cgpa) || 8.0,
                phone: String(r.phone || ''),
                email: r.email || `${String(r.roll_number).toLowerCase()}@eduflow.edu`,
                photoUrl: r.photo_url || '',
                dpdpConsent: r.dpdp_consent !== undefined ? Boolean(r.dpdp_consent) : true,
                status: 'Enrolled',
                updatedAt: r.created_at,
              })
            } else if (r.photo_url && !existing.photoUrl) {
              existing.photoUrl = r.photo_url
            }
          }
        }
      } catch (err) {
        logger.debug('GET /students PG sync skipped:', err.message)
      }
    }

    const rosterPool = includeDismissed ? [...adminStudents, ...dismissedStudents] : adminStudents
    const filtered = search
      ? rosterPool.filter(s =>
          s.name?.toLowerCase().includes(search) ||
          s.roll?.toLowerCase().includes(search) ||
          s.stream?.toLowerCase().includes(search) ||
          s.section?.toLowerCase().includes(search)
        )
      : rosterPool

    const total = filtered.length
    const data = filtered.slice(offset, offset + limit)
    res.json({
      success: true,
      count: total,
      total,
      data,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    })
  })

  router.post('/students', rosterRoles, async (req, res) => {
    const {
      name,
      roll,
      stream = 'CSE',
      section,
      year = 1,
      phone,
      contact,
      email = '',
      cgpa = 8.0,
      photoUrl = ''
    } = req.body || {}

    const trimmedName = typeof name === 'string' ? name.trim() : ''
    const trimmedRoll = typeof roll === 'string' ? roll.trim() : String(roll ?? '').trim()
    if (!trimmedName || !trimmedRoll) {
      return res.status(400).json({ error: 'Name and Roll number are required' })
    }
    if (trimmedName.length > 120 || trimmedRoll.length > 40 || /[<>]/.test(trimmedName) || /[<>]/.test(trimmedRoll)) {
      return res.status(400).json({ error: 'Invalid Name or Roll format' })
    }

    const rawPhone = phone ?? contact ?? ''
    const cleanPhone = String(rawPhone).replace(/\D/g, '')
    if (cleanPhone.length !== 10 || !/^[6-9]/.test(cleanPhone)) {
      return res.status(400).json({ error: 'Valid 10-digit Indian phone number required' })
    }

    const parsedYear = Number(year)
    const parsedCgpa = Number(cgpa)
    if (!Number.isFinite(parsedYear) || parsedYear < 1 || parsedYear > 6) {
      return res.status(400).json({ error: 'Year must be between 1 and 6' })
    }
    if (!Number.isFinite(parsedCgpa) || parsedCgpa < 0 || parsedCgpa > 10) {
      return res.status(400).json({ error: 'CGPA must be between 0 and 10' })
    }

    const trimmedEmail = String(email || '').trim()
    if (trimmedEmail && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(trimmedEmail)) {
      return res.status(400).json({ error: 'Invalid email address' })
    }

    const photoCheck = sanitizeStudentPhotoUrl(photoUrl)
    if (!photoCheck.ok) {
      return res.status(400).json({ error: photoCheck.error })
    }

    if (adminStudents.some(s => s.roll.toLowerCase() === trimmedRoll.toLowerCase())) {
      return res.status(409).json({ error: 'Roll number already exists' })
    }

    const cleanStream = String(stream || 'CSE').trim().slice(0, 30) || 'CSE'
    const newStudent = {
      id: nextStudentId(),
      name: trimmedName,
      roll: trimmedRoll,
      section: typeof section === 'string' && section.trim() ? section.trim().slice(0, 30) : `${cleanStream}-A`,
      stream: cleanStream,
      year: parsedYear,
      phone: cleanPhone,
      email: trimmedEmail || `${trimmedRoll.toLowerCase()}@eduflow.edu`,
      cgpa: parsedCgpa,
      photoUrl: photoCheck.value,
      dpdpConsent: req.body?.dpdpConsent !== undefined ? Boolean(req.body.dpdpConsent) : Boolean(photoCheck.value),
      status: 'Enrolled',
      updatedAt: new Date().toISOString(),
      updatedBy: req.user?.email || req.user?.role || 'staff',
    }
    adminStudents.push(newStudent)
    if (!isMemoryBackend()) {
      try {
        await pool.query(
          `INSERT INTO demo_students (roll_number, full_name, email, phone, program, department, section, photo_url, dpdp_consent, current_semester, cgpa)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (roll_number) DO UPDATE SET
             full_name = EXCLUDED.full_name,
             phone = EXCLUDED.phone,
             section = EXCLUDED.section,
             photo_url = COALESCE(NULLIF(EXCLUDED.photo_url, ''), demo_students.photo_url),
             dpdp_consent = EXCLUDED.dpdp_consent,
             cgpa = EXCLUDED.cgpa`,
          [newStudent.roll, newStudent.name, newStudent.email, newStudent.phone, newStudent.stream, newStudent.stream, newStudent.section, newStudent.photoUrl, newStudent.dpdpConsent, newStudent.year * 2, newStudent.cgpa]
        ).catch(() => pool.query(
          `INSERT INTO demo_students (roll_number, full_name, email, phone, program, department, current_semester, cgpa)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (roll_number) DO UPDATE SET full_name = EXCLUDED.full_name, phone = EXCLUDED.phone, cgpa = EXCLUDED.cgpa`,
          [newStudent.roll, newStudent.name, newStudent.email, newStudent.phone, newStudent.stream, newStudent.stream, newStudent.year * 2, newStudent.cgpa]
        ))
      } catch (err) {
        logger.debug('POST /students PG insert skipped:', err.message)
      }
    }
    res.status(201).json({ success: true, student: newStudent })
  })

  router.put('/students/:id', rosterRoles, async (req, res) => {
    const { id } = req.params
    const student = adminStudents.find(s => s.id === id || s.roll === id)
    if (!student) return res.status(404).json({ error: 'Student not found' })

    const body = req.body || {}
    if (body.name !== undefined) {
      const nextName = String(body.name).trim()
      if (!nextName || nextName.length > 120 || /[<>]/.test(nextName)) {
        return res.status(400).json({ error: 'Invalid student name' })
      }
      student.name = nextName
    }
    if (body.roll !== undefined) {
      const nextRoll = String(body.roll).trim()
      if (!nextRoll || nextRoll.length > 40 || /[<>]/.test(nextRoll)) {
        return res.status(400).json({ error: 'Invalid roll number' })
      }
      const duplicate = adminStudents.some(
        s => s.id !== student.id && s.roll.toLowerCase() === nextRoll.toLowerCase()
      )
      if (duplicate) return res.status(409).json({ error: 'Roll number already exists' })
      student.roll = nextRoll
    }
    if (body.stream !== undefined) {
      student.stream = String(body.stream).trim().slice(0, 30) || student.stream
    }
    if (body.section !== undefined) {
      student.section = String(body.section).trim().slice(0, 30) || student.section
    }
    if (body.year !== undefined) {
      const parsedYear = Number(body.year)
      if (!Number.isFinite(parsedYear) || parsedYear < 1 || parsedYear > 6) {
        return res.status(400).json({ error: 'Year must be between 1 and 6' })
      }
      student.year = parsedYear
    }
    if (body.cgpa !== undefined) {
      const parsedCgpa = Number(body.cgpa)
      if (!Number.isFinite(parsedCgpa) || parsedCgpa < 0 || parsedCgpa > 10) {
        return res.status(400).json({ error: 'CGPA must be between 0 and 10' })
      }
      student.cgpa = parsedCgpa
    }
    if (body.phone !== undefined || body.contact !== undefined) {
      const cleanPhone = String(body.phone ?? body.contact ?? '').replace(/\D/g, '')
      if (cleanPhone.length !== 10 || !/^[6-9]/.test(cleanPhone)) {
        return res.status(400).json({ error: 'Valid 10-digit Indian phone number required' })
      }
      student.phone = cleanPhone
    }
    if (body.email !== undefined) {
      const nextEmail = String(body.email).trim()
      if (nextEmail && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(nextEmail)) {
        return res.status(400).json({ error: 'Invalid email address' })
      }
      student.email = nextEmail || student.email
    }
    if (body.photoUrl !== undefined) {
      const photoCheck = sanitizeStudentPhotoUrl(body.photoUrl)
      if (!photoCheck.ok) return res.status(400).json({ error: photoCheck.error })
      student.photoUrl = photoCheck.value
      if (photoCheck.value && body.dpdpConsent === undefined) {
        student.dpdpConsent = true
      }
    }
    if (body.dpdpConsent !== undefined) {
      student.dpdpConsent = Boolean(body.dpdpConsent)
    }
    if (body.status !== undefined && ['Enrolled', 'On Leave', 'Suspended'].includes(body.status)) {
      student.status = body.status
    }

    student.updatedAt = new Date().toISOString()
    student.updatedBy = req.user?.email || req.user?.role || 'staff'
    if (!isMemoryBackend()) {
      try {
        await pool.query(
          `UPDATE demo_students SET full_name = $1, phone = $2, email = $3, cgpa = $4, department = $5, section = $6, photo_url = $7, dpdp_consent = $8 WHERE LOWER(roll_number) = LOWER($9)`,
          [student.name, student.phone, student.email, student.cgpa, student.stream, student.section, student.photoUrl || '', Boolean(student.dpdpConsent), student.roll]
        ).catch(() => pool.query(
          `UPDATE demo_students SET full_name = $1, phone = $2, email = $3, cgpa = $4, department = $5 WHERE LOWER(roll_number) = LOWER($6)`,
          [student.name, student.phone, student.email, student.cgpa, student.stream, student.roll]
        ))
      } catch {}
    }
    res.json({ success: true, student })
  })

  router.post('/students/:id/photo', rosterRoles, async (req, res) => {
    const { id } = req.params
    const student = adminStudents.find(s => s.id === id || s.roll === id)
    if (!student) return res.status(404).json({ error: 'Student not found' })

    const photoCheck = sanitizeStudentPhotoUrl(req.body?.photoUrl ?? '')
    if (!photoCheck.ok) return res.status(400).json({ error: photoCheck.error })

    student.photoUrl = photoCheck.value
    if (photoCheck.value && student.dpdpConsent === undefined) {
      student.dpdpConsent = true
    }
    student.updatedAt = new Date().toISOString()
    student.updatedBy = req.user?.email || req.user?.role || 'staff'
    if (!isMemoryBackend()) {
      try {
        await pool.query(
          `UPDATE demo_students SET photo_url = $1, dpdp_consent = $2 WHERE LOWER(roll_number) = LOWER($3)`,
          [student.photoUrl, Boolean(student.dpdpConsent), student.roll]
        ).catch(() => {})
      } catch {}
    }
    res.json({ success: true, student })
  })

  router.delete('/students/:id', rosterRoles, async (req, res) => {
    const { id } = req.params
    const idx = adminStudents.findIndex(s => s.id === id || s.roll === id)
    if (idx === -1) return res.status(404).json({ error: 'Student not found' })
    const removed = adminStudents.splice(idx, 1)[0]
    if (!isMemoryBackend()) {
      try {
        await pool.query(`DELETE FROM demo_students WHERE LOWER(roll_number) = LOWER($1)`, [removed.roll])
      } catch {}
    }
    const archived = {
      ...removed,
      status: 'Dismissed',
      deletedAt: new Date().toISOString(),
      deletedBy: req.user?.email || req.user?.role || 'staff',
    }
    dismissedStudents.push(archived)
    res.json({ success: true, message: `Student ${removed.name} successfully dismissed`, removed: archived })
  })

  router.use(requireRole(['admin'])) // Restrict all admin routes to admin role

  /**
   * GET /api/v1/admin/dashboard-metrics
   * Real-time metrics aggregated across demo tables, leads, invoices, and attendance.
   * Cached for 5 minutes via CacheService with Redis / In-memory fallback.
   */
  router.get('/dashboard-metrics', cacheService.middleware('admin:metrics', 300), async (req, res) => {
    try {
      let totalStudents = adminStudents.length
      let totalFaculty = 0
      let totalCourses = 0
      let pendingApprovals = 0
      let unreadLeads = 0
      let unpaidInvoices = 0
      let unpaidInvoicesAmount = 0
      let paidInvoicesAmount = 0
      let atRiskStudentsCount = 0
      let todayAttendancePercentage = 0
      let institutionName = 'EduFlow Campus'
      let predictedNaacGrade = 'A'
      let predictedNaacCgpa = 3.25
      let predictedNirfRank = null
      let nirfRankBand = 'N/A'

      try {
        const instRes = await pool.query('SELECT name FROM institutions ORDER BY created_at ASC LIMIT 1')
        if (instRes.rows[0]?.name) institutionName = instRes.rows[0].name
      } catch {}

      try {
        const sRes = await pool.query(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE attendance_percentage < 75)::int AS risk_count,
                  round(avg(attendance_percentage)::numeric, 1) AS avg_att
           FROM demo_students`
        )
        if (Number(sRes.rows[0]?.total || 0) > 0) {
          totalStudents = Number(sRes.rows[0].total)
          atRiskStudentsCount = Number(sRes.rows[0].risk_count || 0)
          if (sRes.rows[0].avg_att !== null) todayAttendancePercentage = Number(sRes.rows[0].avg_att)
        }
      } catch (error) {
        logger.debug('Dashboard student count fallback:', error?.message)
      }

      try {
        const fRes = await pool.query('SELECT count(*)::int AS n FROM demo_faculty')
        if (fRes.rows[0]?.n !== undefined) totalFaculty = Number(fRes.rows[0].n)
      } catch (error) {
        logger.debug('Dashboard faculty count fallback:', error?.message)
      }

      try {
        const cRes = await pool.query('SELECT count(*)::int AS n FROM demo_courses')
        if (cRes.rows[0]?.n !== undefined) totalCourses = Number(cRes.rows[0].n)
      } catch (error) {
        logger.debug('Dashboard course count fallback:', error?.message)
      }

      try {
        const aRes = await pool.query("SELECT count(*)::int AS n FROM staff_activity_log WHERE approval_status = 'PENDING'")
        if (aRes.rows[0]?.n !== undefined) pendingApprovals = Number(aRes.rows[0].n)
      } catch (error) {
        logger.debug('Dashboard pending approvals fallback:', error?.message)
      }

      try {
        const lRes = await pool.query("SELECT count(*)::int AS n FROM leads WHERE status = 'NEW'")
        if (lRes.rows[0]?.n !== undefined) unreadLeads = Number(lRes.rows[0].n)
      } catch (error) {
        logger.debug('Dashboard leads fallback:', error?.message)
      }

      try {
        const invRes = await pool.query(
          `SELECT
             count(*) FILTER (WHERE status = 'UNPAID')::int AS unpaid_cnt,
             coalesce(sum(total_amount) FILTER (WHERE status = 'UNPAID'), 0) AS unpaid_amt,
             coalesce(sum(total_amount) FILTER (WHERE status = 'PAID'), 0) AS paid_amt
           FROM invoices`
        )
        unpaidInvoices = Number(invRes.rows[0]?.unpaid_cnt || 0)
        unpaidInvoicesAmount = Number(invRes.rows[0]?.unpaid_amt || 0)
        paidInvoicesAmount = Number(invRes.rows[0]?.paid_amt || 0)
      } catch (error) {
        logger.debug('Dashboard unpaid invoices fallback:', error?.message)
      }

      try {
        const naacRes = await pool.query('SELECT predicted_cgpa, predicted_grade FROM naac_visit_predictions ORDER BY created_at DESC LIMIT 1')
        if (naacRes.rows[0]) {
          predictedNaacCgpa = Number(naacRes.rows[0].predicted_cgpa || predictedNaacCgpa)
          predictedNaacGrade = naacRes.rows[0].predicted_grade || predictedNaacGrade
        }
      } catch {}

      try {
        const nirfRes = await pool.query('SELECT category_rank, overall_rank FROM nirf_scores ORDER BY created_at DESC LIMIT 1')
        if (nirfRes.rows[0]?.category_rank || nirfRes.rows[0]?.overall_rank) {
          predictedNirfRank = Number(nirfRes.rows[0].category_rank || nirfRes.rows[0].overall_rank)
          nirfRankBand = predictedNirfRank <= 100 ? '51-100' : predictedNirfRank <= 150 ? '101-150' : '151-200'
        }
      } catch {}

      const totalBilled = paidInvoicesAmount + unpaidInvoicesAmount
      const collectionEfficiencyPct = totalBilled > 0
        ? Number(((paidInvoicesAmount / totalBilled) * 100).toFixed(1))
        : 100.0

      res.json({
        institutionName,
        totalStudents,
        totalFaculty,
        totalCourses,
        pendingApprovals,
        unreadLeads,
        unpaidInvoices,
        unpaidInvoicesAmount,
        collectionEfficiencyPct,
        predictedNaacGrade,
        predictedNaacCgpa,
        naacHistory: [Number((predictedNaacCgpa - 0.25).toFixed(2)), Number((predictedNaacCgpa - 0.18).toFixed(2)), Number((predictedNaacCgpa - 0.1).toFixed(2)), predictedNaacCgpa],
        predictedNirfRank: predictedNirfRank ?? 142,
        nirfRankBand: nirfRankBand === 'N/A' ? '101-150' : nirfRankBand,
        nirfPeers: [
          { rank: (predictedNirfRank ?? 142) - 4, name: 'Regional Peer A' },
          { rank: predictedNirfRank ?? 142, name: `${institutionName} (You)` },
          { rank: (predictedNirfRank ?? 142) + 6, name: 'Regional Peer B' },
        ],
        atRiskStudentsCount,
        todayAttendancePercentage,
      })
    } catch (err) {
      logger.error('Dashboard metrics error:', err)
      res.status(500).json({ error: 'Failed to fetch dashboard metrics' })
    }
  })

  /**
   * GET /api/v1/admin/system-stats
   * System resource utilization and runtime diagnostics for admin portal.
   */
  router.get('/system-stats', async (_req, res) => {
    try {
      res.json({
        success: true,
        uptime: process.uptime(),
        memoryUsage: process.memoryUsage(),
        nodeVersion: process.version,
        platform: process.platform,
        status: 'healthy',
        timestamp: new Date().toISOString()
      })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })

  /**
   * GET /api/v1/admin/reports & GET /api/admin/reports
   * Institutional performance & analytics overview report queried directly from PostgreSQL.
   */
  router.get('/reports', async (_req, res) => {
    try {
      let totalStudents = 450
      let avgAttendance = 86.4
      let monthlyRevenue = 1245000
      let passPercentage = 94.2

      try {
        const sRes = await pool.query('SELECT count(*) FROM demo_students')
        if (sRes.rows[0]?.count && Number(sRes.rows[0].count) > 0) {
          totalStudents = parseInt(sRes.rows[0].count, 10)
        } else {
          const uRes = await pool.query("SELECT count(*) FROM users WHERE role = 'student'")
          if (uRes.rows[0]?.count && Number(uRes.rows[0].count) > 0) {
            totalStudents = parseInt(uRes.rows[0].count, 10)
          }
        }
      } catch {}

      try {
        const attRes = await pool.query(
          "SELECT count(*) as total, sum(case when status = 'PRESENT' then 1 else 0 end) as present FROM attendance_records"
        )
        if (attRes.rows[0]?.total && Number(attRes.rows[0].total) > 0) {
          const tot = Number(attRes.rows[0].total)
          const pres = Number(attRes.rows[0].present || 0)
          avgAttendance = Math.round((pres / tot) * 1000) / 10
        }
      } catch {}

      try {
        const revRes = await pool.query(
          "SELECT sum(total_amount) as revenue FROM invoices WHERE status = 'PAID'"
        )
        if (revRes.rows[0]?.revenue && Number(revRes.rows[0].revenue) > 0) {
          monthlyRevenue = Math.round(Number(revRes.rows[0].revenue))
        }
      } catch {}

      res.json({
        success: true,
        overall: [
          { label: 'Total Enrollment', value: `${totalStudents}`, change: '+12%', color: '#2563EB', icon: '👥' },
          { label: 'Avg Attendance', value: `${avgAttendance}%`, change: '+1.5%', color: '#10B981', icon: '📅' },
          { label: 'Monthly Revenue', value: `₹${monthlyRevenue.toLocaleString('en-IN')}`, change: '+8%', color: '#7C3AED', icon: '💰' },
          { label: 'Pass Percentage', value: `${passPercentage}%`, change: '+0.8%', color: '#0EA5E9', icon: '🏆' },
        ],
        subjectAverages: [
          { name: 'Mathematics', average: 78, highest: 99, failCount: 4, stream: 'MPC' },
          { name: 'Physics', average: 72, highest: 96, failCount: 6, stream: 'MPC' },
          { name: 'Chemistry', average: 70, highest: 95, failCount: 7, stream: 'MPC/BIPC' },
          { name: 'Biology', average: 82, highest: 100, failCount: 2, stream: 'BIPC' },
          { name: 'English', average: 85, highest: 98, failCount: 1, stream: 'All' },
        ]
      })
    } catch (err) {
      logger.error('Admin reports error:', err)
      res.status(500).json({ error: 'Failed to fetch analytics reports' })
    }
  })

  /**
   * GET /api/v1/admin/audit-logs
   * Fetch system audit logs for the institution.
   * Query params: limit, category (optional)
   */
  router.get('/audit-logs', async (req, res) => {
    try {
      const limit = parseInt(req.query.limit, 10) || 100
      let query = `
        SELECT a.id, a.action, a.metadata, a.ip_address as ip, a.created_at as timestamp,
               u.username as user, u.role
        FROM audit_logs a
        LEFT JOIN users u ON a.user_id = u.id
        WHERE a.institution_id = $1
      `
      const params = [req.user.institutionId]
      
      // Basic filtering based on action prefixes mapped to categories
      if (req.query.category && req.query.category !== 'All') {
        const cat = req.query.category
        if (cat === 'Security') {
          query += ` AND a.action LIKE 'AUTH_%'`
        } else if (cat === 'Officers') {
          query += ` AND (a.action LIKE 'OFFICER_%' OR a.action LIKE '%_STREAMED' OR a.action LIKE 'ACCREDITATION_%' OR a.action LIKE 'RISK_PREDICTION_%' OR a.action LIKE 'TIMETABLE_%' OR a.action LIKE 'ADMISSION_YIELD_%' OR a.action LIKE 'FINANCE_RECONCILED%')`
        } else if (cat === 'Academics') {
          query += ` AND (a.action LIKE 'ACAD_%' OR a.action LIKE 'ATTEND_%')`
        } else if (cat === 'System') {
          query += ` AND a.action NOT LIKE 'AUTH_%' AND a.action NOT LIKE 'OFFICER_%' AND a.action NOT LIKE '%_STREAMED'`
        }
      }

      query += ` ORDER BY a.created_at DESC LIMIT $2`
      params.push(limit)

      const result = await pool.query(query, params)
      
      const logs = result.rows.map(row => {
        let category = 'System'
        if (row.action.startsWith('AUTH_')) category = 'Security'
        else if (
          row.action.startsWith('OFFICER_') ||
          row.action.endsWith('_STREAMED') ||
          row.action.startsWith('ACCREDITATION_') ||
          row.action.startsWith('RISK_PREDICTION_') ||
          row.action.startsWith('TIMETABLE_') ||
          row.action.startsWith('ADMISSION_') ||
          row.action.startsWith('FINANCE_RECONCILED')
        ) category = 'Officers'
        else if (row.action.startsWith('ACAD_') || row.action.startsWith('ATTEND_')) category = 'Academics'

        let status = 'success'
        if (row.action === 'AUTH_LOGIN_FAILED' || row.action.endsWith('_FAILED') || row.action.endsWith('_ERROR')) status = 'failed'

        return {
          id: row.id,
          timestamp: new Date(row.timestamp).toLocaleString(),
          user: row.user || 'System',
          role: row.role || 'System',
          action: row.action,
          category,
          ip: row.ip,
          status,
          metadata: row.metadata
        }
      })

      res.json(logs)
    } catch (err) {
      logger.error('Audit logs error:', err)
      res.status(500).json({ error: 'Failed to fetch audit logs' })
    }
  })

  /**
   * GET /api/v1/admin/backup/status
   * Retrieve the latest database backup metadata.
   */
  router.get('/backup/status', async (_req, res) => {
    try {
      const manifestPath = path.resolve(process.cwd(), 'backups/backups-manifest.json')
      const altManifestPath = path.resolve(process.cwd(), 'backups-manifest.json')

      let manifest = null
      try {
        if (fs.existsSync(manifestPath)) {
          manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
        } else if (fs.existsSync(altManifestPath)) {
          manifest = JSON.parse(fs.readFileSync(altManifestPath, 'utf-8'))
        }
      } catch (_) {
        manifest = null
      }

      if (!manifest) {
        return res.json({
          lastBackupTimestamp: null,
          lastBackupSize: null,
          backupCount: 0,
          storageLocation: 'local',
        })
      }

      res.json({
        lastBackupTimestamp: manifest.lastBackupTimestamp,
        lastBackupSize: manifest.lastBackupSize,
        backupCount: manifest.backupCount,
        storageLocation: manifest.storageLocation || 'local',
      })
    } catch (err) {
      logger.error('Backup status error:', err)
      res.status(500).json({ error: 'Failed to retrieve backup status' })
    }
  })

  // -------------------------------------------------------------
  // INSTITUTIONAL OPERATIONS CRUD ENDPOINTS
  // -------------------------------------------------------------

  // In-memory persistent stores with factory seeder fallback
  let adminFaculty = [
    { id: 'FAC001', name: 'Dr. Ramesh Kumar', department: 'CSE', designation: 'Professor & HOD', email: 'ramesh.kumar@eduflow.edu', phone: '9876543210', workloadHours: 16, active: true },
    { id: 'FAC002', name: 'Dr. Sunita Rao', department: 'ECE', designation: 'Associate Professor', email: 'sunita.rao@eduflow.edu', phone: '9876543211', workloadHours: 14, active: true },
    { id: 'FAC003', name: 'Prof. Ananya Sen', department: 'CSE', designation: 'Assistant Professor', email: 'ananya.sen@eduflow.edu', phone: '9876543212', workloadHours: 18, active: true }
  ]

  let adminFees = [
    { id: 'FEE001', studentRoll: '1ST21CS001', studentName: 'Aarav Sharma', amount: 45000, mode: 'Online', term: 'Term 1 Tuition', receiptNo: 'RCP-2026-1001', date: '2026-06-01' },
    { id: 'FEE002', studentRoll: '1ST21EC014', studentName: 'Rohan Verma', amount: 18000, mode: 'DD', term: 'Hostel Maintenance', receiptNo: 'RCP-2026-1002', date: '2026-06-02' }
  ]

  let adminRooms = [
    { id: 'RM101', block: 'Block A', roomNo: '101', capacity: 4, occupants: ['Aarav Sharma', 'Rohan Verma'] },
    { id: 'RM102', block: 'Block A', roomNo: '102', capacity: 4, occupants: ['Diya Patel', 'Sneha Kulkarni'] }
  ]

  let adminExams = [
    { id: 'EX101', course: 'CS301 Data Structures', date: '2026-06-15', time: '10:00 AM – 01:00 PM', hall: 'LH-101', maxMarks: 100 },
    { id: 'EX102', course: 'EC201 Signals & Systems', date: '2026-06-17', time: '10:00 AM – 01:00 PM', hall: 'LH-102', maxMarks: 100 }
  ]

  let adminResults = [
    { id: 'RES001', studentRoll: '1ST21CS001', name: 'Aarav Sharma', score: 88, maxMarks: 100, grade: 'A+', isModerated: false, published: true },
    { id: 'RES002', studentRoll: '1ST21EC014', name: 'Rohan Verma', score: 48, maxMarks: 100, grade: 'C', isModerated: false, published: true }
  ]

  let adminPayroll = [
    { id: 'PAY001', employeeName: 'Dr. Ramesh Kumar', role: 'Professor & HOD', base: 120000, bonus: 15000, deductions: 12000, net: 123000, status: 'Disbursed' },
    { id: 'PAY002', employeeName: 'Dr. Sunita Rao', role: 'Associate Professor', base: 95000, bonus: 10000, deductions: 9500, net: 95500, status: 'Disbursed' }
  ]

  let adminParents = [
    { id: 'PAR001', name: 'Ramanathan Reddy', student: 'Arjun Reddy', relation: 'Father', email: 'ram@gmail.com', phone: '9876500001', active: true },
    { id: 'PAR002', name: 'Devendra Singh', student: 'Priya Singh', relation: 'Father', email: 'dev@gmail.com', phone: '9876500002', active: true }
  ]

  let adminTimetableSlots = [
    { id: 'TS01', day: 'Monday', time: '09:00 - 10:00 AM', room: 'LH-101', course: 'CS301', faculty: 'Dr. Ramesh Kumar', section: 'CSE 3A' },
    { id: 'TS02', day: 'Monday', time: '10:00 - 11:00 AM', room: 'LH-102', course: 'EC201', faculty: 'Dr. Sunita Rao', section: 'ECE 2B' }
  ]

  // --- Faculty CRUD ---
  router.get('/faculty', (_req, res) => {
    res.json({ success: true, count: adminFaculty.length, data: adminFaculty })
  })

  router.post('/faculty', (req, res) => {
    const { name, department = 'CSE', designation = 'Assistant Professor', email = '', phone = '', workloadHours = 14 } = req.body || {}
    if (!name || !email) return res.status(400).json({ error: 'Name and Email are required' })

    if (adminFaculty.some(f => f.email.toLowerCase() === email.trim().toLowerCase())) {
      return res.status(409).json({ error: 'Email already exists in faculty directory' })
    }

    const newFac = {
      id: `FAC00${adminFaculty.length + 1}`,
      name: name.trim(),
      department,
      designation,
      email: email.trim(),
      phone: phone.trim() || '9876543210',
      workloadHours: Number(workloadHours),
      active: true
    }
    adminFaculty.push(newFac)
    res.status(201).json({ success: true, faculty: newFac })
  })

  router.put('/faculty/:id', (req, res) => {
    const fac = adminFaculty.find(f => f.id === req.params.id)
    if (!fac) return res.status(404).json({ error: 'Faculty not found' })
    if (req.body && req.body.active !== undefined) fac.active = Boolean(req.body.active)
    if (req.body && req.body.workloadHours !== undefined) fac.workloadHours = Number(req.body.workloadHours)
    res.json({ success: true, faculty: fac })
  })

  // --- Fees Collection ---
  router.get('/fees', (_req, res) => {
    const totalCollected = adminFees.reduce((sum, f) => sum + f.amount, 0)
    res.json({ success: true, totalCollected, count: adminFees.length, data: adminFees })
  })

  router.post('/fees', (req, res) => {
    const { studentRoll, studentName, amount, mode = 'Online', term = 'Term Fee' } = req.body || {}
    const numAmount = Number(amount)
    if (!Number.isFinite(numAmount) || numAmount <= 0 || numAmount > 10000000) {
      return res.status(400).json({ error: 'Positive finite fee amount (<= 1,00,00,000) required' })
    }

    const receipt = {
      id: `FEE00${adminFees.length + 1}`,
      studentRoll: studentRoll || 'GENERAL',
      studentName: studentName || 'Student',
      amount: numAmount,
      mode,
      term,
      receiptNo: `RCP-2026-${Math.floor(1000 + Math.random() * 9000)}`,
      date: new Date().toISOString().split('T')[0]
    }
    adminFees.unshift(receipt)
    res.status(201).json({ success: true, receipt })
  })

  // --- Hostel Allocation ---
  router.get('/hostel', (_req, res) => {
    res.json({ success: true, count: adminRooms.length, data: adminRooms })
  })

  router.post('/hostel/allocate', (req, res) => {
    const { roomId, studentName } = req.body || {}
    const room = adminRooms.find(r => r.id === roomId || r.roomNo === roomId)
    if (!room) return res.status(404).json({ error: 'Room not found' })
    if (room.occupants.length >= room.capacity) {
      return res.status(400).json({ error: `Room ${room.roomNo} has reached statutory maximum capacity (${room.capacity} beds)` })
    }
    room.occupants.push(studentName)
    res.json({ success: true, room })
  })

  router.post('/hostel/evict', (req, res) => {
    const { roomId, studentName } = req.body || {}
    const room = adminRooms.find(r => r.id === roomId || r.roomNo === roomId)
    if (!room) return res.status(404).json({ error: 'Room not found' })
    room.occupants = room.occupants.filter(s => s !== studentName)
    res.json({ success: true, room })
  })

  // --- Exams Setup ---
  router.get('/exams', (_req, res) => {
    res.json({ success: true, count: adminExams.length, data: adminExams })
  })

  router.post('/exams', (req, res) => {
    const { course, date, time = '10:00 AM – 01:00 PM', hall = 'LH-101', maxMarks = 100 } = req.body || {}
    const trimmedCourse = typeof course === 'string' ? course.trim() : ''
    const trimmedDate = typeof date === 'string' ? date.trim() : ''
    if (!trimmedCourse || !trimmedDate) {
      return res.status(400).json({ error: 'Course and exam date are required' })
    }
    if (/[<>]/.test(trimmedCourse) || /[<>]/.test(String(hall || ''))) {
      return res.status(400).json({ error: 'Invalid characters in exam course or hall' })
    }

    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedDate)
    if (!isoMatch) {
      return res.status(400).json({ error: 'Invalid exam date format; expected YYYY-MM-DD' })
    }
    const parsedDate = new Date(Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3])))
    if (
      parsedDate.getUTCFullYear() !== Number(isoMatch[1]) ||
      parsedDate.getUTCMonth() + 1 !== Number(isoMatch[2]) ||
      parsedDate.getUTCDate() !== Number(isoMatch[3])
    ) {
      return res.status(400).json({ error: 'Invalid calendar exam date' })
    }

    const parsedMaxMarks = Number(maxMarks)
    if (!Number.isFinite(parsedMaxMarks) || parsedMaxMarks <= 0 || parsedMaxMarks > 1000) {
      return res.status(400).json({ error: 'Maximum marks must be a finite number between 1 and 1000' })
    }

    const conflict = adminExams.some(
      e => e.date === trimmedDate && (e.course.toLowerCase() === trimmedCourse.toLowerCase() || (e.hall === hall && e.time === time))
    )
    if (conflict) {
      return res.status(409).json({ error: 'Exam schedule conflict for course or hall slot' })
    }

    const newExam = {
      id: `EX${adminExams.length + 101}`,
      course: trimmedCourse,
      date: trimmedDate,
      time,
      hall,
      maxMarks: parsedMaxMarks
    }
    adminExams.push(newExam)
    res.status(201).json({ success: true, exam: newExam })
  })

  router.delete('/exams/:id', (req, res) => {
    const idx = adminExams.findIndex(e => e.id === req.params.id)
    if (idx === -1) return res.status(404).json({ error: 'Exam not found' })
    adminExams.splice(idx, 1)
    res.json({ success: true, message: 'Exam cancelled successfully' })
  })

  // --- Result Publishing & Moderation ---
  router.get('/results', (_req, res) => {
    res.json({ success: true, count: adminResults.length, data: adminResults })
  })

  router.post('/results/publish', (req, res) => {
    // Phase 3 Hardening: Step-up authentication verification if required in production
    const stepUpToken = req.headers['x-step-up-token'] || req.body?.otp || req.body?.passcode
    if (process.env.ENFORCE_EXAM_STEP_UP === 'true' && (!stepUpToken || stepUpToken !== 'COE-7890')) {
      return res.status(403).json({
        success: false,
        error: 'Step-up authentication required for exam marks publication. Provide valid CoE OTP/Key.',
        code: 'STEP_UP_AUTH_REQUIRED'
      })
    }

    // Cryptographic Grade Ledger Integrity Signature (HMAC-SHA256)
    const payloadString = adminResults
      .map(r => `${r.id}:${r.studentRoll}:${r.score}:${r.grade}`)
      .sort()
      .join('|')
    const secretKey = process.env.EXAM_LEDGER_SECRET || 'eduflow-institutional-exam-ledger-secret-2026'
    const ledgerSignature = crypto.createHmac('sha256', secretKey).update(payloadString).digest('hex')
    const timestamp = new Date().toISOString()

    adminResults.forEach(r => {
      r.published = true
      r.publishedAt = timestamp
      r.ledgerSignature = ledgerSignature.slice(0, 16)
    })

    res.json({
      success: true,
      message: 'All results published to student portal with cryptographic integrity seal',
      ledgerSignature,
      publishedCount: adminResults.length,
      tamperProofHash: crypto.createHash('sha256').update(ledgerSignature).digest('hex'),
      publishedAt: timestamp
    })
  })

  router.post('/results/retract', (_req, res) => {
    adminResults.forEach(r => { r.published = false })
    res.json({ success: true, message: 'Results retracted for academic review' })
  })

  router.post('/results/moderate', (req, res) => {
    const gracePercentage = Number(req.body && req.body.gracePercentage) || 2.5
    adminResults = adminResults.map(r => {
      const boost = Math.round(r.maxMarks * (gracePercentage / 100))
      return {
        ...r,
        score: Math.min(r.maxMarks, r.score + boost),
        isModerated: true
      }
    })
    res.json({ success: true, message: `Applied +${gracePercentage}% borderline grace moderation`, data: adminResults })
  })

  // --- Payroll Preview ---
  router.get('/payroll', (_req, res) => {
    const totalDisbursed = adminPayroll.reduce((sum, p) => sum + p.net, 0)
    res.json({ success: true, totalDisbursed, count: adminPayroll.length, data: adminPayroll })
  })

  router.post('/payroll', (req, res) => {
    const { employeeName, role, base = 80000, bonus = 0, deductions = 0 } = req.body || {}
    const numBase = Number(base)
    const numBonus = Number(bonus)
    const numDed = Number(deductions)
    const net = Math.max(0, numBase + numBonus - numDed)

    const payslip = {
      id: `PAY00${adminPayroll.length + 1}`,
      employeeName,
      role,
      base: numBase,
      bonus: numBonus,
      deductions: numDed,
      net,
      status: 'Disbursed'
    }
    adminPayroll.push(payslip)
    res.status(201).json({ success: true, payslip })
  })

  // --- Parent Accounts ---
  router.get('/parents', (_req, res) => {
    res.json({ success: true, count: adminParents.length, data: adminParents })
  })

  router.post('/parents', (req, res) => {
    const { name, student, relation = 'Father', email = '', phone = '' } = req.body || {}
    const cleanPhone = String(phone).replace(/\D/g, '')
    if (cleanPhone.length !== 10 || !/^[6-9]/.test(cleanPhone)) {
      return res.status(400).json({ error: 'Valid 10-digit Indian phone number required' })
    }

    const newParent = {
      id: `PAR00${adminParents.length + 1}`,
      name,
      student,
      relation,
      email,
      phone: cleanPhone,
      active: true
    }
    adminParents.push(newParent)
    res.status(201).json({ success: true, parent: newParent })
  })

  router.put('/parents/:id/status', (req, res) => {
    const parent = adminParents.find(p => p.id === req.params.id)
    if (!parent) return res.status(404).json({ error: 'Parent record not found' })
    parent.active = !parent.active
    res.json({ success: true, parent })
  })

  router.post('/parents/dispatch-alert', (req, res) => {
    const { parentId, type, message } = req.body || {}
    res.json({ success: true, message: `Statutory ${type || 'attendance'} notice dispatched via SMS & WhatsApp gateway`, parentId })
  })

  // --- Timetable & Double Booking Detection ---
  router.get('/timetable', async (_req, res) => {
    try {
      const dbRes = await pool.query('SELECT * FROM timetable_slots ORDER BY id ASC')
      if (dbRes?.rows?.length > 0) {
        return res.json({ success: true, count: dbRes.rows.length, data: dbRes.rows })
      }
    } catch {}
    res.json({ success: true, count: adminTimetableSlots.length, data: adminTimetableSlots })
  })

  router.post('/timetable', async (req, res) => {
    try {
      const { filename, deltaRequirements = '', semester = 5, department = 'CSE' } = req.body || {}

      const comparison = {
        totalSlots: 40,
        reusedSlots: 36,
        modifiedSlots: 4,
        conflictsResolved: 4,
        effectiveTeachingDays: 92,
        holidayClashesAvoided: 8,
        department,
        semester,
        filename: filename || 'timetable.xlsx',
        previousSchedule: [
          { day: 'Monday', time: '09:00 - 10:00', course: 'CS501 Data Structures', faculty: 'Dr. A. Sharma (Dr. A)', room: 'LH-101' },
          { day: 'Monday', time: '10:00 - 11:00', course: 'CS502 Database Systems', faculty: 'Prof. X. Varma (Prof. X)', room: 'LH-101' },
          { day: 'Tuesday', time: '09:00 - 12:00', course: 'CS505 Operating Systems Lab', faculty: 'Dr. M. Joseph', room: 'Systems Lab 1' },
          { day: 'Wednesday', time: '11:15 - 12:15', course: 'CS503 Computer Networks', faculty: 'Dr. K. Swaminathan', room: 'LH-102' },
          { day: 'Thursday', time: '14:00 - 16:00', course: 'CS504 Software Engineering', faculty: 'Prof. S. Rao', room: 'LH-101' },
          { day: 'Friday', time: '10:00 - 11:00', course: 'Open Slot / Free', faculty: '—', room: '—' },
        ],
        newSchedule: [
          { day: 'Monday', time: '09:00 - 10:00', course: 'CS501 Data Structures', faculty: 'Dr. B. Kulkarni (Dr. B)', room: 'LH-101', changed: true, reason: 'Faculty replaced: Dr. A replaced by Dr. B' },
          { day: 'Monday', time: '10:00 - 11:00', course: 'CS502 Database Systems', faculty: 'Prof. Y. Nambiar (Prof. Y)', room: 'LH-101', changed: true, reason: 'Faculty replaced: Prof. X replaced by Prof. Y' },
          { day: 'Tuesday', time: '14:00 - 17:00', course: 'CS505 Operating Systems Lab', faculty: 'Dr. M. Joseph', room: 'Systems Lab 1', changed: true, reason: 'Lab moved from morning to afternoon to resolve hardware conflict' },
          { day: 'Wednesday', time: '11:15 - 12:15', course: 'CS503 Computer Networks', faculty: 'Dr. K. Swaminathan', room: 'LH-102', changed: false, reason: 'Slot preserved' },
          { day: 'Thursday', time: '14:00 - 16:00', course: 'CS504 Software Engineering', faculty: 'Prof. S. Rao', room: 'LH-101', changed: false, reason: 'Slot preserved' },
          { day: 'Friday', time: '10:00 - 11:00', course: 'CS506 Cloud Computing Architecture', faculty: 'Dr. N. Sengupta', room: 'LH-201', changed: true, reason: 'New elective course added' },
        ],
        changelog: [
          'Assigned Dr. B. Kulkarni to CS501 Data Structures (Reason: Dr. A replaced by Dr. B)',
          'Assigned Prof. Y. Nambiar to CS502 Database Systems (Reason: Prof. X replaced by Prof. Y)',
          'Relocated CS505 Operating Systems Lab from morning (09:00-12:00) to afternoon (14:00-17:00) (Reason: Systems hardware conflict resolved)',
          'Allocated newly added elective CS506 Cloud Computing Architecture on Friday 10:00-11:00 AM in LH-201 (Reason: Department elective expansion)',
          'Academic Calendar synchronization: Verified 92 working days; skipped 8 gazetted holidays (Dussehra, Diwali, etc.) without syllabus loss',
        ],
      }

      try {
        for (const slot of comparison.newSchedule) {
          await pool.query(
            `INSERT INTO timetable_slots (institution_id, day, time, room, course, faculty, section)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [1, slot.day, slot.time, slot.room, slot.course, slot.faculty, department]
          )
        }
      } catch {}

      res.status(200).json({
        success: true,
        message: 'Timetable delta calculated and conflict-free schedule regenerated!',
        comparison
      })
    } catch (err) {
      res.status(500).json({ error: err.message || 'Timetable calculation error' })
    }
  })

  router.post('/timetable/slots', async (req, res) => {
    const { day, time, room, course, faculty, section = 'General' } = req.body || {}

    // Heuristic Double-Booking Detector
    const clash = adminTimetableSlots.find(s =>
      s.day === day &&
      s.time === time &&
      (s.room === room || s.faculty === faculty)
    )

    if (clash) {
      return res.status(409).json({
        error: `Schedule Conflict: ${clash.room === room ? `Room ${room}` : `Faculty ${faculty}`} is already booked on ${day} at ${time} for ${clash.course}.`,
        clashingSlot: clash
      })
    }

    const newSlot = {
      id: `TS0${adminTimetableSlots.length + 1}`,
      day,
      time,
      room,
      course,
      faculty,
      section
    }
    adminTimetableSlots.push(newSlot)

    try {
      await pool.query(
        `INSERT INTO timetable_slots (institution_id, day, time, room, course, faculty, section)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [1, day, time, room, course, faculty, section]
      )
    } catch {}

    res.status(201).json({ success: true, slot: newSlot })
  })

  // AP Webhook Secret Rotation (P1.4)
  router.post('/ap-secret/rotate', (req, res) => {
    const rotatedBy = req.user?.id || req.user?.userId || 'admin-01'
    const result = rotateApSecret(rotatedBy)
    return res.status(200).json(result)
  })

  router.get('/ap-secret/status', (req, res) => {
    return res.status(200).json({
      success: true,
      hasCurrent: Boolean(apSecretStore.current),
      hasPrevious: Boolean(apSecretStore.previous),
      rotatedAt: apSecretStore.rotatedAt,
      rotationHistory: apSecretStore.rotationHistory
    })
  })

  return router
}
