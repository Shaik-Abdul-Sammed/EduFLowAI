/**
 * Session Timeout Middleware
 * Enforces configured session duration (e.g. 15, 30, 60 minutes) based on lastActivity in token/session
 */
import jwt from 'jsonwebtoken'

export function sessionTimeout(timeoutMinutes = 30) {
  const maxInactivityMs = timeoutMinutes * 60 * 1000

  return (req, res, next) => {
    let activeUser = req.user
    if (!activeUser && req.headers?.authorization?.startsWith('Bearer ')) {
      try {
        const token = req.headers.authorization.slice(7).trim()
        const secret = process.env.JWT_SECRET || 'eduflow-secure-secret-key-123'
        activeUser = jwt.verify(token, secret)
      } catch {
        // Invalid/expired tokens are handled by authMiddleware
      }
    }
    // If request has decoded user with lastActivity
    if (activeUser && activeUser.lastActivity) {
      const now = Date.now()
      const lastActivityTime = Number(activeUser.lastActivity)
      
      if (now - lastActivityTime > maxInactivityMs) {
        return res.status(401).json({
          error: 'Session timed out due to inactivity. Please log in again.',
          code: 'SESSION_TIMEOUT'
        })
      }
    }
    next()
  }
}
