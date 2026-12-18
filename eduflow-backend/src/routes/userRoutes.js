import { Router } from 'express'
import { authMiddleware } from '../middleware/auth.js'
import { pool } from '../db/pool.js'
import { adminStudents, sanitizePhotoInput, upsertRosterStudentPhoto } from '../services/studentRosterStore.js'
import { setPrivacyConsent } from '../services/presence.js'

export function createUserRouter() {
  const router = Router()
  router.use(authMiddleware)

  /**
   * GET /api/v1/user/dashboard-perks
   * Returns active features and perks based on user role and institution plan.
   */
  router.get('/dashboard-perks', async (req, res) => {
    try {
      // In a real app, query the database based on institution plan
      const perks = [
        { icon: '📍', title: 'Live User Tracking', subtitle: 'Real-time location enabled.' },
        { icon: '📄', title: 'AI Reports', subtitle: 'Smart analytics activated.' },
        { icon: '🎯', title: 'Placement Radar', subtitle: 'Career matching active.' },
        { icon: '📈', title: 'Student Analytics', subtitle: 'Deep insights unlocked.' },
        { icon: '📚', title: 'Mock Interviews', subtitle: 'AI interview prep ready.' },
        { icon: '🧾', title: 'Resume Builder', subtitle: 'Auto CV generation on.' },
        { icon: '🤖', title: 'AI Assistant', subtitle: '24/7 administrative help.' }
      ]
      res.json({ perks })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to fetch perks' })
    }
  })

  /**
   * GET /api/v1/user/profile
   * Returns authenticated user profile details.
   */
  router.get('/profile', async (req, res) => {
    try {
      const userId = req.user?.id
      if (!userId) return res.status(401).json({ error: 'Unauthorized' })

      const rosterMatch = adminStudents.find(
        s =>
          String(s.id) === String(userId) ||
          (req.user?.rollNumber && String(s.roll || '').toLowerCase() === String(req.user.rollNumber).toLowerCase()) ||
          (req.user?.email && String(s.email || '').toLowerCase() === String(req.user.email).toLowerCase())
      )

      try {
        const result = await pool.query(
          `SELECT id, email, first_name, last_name, name, role, phone, address, preferences,
                  COALESCE(photo_url, '') AS photo_url, metadata
           FROM users WHERE CAST(id AS TEXT) = $1 LIMIT 1`,
          [String(userId)]
        )
        if (result.rows && result.rows.length > 0) {
          const row = result.rows[0]
          const resolvedPhoto = row.photo_url || rosterMatch?.photoUrl || ''
          return res.json({
            success: true,
            user: {
              ...row,
              rollNumber: req.user?.rollNumber || row.metadata?.rollNumber || rosterMatch?.roll,
              photoUrl: resolvedPhoto,
            }
          })
        }
      } catch {
        // Fallback when running without photo_url column or in memory mode
        try {
          const result = await pool.query(
            'SELECT id, email, first_name, last_name, role, phone, address, preferences FROM users WHERE id = $1',
            [userId]
          )
          if (result.rows && result.rows.length > 0) {
            return res.json({
              success: true,
              user: { ...result.rows[0], photoUrl: rosterMatch?.photoUrl || '' }
            })
          }
        } catch {}
      }

      return res.json({
        success: true,
        user: {
          id: userId,
          email: req.user?.email || rosterMatch?.email || 'user@demo.edu',
          first_name: req.user?.name?.split(' ')[0] || 'Demo',
          last_name: req.user?.name?.split(' ')[1] || 'User',
          role: req.user?.role || 'admin',
          rollNumber: req.user?.rollNumber || rosterMatch?.roll,
          phone: rosterMatch?.phone || '+91 98765 43210',
          address: 'Main Campus',
          photoUrl: rosterMatch?.photoUrl || '',
          preferences: { emailNotifications: true, smsAlerts: true }
        }
      })
    } catch {
      res.status(500).json({ error: 'Failed to fetch user profile' })
    }
  })

  /**
   * PUT /api/v1/user/profile
   * Updates user profile fields (phone, address, preferences, name, photoUrl).
   */
  router.put('/profile', async (req, res) => {
    try {
      const userId = req.user?.id
      if (!userId) return res.status(401).json({ error: 'Unauthorized' })

      const { phone, address, preferences, firstName, lastName, name, photoUrl, rollNumber, section } = req.body || {}

      let validatedPhotoUrl
      if (photoUrl !== undefined) {
        const photoCheck = sanitizePhotoInput(photoUrl)
        if (!photoCheck.ok) {
          return res.status(400).json({ error: photoCheck.error })
        }
        validatedPhotoUrl = photoCheck.value
      }

      const targetRoll = rollNumber || req.user?.rollNumber || req.user?.username
      const displayName = name || [firstName, lastName].filter(Boolean).join(' ') || req.user?.name || 'User'

      if (validatedPhotoUrl !== undefined && (req.user?.role === 'student' || targetRoll)) {
        const synced = upsertRosterStudentPhoto({
          id: req.user?.role === 'student' && /^STU/i.test(String(userId)) ? userId : undefined,
          rollNumber: targetRoll,
          name: displayName,
          email: req.user?.email,
          section: section || req.user?.section,
          phone,
          photoUrl: validatedPhotoUrl,
          dpdpConsent: true,
        })
        if (validatedPhotoUrl) {
          setPrivacyConsent({ studentId: synced.id, consented: true, policyVersion: '2026.1' })
          if (synced.roll) {
            setPrivacyConsent({ studentId: synced.roll, consented: true, policyVersion: '2026.1' })
          }
        }
      }

      try {
        const result = await pool.query(
          `UPDATE users
           SET phone = COALESCE($1, phone),
               address = COALESCE($2, address),
               preferences = COALESCE($3, preferences),
               first_name = COALESCE($4, first_name),
               last_name = COALESCE($5, last_name),
               photo_url = CASE WHEN $7::boolean THEN $8 ELSE photo_url END,
               updated_at = NOW()
           WHERE CAST(id AS TEXT) = $6
           RETURNING id, email, first_name, last_name, name, role, phone, address, preferences, photo_url`,
          [
            phone || null,
            address || null,
            preferences ? JSON.stringify(preferences) : null,
            firstName || null,
            lastName || null,
            String(userId),
            validatedPhotoUrl !== undefined,
            validatedPhotoUrl ?? null,
          ]
        )
        if (validatedPhotoUrl !== undefined && targetRoll) {
          await pool.query(
            `UPDATE demo_students SET photo_url = $1, dpdp_consent = TRUE WHERE LOWER(roll_number) = LOWER($2)`,
            [validatedPhotoUrl, String(targetRoll)]
          ).catch(() => {})
          await pool.query(
            `UPDATE students SET photo_url = $1 WHERE LOWER(roll_number) = LOWER($2)`,
            [validatedPhotoUrl, String(targetRoll)]
          ).catch(() => {})
        }
        if (result.rows && result.rows.length > 0) {
          const row = result.rows[0]
          return res.json({
            success: true,
            message: 'Profile updated successfully',
            user: { ...row, photoUrl: row.photo_url || validatedPhotoUrl || '' }
          })
        }
      } catch {
        // Fallback when photo_url column isn't created yet
        try {
          const result = await pool.query(
            `UPDATE users
             SET phone = COALESCE($1, phone),
                 address = COALESCE($2, address),
                 preferences = COALESCE($3, preferences),
                 first_name = COALESCE($4, first_name),
                 last_name = COALESCE($5, last_name),
                 updated_at = NOW()
             WHERE id = $6
             RETURNING id, email, first_name, last_name, role, phone, address, preferences`,
            [phone || null, address || null, preferences ? JSON.stringify(preferences) : null, firstName || null, lastName || null, userId]
          )
          if (result.rows && result.rows.length > 0) {
            return res.json({
              success: true,
              message: 'Profile updated successfully',
              user: { ...result.rows[0], photoUrl: validatedPhotoUrl ?? '' }
            })
          }
        } catch {}
      }

      return res.json({
        success: true,
        message: 'Profile updated successfully',
        user: {
          id: userId,
          email: req.user?.email || 'user@demo.edu',
          first_name: firstName || req.user?.name?.split(' ')[0] || 'Demo',
          last_name: lastName || req.user?.name?.split(' ')[1] || 'User',
          role: req.user?.role || 'admin',
          rollNumber: targetRoll,
          phone: phone || '+91 98765 43210',
          address: address || 'Main Campus',
          photoUrl: validatedPhotoUrl ?? '',
          preferences: preferences || { emailNotifications: true, smsAlerts: true }
        }
      })
    } catch {
      res.status(500).json({ error: 'Failed to update user profile' })
    }
  })

  return router
}
