import crypto from 'node:crypto'
import { pool } from '../db/pool.js'

function hashTokenValue(rawOrHash) {
  const s = String(rawOrHash || '')
  return /^[a-f0-9]{64}$/i.test(s) ? s.toLowerCase() : crypto.createHash('sha256').update(s).digest('hex')
}

export class UserRepository {
  static async findByUsernameOrEmail(institutionId, identifier) {
    const isNumericId = institutionId !== undefined && institutionId !== null && institutionId !== 'demo' && !isNaN(Number(institutionId))
    if (isNumericId) {
      const result = await pool.query(
        `SELECT u.*, i.name as inst_name, i.subscription_tier, i.primary_color, i.secondary_color, i.logo_url 
         FROM users u 
         LEFT JOIN institutions i ON u.institution_id = i.id 
         WHERE u.institution_id = $1 AND (LOWER(u.username) = LOWER($2) OR LOWER(u.email) = LOWER($2))`,
        [Number(institutionId), identifier]
      )
      if (result.rows[0]) return result.rows[0]
    }
    const result = await pool.query(
      `SELECT u.*, i.name as inst_name, i.subscription_tier, i.primary_color, i.secondary_color, i.logo_url 
       FROM users u 
       LEFT JOIN institutions i ON u.institution_id = i.id 
       WHERE (LOWER(u.username) = LOWER($1) OR LOWER(u.email) = LOWER($1))`,
      [identifier]
    )
    return result.rows[0]
  }

  static async findByUsername(institutionId, identifier) {
    return UserRepository.findByUsernameOrEmail(institutionId, identifier)
  }

  static async findByEmail(institutionId, email) {
    return UserRepository.findByUsernameOrEmail(institutionId, email)
  }

  static async findById(id) {
    const result = await pool.query('SELECT * FROM users WHERE id = $1', [id])
    return result.rows[0]
  }

  static async createUser({ institutionId, role, email, username, passwordHash, name, firstName, lastName }) {
    const effectiveEmail = email || username
    const effectiveUsername = username || effectiveEmail
    const fullName = name || [firstName, lastName].filter(Boolean).join(' ') || 'User'
    const first = firstName || fullName
    const last = lastName || ''
    const result = await pool.query(
      `INSERT INTO users (institution_id, role, username, email, password_hash, name, first_name, last_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, role, username, email, name, first_name, last_name`,
      [institutionId, role, effectiveUsername, effectiveEmail, passwordHash, fullName, first, last]
    )
    return result.rows[0]
  }

  static async saveRefreshToken(userId, tokenHash, expiresAt) {
    await pool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [userId, hashTokenValue(tokenHash), expiresAt]
    )
  }

  static async findRefreshToken(userId, tokenHash) {
    const result = await pool.query(
      `SELECT * FROM refresh_tokens 
       WHERE user_id = $1 AND token_hash = $2 AND revoked = FALSE AND expires_at > NOW()`,
      [userId, hashTokenValue(tokenHash)]
    )
    return result.rows[0]
  }

  static async revokeRefreshToken(userId, tokenHash) {
    await pool.query(
      `UPDATE refresh_tokens SET revoked = TRUE 
       WHERE user_id = $1 AND token_hash = $2`,
      [userId, hashTokenValue(tokenHash)]
    )
  }

  static async logAudit(institutionId, userId, action, ipAddress, userAgent, metadata = {}) {
    try {
      const isUuid = typeof userId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)
      const validUserId = isUuid ? userId : null
      await pool.query(
        `INSERT INTO audit_logs (institution_id, user_id, action, ip_address, user_agent, metadata)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [institutionId, validUserId, action, ipAddress, userAgent, metadata]
      )
    } catch {
      // Non-fatal logging failure
    }
  }
}
