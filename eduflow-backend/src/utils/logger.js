import pino from 'pino'

export const pinoInstance = pino({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'password', 'token', 'accessToken', 'refreshToken', 'authorization', 'secret', 'apiKey',
      'dob', 'dateOfBirth', 'phone', 'mobile', 'email', 'rollNumber', 'roll_number', 'guardianPhone', 'aadhaar', 'pan',
      '*.password', '*.token', '*.authorization', '*.secret', '*.apiKey',
      '*.dob', '*.dateOfBirth', '*.phone', '*.mobile', '*.email', '*.rollNumber', '*.roll_number', '*.guardianPhone', '*.aadhaar', '*.pan',
      'req.headers.authorization', 'req.headers.cookie', 'req.headers["x-admin-secret"]', 'req.headers["x-api-key"]',
    ],
    censor: '[REDACTED]',
  },
})

export function redactPIIString(input = '') {
  return String(input || '')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]')
    .replace(/(?:\+?91[\s-]?|\b)[6-9]\d{9}\b/g, '[REDACTED_PHONE]')
    .replace(/\b(?:19|20)\d{2}[-/](?:0[1-9]|1[0-2])[-/](?:0[1-9]|[12]\d|3[01])\b/g, '[REDACTED_DOB]')
    .replace(/([?&](?:secret|token|password|apikey|api_key|email|phone|dob)=)[^&\s]+/gi, '$1[REDACTED]')
}

export const logger = pinoInstance

export function createLogger(name) {
  if (name) {
    return pinoInstance.child({ name })
  }
  return pinoInstance
}

// Feature 71: Ensure Pino logger captures all unhandled rejections and uncaught exceptions
let globalLoggingInitialized = false
export function setupGlobalErrorLogging() {
  if (globalLoggingInitialized) return
  globalLoggingInitialized = true

  process.on('unhandledRejection', (reason, promise) => {
    pinoInstance.error({ reason, promise }, 'Unhandled Rejection at Promise')
  })

  process.on('uncaughtException', (err) => {
    pinoInstance.error({ err }, 'Uncaught Exception thrown')
    if (process.env.NODE_ENV !== 'test') {
      pinoInstance.flush?.()
      setTimeout(() => process.exit(1), 250).unref()
    }
  })
}

if (process.env.NODE_ENV !== 'test') {
  setupGlobalErrorLogging()
}

export default logger
