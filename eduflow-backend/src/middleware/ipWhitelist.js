/**
 * IP Whitelist Middleware
 * When enabled in institution settings, restricts access to designated network CIDRs / IP addresses
 */
export function ipWhitelist(allowedIps = []) {
  return (req, res, next) => {
    // If no whitelist configured or empty, pass through
    if (!allowedIps || allowedIps.length === 0) {
      return next()
    }

    const rawClientIp = req.ip || req.socket?.remoteAddress || req.connection?.remoteAddress || ''
    const normalizedClient = String(rawClientIp).split(',')[0].trim().replace(/^::ffff:/i, '')

    const isAllowed = allowedIps.some((entry) => {
      const target = String(entry || '').trim().replace(/^::ffff:/i, '')
      if (!target) return false
      if (target === '*') return true
      if (normalizedClient === target) return true
      if ((target === '127.0.0.1' || target === '::1') && (normalizedClient === '127.0.0.1' || normalizedClient === '::1')) {
        return true
      }
      return false
    })

    if (!isAllowed) {
      return res.status(403).json({
        error: 'Access denied: Client IP address not in institution whitelist.',
        code: 'IP_NOT_WHITELISTED',
        ip: normalizedClient
      })
    }

    next()
  }
}
