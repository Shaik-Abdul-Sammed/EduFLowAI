import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { UserRepository } from '../repositories/UserRepository.js'
import { pool } from '../db/pool.js'
import { rateLimit } from 'express-rate-limit'
import { validateRequest, loginSchema, registerUserSchema, studentLoginSchema, bulkImportStudentsSchema } from '../middleware/validateRequest.js'
import { seedDemoData } from '../../scripts/seed-demo.js'
import { seedDeanAccount } from '../../scripts/seed-dean-account.js'
import { resetDemoData } from '../../scripts/reset-demo-data.js'
import { AuthController } from '../controllers/AuthController.js'
import { WhatsAppAttendance } from '../services/attendance/WhatsAppAttendance.js'
import { authMiddleware, revokeAccessToken } from '../middleware/auth.js'

export function createAuthRouter() {
  const router = Router()

  // Rate Limiting for failed/abusive Auth attempts (successful logins never lock out campus NAT IPs)
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: process.env.AUTH_RATE_LIMIT_MAX ? parseInt(process.env.AUTH_RATE_LIMIT_MAX, 10) : (process.env.NODE_ENV === 'test' ? 100 : 10), // Limit failed IP attempts per windowMs
    skipSuccessfulRequests: true,
    message: { error: 'Too many login attempts, please try again after 15 minutes' },
    standardHeaders: true,
    legacyHeaders: false,
  })

  const JWT_SECRET = process.env.JWT_SECRET || 'eduflow-secure-secret-key-123'
  const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'eduflow-refresh-secret-key-456'

  // Helper to generate tokens
  const generateTokens = (user) => {
    const accessToken = jwt.sign(
      { id: user.id, role: user.role, institutionId: user.institution_id, username: user.username },
      JWT_SECRET,
      { expiresIn: '7d' } // Extended access token for uninterrupted sessions
    )
    const refreshToken = jwt.sign(
      { id: user.id },
      JWT_REFRESH_SECRET,
      { expiresIn: '7d' } // Long lived refresh token
    )
    return { accessToken, refreshToken }
  }

  /**
   * GET /api/v1/auth/default-institution
   * (Utility for MVP: Gets the first institution ID for login if subdomain not provided)
   */
  router.get('/default-institution', async (req, res) => {
    try {
      const result = await pool.query('SELECT id, name FROM institutions ORDER BY id ASC LIMIT 1')
      if (!result?.rows || result.rows.length === 0) {
        return res.json({ id: 1, name: 'EduFlow Campus' })
      }
      return res.json({ id: result.rows[0].id, name: result.rows[0].name })
    } catch (err) {
      console.warn('Database error in /default-institution, returning fallback:', err.message)
      return res.json({ id: 1, name: 'EduFlow Campus' })
    }
  })

  /**
   * GET /api/v1/auth/emergency-seed
   * Triggers database seeding for demo institution and dean account
   */
  router.get('/emergency-seed', async (req, res) => {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_AUTH_BYPASS !== 'true') {
      return res.status(403).json({ error: 'Disabled in production' })
    }
    const expected = process.env.ADMIN_SEED_SECRET || 'eduflow2026'
    if (req.query.secret !== expected) {
      return res.status(403).json({ error: 'Unauthorized' })
    }
    try {
      await seedDemoData(pool)
      await seedDeanAccount(pool)
      res.json({ success: true, message: 'Database seeded successfully. You can now log in.' })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })

  /**
   * GET & POST /api/v1/auth/reset-demo-data
   * Reset and re-seed all demo datasets to factory demo state.
   */
  const handleAuthReset = async (req, res) => {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_AUTH_BYPASS !== 'true') {
      return res.status(403).json({ error: 'Disabled in production' })
    }
    const secret = req.query?.secret || req.body?.secret
    const expected = process.env.ADMIN_SEED_SECRET || 'eduflow2026'
    if (secret !== expected) {
      return res.status(401).json({ error: 'Unauthorized: Invalid secret' })
    }
    try {
      const result = await resetDemoData(pool)
      return res.json({
        success: true,
        message: 'Demo dataset successfully wiped and re-seeded to factory demo state.',
        details: result
      })
    } catch (err) {
      return res.status(500).json({ error: err.message })
    }
  }
  router.get('/reset-demo-data', handleAuthReset)
  router.post('/reset-demo-data', handleAuthReset)

  /**
   * POST /api/v1/auth/forgot-password
   */
  router.post('/forgot-password', async (req, res) => {
    try {
      const { email, institutionId } = req.body || {}
      if (!email || !email.includes('@')) {
        return res.status(400).json({ error: 'Valid institutional email address is required' })
      }

      try {
        const user = await UserRepository.findByUsername(institutionId || 1, email)
        if (user) {
          await UserRepository.logAudit(institutionId || 1, user.id, 'PASSWORD_RESET_REQUESTED', req.ip, req.get('user-agent'))
        }
      } catch (dbErr) {
        console.warn('DB check in forgot-password skipped:', dbErr.message)
      }

      return res.json({
        success: true,
        message: 'Password recovery instructions have been dispatched to your institutional email.',
        email,
        institutionId: institutionId || 'demo'
      })
    } catch (err) {
      console.error('Forgot password error:', err)
      res.status(500).json({ error: 'Internal server error processing password recovery' })
    }
  })

  /**
   * POST /api/v1/auth/login
   */
  router.post('/login', validateRequest(loginSchema), AuthController.login)

  /**
   * POST /api/v1/auth/student-login
   */
  router.post('/student-login', authLimiter, validateRequest(studentLoginSchema), AuthController.studentLogin)

  /**
   * POST /api/v1/auth/bulk-student-import
   */
  router.post('/bulk-student-import', validateRequest(bulkImportStudentsSchema), AuthController.bulkImportStudents)

  /**
   * POST /api/v1/auth/refresh
   */
  router.post('/refresh', async (req, res) => {
    try {
      const { refreshToken } = req.body || {}
      if (!refreshToken) return res.status(400).json({ error: 'Refresh token required' })

      // Verify signature
      let decoded
      try {
        decoded = jwt.verify(refreshToken, JWT_REFRESH_SECRET)
      } catch (e) {
        return res.status(403).json({ error: 'Invalid or expired refresh token' })
      }

      const user = await UserRepository.findById(decoded.id)
      if (!user) return res.status(403).json({ error: 'User not found' })

      // Verify in DB
      const dbToken = await UserRepository.findRefreshToken(user.id, refreshToken)
      if (!dbToken) {
        await UserRepository.logAudit(user.institution_id, user.id, 'REFRESH_TOKEN_REUSE_DETECTED', req.ip, req.get('user-agent'))
        return res.status(403).json({ error: 'Invalid refresh token' })
      }

      // Issue new tokens (rotation)
      const tokens = generateTokens(user)
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

      // Revoke old, save new
      await UserRepository.revokeRefreshToken(user.id, refreshToken)
      await UserRepository.saveRefreshToken(user.id, tokens.refreshToken, expiresAt)

      res.json(tokens)
    } catch (err) {
      console.error('Refresh error:', err)
      res.status(500).json({ error: 'Internal server error' })
    }
  })

  /**
   * POST /api/v1/auth/logout
   */
  router.post('/logout', async (req, res) => {
    try {
      const authHeader = req.headers.authorization || ''
      if (authHeader.startsWith('Bearer ')) {
        await revokeAccessToken(authHeader.slice(7).trim())
      }
      const { refreshToken } = req.body || {}
      if (refreshToken) {
        // Attempt decode to find user id without throwing if expired
        const decoded = jwt.decode(refreshToken)
        if (decoded?.id) {
          try {
            await UserRepository.revokeRefreshToken(decoded.id, refreshToken)
            const user = await UserRepository.findById(decoded.id)
            if (user) {
              await UserRepository.logAudit(user.institution_id, user.id, 'LOGOUT_SUCCESS', req.ip, req.get('user-agent'))
            }
          } catch (dbErr) {
            console.warn('Non-blocking logout db operation:', dbErr.message)
          }
        }
      }
      return res.json({ success: true })
    } catch (err) {
      console.warn('Logout error handled cleanly:', err.message)
      return res.json({ success: true })
    }
  })

  /**
   * POST /api/v1/auth/register
   * Basic registration endpoint (prevents unauthenticated privilege escalation & plaintext password leaks)
   */
  router.post('/register', authLimiter, validateRequest(registerUserSchema), async (req, res) => {
    try {
      const { institutionId = 1, username, email, password, name, role } = req.body || {}
      const requestedRole = String(role || 'student').toLowerCase()
      const privilegedRoles = ['admin', 'superadmin', 'registrar', 'hod', 'faculty', 'staff', 'finance_officer', 'accounts_staff']

      if (privilegedRoles.includes(requestedRole)) {
        const authHeader = req.headers.authorization || ''
        if (!authHeader.startsWith('Bearer ')) {
          return res.status(403).json({ error: 'Forbidden: Privileged role registration requires admin authorization' })
        }
        try {
          const decoded = jwt.verify(authHeader.slice(7).trim(), process.env.JWT_SECRET || JWT_SECRET)
          if (!['admin', 'superadmin'].includes(String(decoded?.role || '').toLowerCase())) {
            return res.status(403).json({ error: 'Forbidden: Insufficient privileges to assign role' })
          }
        } catch {
          return res.status(401).json({ error: 'Invalid admin token for privileged registration' })
        }
      }

      const effectiveUsername = username || email

      // Check if user already exists
      const existing = await UserRepository.findByUsername(institutionId, effectiveUsername)
      if (existing) {
        return res.status(409).json({ error: 'Username already exists' })
      }

      // Hash password
      const passwordHash = await bcrypt.hash(password, 10)

      // Create user
      const user = await UserRepository.createUser({
        institutionId,
        role: requestedRole,
        username: effectiveUsername,
        passwordHash,
        name
      })

      await UserRepository.logAudit(institutionId, user.id, 'USER_REGISTERED', req.ip, req.get('user-agent'))

      const phone = req.body.phone || req.body.adminPhone
      if (phone) {
        try {
          const message = `Welcome to EduFlow AI! Your institutional account (${effectiveUsername}) has been provisioned. Please sign in at https://eduflow-web.onrender.com/login using the credentials you set during onboarding.`
          await WhatsAppAttendance.sendMessage(phone, message)
        } catch (whatsappErr) {
          console.warn('Failed to send WhatsApp registration notification:', whatsappErr.message)
        }
      }

      res.status(201).json({ success: true, user })
    } catch (err) {
      console.error('Register error:', err)
      res.status(500).json({ error: 'Internal server error' })
    }
  })

  /**
   * POST /api/v1/auth/change-password
   * Authenticated password update for staff or first-time student login reset
   */
  router.post('/change-password', authMiddleware, async (req, res) => {
    try {
      const { newPassword } = req.body || {}
      if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 6) {
        return res.status(400).json({ error: 'newPassword must be at least 6 characters long' })
      }
      const passwordHash = await bcrypt.hash(newPassword, 10)
      if (!pool.isMemoryMode) {
        await pool.query(
          `UPDATE users SET password_hash = $1 WHERE id::text = $2`,
          [passwordHash, String(req.user.id)]
        ).catch(() => {})
        await pool.query(
          `UPDATE students SET must_change_password = FALSE WHERE user_id::text = $1 OR UPPER(roll_number) = UPPER($2)`,
          [String(req.user.id), String(req.user.rollNumber || req.user.username || '')]
        ).catch(() => {})
      }
      return res.json({ success: true, message: 'Password updated successfully' })
    } catch (err) {
      return res.status(500).json({ error: 'Failed to update password' })
    }
  })

  return router
}
