import express from 'express'
import fs from 'fs'
import path from 'path'
import cors from 'cors'
import { rateLimit } from 'express-rate-limit'
import { createSearchRouter } from './routes/searchRoutes.js'
import { createBackupRouter } from './routes/backupRoutes.js'
import { createTranslateRouter } from './routes/translateRoutes.js'
import { createAIRouter } from './routes/aiRoutes.js'
import { createOfficerRouter } from './routes/officerRoutes.js'
import { createAuthRouter } from './routes/authRoutes.js'
import { createAdminRouter } from './routes/adminRoutes.js'
import { createStudentRouter } from './routes/studentRoutes.js'
import { createCareerRouter } from './routes/careerRoutes.js'
import { createGuardianWatchRouter } from './routes/guardianWatchRoutes.js'
import { createDigitalTwinRouter } from './routes/digitalTwinRoutes.js'
import { createUserRouter } from './routes/userRoutes.js'
import { createInstitutionRouter } from './routes/institutionRoutes.js'
import { createCareerForgeRouter } from './routes/careerForgeRoutes.js'
import { createSubscriptionRouter } from './routes/subscriptionRoutes.js'
import { createLeadRouter } from './routes/leadRoutes.js'
import { createReportDeliveryRouter } from './routes/reportDeliveryRoutes.js'
import { ReportDeliveryController } from './controllers/ReportDeliveryController.js'
import { createInvoiceRouter } from './routes/invoiceRoutes.js'
import { createDemoRouter } from './routes/demoRoutes.js'
import { createNaacInsightsRouter } from './routes/naacInsightsRoutes.js'
import { createInsightsRouter } from './routes/insightsRoutes.js'
import { InsightsController } from './controllers/InsightsController.js'
import { createNirfRouter } from './routes/nirfRoutes.js'
import staffRouter from './routes/staffRoutes.js'
import approvalRouter from './routes/approvalRoutes.js'
import calendarRouter from './routes/calendarRoutes.js'
import attendanceRouter from './routes/attendanceRoutes.js'
import { createConsentRouter } from './routes/consentRoutes.js'
import portalRouter from './routes/portalRoutes.js'
import { createNotificationRouter } from './routes/notificationRoutes.js'
import { createOnboardingRouter } from './routes/onboardingRoutes.js'
import { createLegalRouter } from './routes/legalRoutes.js'
import { createSupportRouter } from './routes/supportRoutes.js'
import { createMonitoringRouter, buildMetricsPayload, trackMetricsRequest } from './routes/monitoringRoutes.js'
import { createWhatsAppRouter } from './routes/whatsappRoutes.js'
import { createFeeReminderRouter } from './routes/feeReminderRoutes.js'
import academicEscalationRouter from './routes/academicEscalationRoutes.js'
import { createSSORouter } from './routes/ssoRoutes.js'
import { createComplianceRouter } from './routes/complianceRoutes.js'
import { createLiveDataRouter } from './routes/liveDataRoutes.js'
import { createPaymentRouter } from './routes/paymentRoutes.js'
import { createInstitutionalNeedsRouter } from './routes/institutionalNeedsRoutes.js'
import { createCampusOperationsRouter } from './routes/campusOperationsRoutes.js'
import { createCampusRouter } from './routes/campusRoutes.js'
import { createNetworkRouter } from './routes/networkRoutes.js'
import { createAdvancedTechRouter } from './routes/advancedTechRoutes.js'
import { createLTIRouter } from './routes/ltiRoutes.js'
import { LTIController } from './controllers/LTIController.js'
import { DegreeAuditController } from './controllers/DegreeAuditController.js'
import { ProctoringController } from './controllers/ProctoringController.js'
import { ProcurementController } from './controllers/ProcurementController.js'
import { BulkImportController } from './controllers/BulkImportController.js'
import { CertificateController } from './controllers/CertificateController.js'
import { ParentEngagementService } from './services/parent/ParentEngagementService.js'
import { auditLogger } from './middleware/auditLogger.js'
import { cacheService } from './services/CacheService.js'
import { authMiddleware, requireRole } from './middleware/auth.js'
import { verifyLatestBackup } from './workers/backupVerifier.js'
import { sessionTimeout } from './middleware/sessionTimeout.js'
import { rateLimitPerUser } from './middleware/rateLimitPerUser.js'
import { pool, attachInstitutionContext } from './db/pool.js'
import { httpLogger, productionRateLimiter } from './middleware/productionHardening.js'
import helmet from 'helmet'
import { requestTimeout } from './middleware/timeout.js'

// Security headers middleware
function securityHeadersMiddleware(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-XSS-Protection', '1; mode=block')
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'")
  next()
}

const ALLOWED_CORS_ORIGINS = [
  'https://eduflow-web.onrender.com',
  'https://eduflow-ai-web.onrender.com',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://localhost:4173',
  ...(process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim().replace(/\/+$/, '')) : []),
  ...(process.env.ALLOWED_CORS_ORIGINS ? process.env.ALLOWED_CORS_ORIGINS.split(',').map((s) => s.trim().replace(/\/+$/, '')) : []),
].filter(Boolean)

function isAllowedOrigin(origin) {
  if (!origin) return false
  const normalizedOrigin = String(origin).replace(/\/+$/, '')
  try {
    const parsed = new URL(normalizedOrigin)
    const allowWildcardRender = process.env.NODE_ENV !== 'production' || process.env.ALLOW_RENDER_SUBDOMAINS === 'true'
    return (
      ALLOWED_CORS_ORIGINS.includes(normalizedOrigin) ||
      (allowWildcardRender && /\.onrender\.com$/.test(parsed.hostname)) ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1'
    )
  } catch {
    return ALLOWED_CORS_ORIGINS.includes(normalizedOrigin)
  }
}

function stripPrototypeKeys(obj) {
  if (!obj || typeof obj !== 'object') return obj
  if (Array.isArray(obj)) {
    for (const item of obj) stripPrototypeKeys(item)
    return obj
  }
  for (const key of Object.keys(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      delete obj[key]
    } else if (typeof obj[key] === 'object' && obj[key] !== null) {
      stripPrototypeKeys(obj[key])
    }
  }
  return obj
}

// Error handling middleware
function errorHandler(err, req, res, next) {
  console.error('API Error:', err.message)
  const status = err.status || 500
  const message = process.env.NODE_ENV === 'production' && status >= 500 ? 'Internal Server Error' : (err.message || 'Internal Server Error')
  const origin = req.headers.origin
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Credentials', 'true')
  }
  res.status(status).json({ error: message, status })
}

export function createApp({ db } = {}) {
  if (process.env.NODE_ENV === 'test' && /render\.com|amazonaws|azure/.test(process.env.DB_HOST || '')) {
    throw new Error('FATAL: tests attempted to connect to a remote database')
  }

  const app = express()
  app.set('trust proxy', 1)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      frameguard: { action: 'deny' },
      xssFilter: true,
      noSniff: true,
      hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
    })
  )
  const backupRouter = createBackupRouter(db)

  const corsOptions = {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true)
      if (isAllowedOrigin(origin)) return callback(null, true)
      return callback(null, false)
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'x-institution-id', 'x-async-job', 'x-bypass-rls'],
  }

  app.use(cors(corsOptions))
  app.options('*', cors(corsOptions))
  app.use(['/api/v1/attendance/photo-scan', '/api/attendance/photo-scan', '/v1/attendance/photo-scan'], express.json({ limit: '12mb' }))
  app.use(express.json({ limit: '1mb' }))
  app.use((req, _res, next) => {
    if (req.body && typeof req.body === 'object') stripPrototypeKeys(req.body)
    if (req.query && typeof req.query === 'object') stripPrototypeKeys(req.query)
    next()
  })
  // API Gateway URL Normalizer: handles double slashes, accidental double /api/api, and rewrites /v1/* to /api/v1/*
  app.use((req, res, next) => {
    if (req.url.startsWith('//')) {
      req.url = req.url.replace(/^\/+/, '/')
    }
    if (req.url.startsWith('/api/api/')) {
      req.url = req.url.replace(/^\/api\/api\//, '/api/')
    } else if (req.url.startsWith('/v1/')) {
      req.url = '/api' + req.url
    }
    next()
  })
  app.use(securityHeadersMiddleware)
  app.use(httpLogger)
  app.use((req, res, next) => {
    trackMetricsRequest(false)
    next()
  })
  app.use(attachInstitutionContext)
  app.use(auditLogger(db || pool))
  app.use(cacheService.invalidateOnMutation(['admin:metrics', 'officers:roi']))

  app.get(['/health', '/api/health', '/v1/health', '/api/v1/health'], (_req, res) => {
    const cvYunetExists = fs.existsSync(path.join(process.cwd(), 'models/cv/face_detection_yunet_2023mar.onnx'))
    const cvSfaceExists = fs.existsSync(path.join(process.cwd(), 'models/cv/face_recognition_sface_2021dec.onnx'))
    res.json({
      ok: true,
      status: 'ok',
      service: 'eduflow-backend',
      version: '1.0.1',
      build: process.env.APP_BUILD || 'university-production',
      dbMode: pool.getDbStatus?.()?.mode || 'unknown',
      cvModelsReady: cvYunetExists && cvSfaceExists,
      timestamp: new Date().toISOString(),
    })
  })

  app.get(['/health/render', '/api/health/render', '/v1/health/render', '/api/v1/health/render'], (_req, res) => {
    res.status(200).json({ status: 'ok' })
  })

  app.get(['/health/db', '/api/health/db', '/v1/health/db', '/api/v1/health/db'], async (_req, res) => {
    try {
      const health = await pool.getHealth()
      res.json(health)
    } catch (err) {
      res.status(500).json({ error: err.message, mode: 'postgres', persistent: false })
    }
  })

  // Telemetry & analytics events ingestion endpoint
  app.post(['/api/v1/analytics/events', '/api/analytics/events', '/v1/analytics/events', '/analytics/events'], (req, res) => {
    res.status(200).json({ ok: true, received: true })
  })

  // Version descriptor endpoint (supports PWA / SPA cache busting)
  app.get(['/version.json', '/api/version.json', '/api/v1/version.json'], (_req, res) => {
    try {
      const publicPath = path.join(process.cwd(), '../eduflow-core/web/public/version.json')
      const altPath = path.join(process.cwd(), 'frontend/dist/version.json')
      if (fs.existsSync(publicPath)) return res.sendFile(path.resolve(publicPath))
      if (fs.existsSync(altPath)) return res.sendFile(path.resolve(altPath))
      res.json({ version: '1.0.0', build: 'production' })
    } catch {
      res.json({ version: '1.0.0', build: 'production' })
    }
  })

  // Apply production rate limiter to all /api/v1/* routes
  app.use('/api/v1', productionRateLimiter)
  app.use('/api/v1', sessionTimeout(60))
  app.use('/api/v1', rateLimitPerUser)

  // API v1 routes
  app.use(['/api/v1/search', '/api/search', '/v1/search', '/search'], createSearchRouter(db))
  app.use(['/api/v1/auth', '/api/auth', '/v1/auth', '/auth'], createAuthRouter())
  app.get(['/api/v1/default-institution', '/api/default-institution', '/v1/default-institution', '/default-institution'], async (_req, res) => {
    try {
      const dbRes = await (db || pool).query('SELECT id, name FROM institutions ORDER BY created_at ASC LIMIT 1')
      if (dbRes?.rows?.length > 0) {
        return res.json({ id: dbRes.rows[0].id, name: dbRes.rows[0].name })
      }
    } catch {}
    return res.json({ id: 1, name: 'EduFlow Campus' })
  })
  app.use(['/api/v1/backup', '/api/backup', '/v1/backup', '/backup'], backupRouter)
  app.use(['/api/v1/translate', '/api/translate', '/v1/translate', '/translate'], createTranslateRouter())
  app.use(['/api/v1/ai', '/api/ai', '/v1/ai', '/ai'], createAIRouter())

  app.use(['/api/v1/officers', '/api/officers', '/v1/officers', '/officers'], requestTimeout(45000))
  app.use(['/api/v1/officers', '/api/officers', '/v1/officers', '/officers'], (req, res, next) => {
    const start = Date.now()
    const originalJson = res.json.bind(res)
    res.json = (body) => {
      const elapsed = Date.now() - start
      if (elapsed > 10000) res.set('X-AI-Latency-Warning', 'true')
      return originalJson(body)
    }
    next()
  })

  app.use(['/api/v1/officers', '/v1/officers', '/api/officers', '/officers', '/api/v1/ai-officer', '/v1/ai-officer', '/api/ai-officer', '/ai-officer'], createOfficerRouter())
  app.use(['/api/v1/admin', '/api/admin', '/v1/admin', '/admin'], createAdminRouter())
  app.use(['/api/v1/student', '/api/student', '/v1/student', '/student'], createStudentRouter())
  app.use(['/api/v1/career', '/api/career', '/v1/career', '/career'], createCareerRouter())
  app.use(['/api/v1/guardianwatch', '/api/guardianwatch', '/v1/guardianwatch', '/guardianwatch'], createGuardianWatchRouter())
  app.use(['/api/v1/digital-twin', '/v1/digital-twin', '/api/digital-twin', '/digital-twin'], createDigitalTwinRouter())
  app.use(['/api/v1/user', '/api/v1/users', '/api/user', '/api/users', '/v1/user', '/v1/users', '/user', '/users'], createUserRouter())
  app.use(['/api/v1/institutions', '/api/v1/institution', '/api/institutions', '/api/institution', '/v1/institutions', '/v1/institution', '/institutions', '/institution'], createInstitutionRouter())
  app.use(['/api/v1/careerforge', '/api/careerforge', '/v1/careerforge', '/careerforge'], createCareerForgeRouter())
  app.use(['/api/v1/subscription', '/api/subscription', '/v1/subscription', '/subscription'], createSubscriptionRouter())
  app.use(['/api/v1/leads', '/api/leads', '/v1/leads', '/leads'], createLeadRouter())
  app.use(['/api/v1/reports', '/api/reports', '/v1/reports', '/reports'], createReportDeliveryRouter())
  app.use(['/api/v1/invoices', '/v1/invoices', '/api/invoices', '/invoices'], createInvoiceRouter())
  app.use(['/api/v1/demo', '/api/demo', '/v1/demo', '/demo'], createDemoRouter())
  app.use(['/api/v1/naac', '/v1/naac', '/api/naac', '/naac'], createNaacInsightsRouter())
  app.use(['/api/v1/insights', '/v1/insights', '/api/insights', '/insights'], createInsightsRouter())
  app.use(['/api/v1/nirf', '/v1/nirf', '/api/nirf', '/nirf'], createNirfRouter())
  app.use(['/api/v1/staff', '/v1/staff', '/api/staff', '/staff'], staffRouter)
  app.use(['/api/v1/approvals', '/api/approvals', '/v1/approvals', '/approvals'], approvalRouter)
  app.use(['/api/v1/calendar', '/v1/calendar', '/api/calendar', '/calendar'], calendarRouter)
  app.use(['/api/v1/attendance', '/v1/attendance', '/api/attendance', '/attendance'], attendanceRouter)
  app.use(['/api/v1/consent', '/v1/consent', '/api/consent', '/consent'], createConsentRouter())
  app.use(['/api/v1/portal', '/api/portal', '/v1/portal', '/portal'], portalRouter)
  app.use(['/api/v1/notifications', '/api/notifications', '/v1/notifications', '/notifications'], createNotificationRouter(db))
  app.use(['/api/v1/onboarding', '/api/onboarding', '/v1/onboarding', '/onboarding'], createOnboardingRouter())
  app.use(['/api/v1/legal', '/api/legal', '/v1/legal', '/legal'], createLegalRouter())
  app.use(['/api/v1/support', '/v1/support', '/api/support', '/support'], createSupportRouter())
  app.use(['/api/v1/monitoring', '/api/monitoring', '/v1/monitoring', '/monitoring', '/api/v1/admin/monitoring', '/api/admin/monitoring', '/v1/admin/monitoring', '/admin/monitoring'], createMonitoringRouter())
  app.use(['/api/v1/whatsapp', '/api/whatsapp', '/v1/whatsapp', '/whatsapp'], createWhatsAppRouter())
  app.use(['/api/v1/fee-reminders', '/v1/fee-reminders', '/api/fee-reminders', '/fee-reminders'], createFeeReminderRouter())
  app.use(['/api/v1/escalations', '/api/escalations', '/v1/escalations', '/escalations'], academicEscalationRouter)
  app.use(['/api/v1/sso', '/api/sso', '/v1/sso', '/sso', '/api/v1/admin/sso', '/api/admin/sso', '/v1/admin/sso', '/admin/sso'], createSSORouter())
  app.use(['/api/v1/compliance', '/api/compliance', '/v1/compliance', '/compliance', '/api/v1/admin/compliance', '/api/admin/compliance', '/v1/admin/compliance', '/admin/compliance'], createComplianceRouter())
  app.use(['/api/v1/live-data', '/api/live-data', '/v1/live-data', '/live-data'], createLiveDataRouter())
  app.use(['/api/v1/payments', '/v1/payments', '/api/payments', '/payments', '/api/v1/payment', '/v1/payment', '/api/payment', '/payment'], createPaymentRouter())
  app.use(['/api/v1/campus', '/v1/campus', '/api/campus', '/campus'], createCampusRouter())
  app.use(['/api/v1/network', '/v1/network', '/api/network', '/network'], createNetworkRouter())
  app.use(['/api/v1/advanced-tech', '/v1/advanced-tech', '/api/advanced-tech', '/advanced-tech', '/api/v1', '/v1', '/api'], createAdvancedTechRouter())
  app.use(['/api/v1/institution-operations', '/v1/institution-operations', '/institution-operations', '/api/v1/institutional-needs', '/v1/institutional-needs', '/api/institutional-needs', '/institutional-needs', '/api/v1', '/v1', '/api'], createInstitutionalNeedsRouter())
  app.post(['/api/v1/parents/dispatch-alert', '/v1/parents/dispatch-alert', '/api/parents/dispatch-alert', '/parents/dispatch-alert'], authMiddleware, requireRole(['admin', 'hod', 'faculty', 'staff']), async (req, res) => {
    try {
      const result = await ParentEngagementService.dispatchAlert({
        ...(req.body || {}),
        institutionId: req.user?.institutionId || 1,
      })
      res.status(200).json(result)
    } catch (err) {
      res.status(500).json({ error: err.message || 'Failed to dispatch parent alert' })
    }
  })
  app.use(['/api/v1/campus-operations', '/v1/campus-operations', '/api/campus-operations', '/campus-operations', '/api/v1', '/v1', '/api'], createCampusOperationsRouter())
  app.use(['/api/v1/lti', '/api/lti', '/v1/lti', '/lti'], createLTIRouter())
  app.get('/.well-known/jwks.json', LTIController.getJWKS)
  
  // Degree Audit Engine Endpoint (International Benchmark)
  app.get(['/api/v1/students/:rollNumber/degree-audit', '/api/students/:rollNumber/degree-audit', '/v1/students/:rollNumber/degree-audit', '/students/:rollNumber/degree-audit'], authMiddleware, DegreeAuditController.getDegreeAudit)

  // Proctoring Violation Endpoints (Phase 1)
  app.post(['/api/v1/exams/:id/violation', '/api/exams/:id/violation', '/v1/exams/:id/violation', '/exams/:id/violation'], authMiddleware, ProctoringController.recordViolation)
  app.get(['/api/v1/exams/:id/violations', '/api/exams/:id/violations', '/v1/exams/:id/violations', '/exams/:id/violations'], authMiddleware, requireRole(['admin', 'hod', 'faculty', 'staff']), ProctoringController.getViolations)

  // AI Procurement & Vendor Negotiator Endpoints (Phase 3)
  app.post(['/api/v1/procurement/analyze-quote', '/api/procurement/analyze-quote', '/v1/procurement/analyze-quote', '/procurement/analyze-quote'], authMiddleware, requireRole(['admin', 'hod', 'finance_officer', 'accounts_staff', 'staff']), ProcurementController.analyzeQuote)
  app.get(['/api/v1/procurement/history', '/api/procurement/history', '/v1/procurement/history', '/procurement/history'], authMiddleware, requireRole(['admin', 'hod', 'finance_officer', 'accounts_staff', 'staff']), ProcurementController.getHistory)

  // SpeedGrader Rubric Submission Endpoint (persisted to PostgreSQL or shared fallback)
  const memoryGradeSubmissions = []
  app.post(['/api/v1/grades/submit', '/v1/grades/submit', '/api/grades/submit', '/grades/submit'], authMiddleware, requireRole(['admin', 'hod', 'faculty']), async (req, res) => {
    const { rollNumber, assignmentId, grades, totalScore, feedback } = req.body || {}
    if (!rollNumber || totalScore === undefined || totalScore === null) {
      return res.status(400).json({ error: 'rollNumber and totalScore are required' })
    }
    const recorded = {
      rollNumber: String(rollNumber).trim(),
      assignmentId: assignmentId || 1,
      totalScore: Number(totalScore),
      grades: grades || {},
      feedback: String(feedback || ''),
      submittedBy: req.user?.email || req.user?.id || 'faculty',
      submittedAt: new Date().toISOString()
    }
    let persisted = false
    try {
      const rawInst = String(req.user?.institutionId || '')
      const uuidInst = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawInst)
        ? rawInst
        : '00000000-0000-4000-8000-000000000001'
      await (db || pool).query(
        `INSERT INTO audit_logs (institution_id, action, metadata, created_at)
         VALUES ($1, 'SPEEDGRADER_SUBMISSION', $2, NOW())`,
        [uuidInst, JSON.stringify(recorded)]
      )
      persisted = true
    } catch {
      memoryGradeSubmissions.push(recorded)
    }
    res.status(200).json({
      success: true,
      persisted,
      message: 'Grade and rubric evaluation saved successfully',
      recorded
    })
  })
  
  // Observability & Telemetry Metrics Endpoint (Feature 81)
  app.get(['/api/v1/metrics', '/api/metrics', '/v1/metrics', '/metrics'], (_req, res) => {
    res.json(buildMetricsPayload())
  })

  app.get(['/api/v1/activity', '/api/activity', '/v1/activity', '/activity'], authMiddleware, InsightsController.activity)

  // Manual Backup Verification trigger (admin only)
  app.get(['/api/v1/admin/backup/verify', '/api/admin/backup/verify', '/v1/admin/backup/verify', '/admin/backup/verify'], authMiddleware, requireRole(['admin']), async (_req, res) => {
    try {
      const report = await verifyLatestBackup()
      res.json({ success: true, report })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })

  // Bulk Faculty & Course Importer (Feature 64)
  app.post(['/api/v1/faculty/bulk-import', '/api/faculty/bulk-import', '/v1/faculty/bulk-import', '/faculty/bulk-import'], authMiddleware, requireRole(['admin', 'hod']), BulkImportController.bulkImportFaculty)
  app.post(['/api/v1/courses/bulk-import', '/api/courses/bulk-import', '/v1/courses/bulk-import', '/courses/bulk-import'], authMiddleware, requireRole(['admin', 'hod', 'faculty']), BulkImportController.bulkImportCourses)

  // Bonafide Certificate Generator & Trust Gateway (Feature 45)
  app.post(['/api/v1/certificates/generate', '/api/certificates/generate', '/v1/certificates/generate', '/certificates/generate'], authMiddleware, requireRole(['admin', 'hod', 'faculty', 'staff']), CertificateController.generateCertificate)
  app.get(['/api/v1/certificates/verify/:certId', '/api/certificates/verify/:certId', '/v1/certificates/verify/:certId', '/certificates/verify/:certId'], CertificateController.verifyCertificate)

  // Public Report Viewer and Download endpoints
  app.get('/r/:token/pdf', ReportDeliveryController.downloadPublicReportPdf)
  app.get('/r/:token', ReportDeliveryController.renderPublicReportHtml)

  // Waitlist capture endpoint
  app.post(['/api/v1/waitlist', '/api/waitlist', '/v1/waitlist', '/waitlist'], (req, res) => {
    const { email, module } = req.body || {}
    console.log(`[Waitlist] ${email} requested notification for module: ${module}`)
    res.json({ success: true, message: 'Added to waitlist', email, module })
  })

  // Client error reporting endpoint
  app.post(['/api/v1/admin/error-report', '/api/admin/error-report', '/v1/admin/error-report', '/admin/error-report'], (req, res) => {
    const { error, url, timestamp } = req.body || {}
    console.error(`[Client Error Report] ${timestamp || new Date().toISOString()} on ${url}:`, error)
    res.json({ success: true, message: 'Error report received' })
  })

  // Serve frontend static build if available (e.g., frontend/dist)
  let servedFrontend = false
  try {
    const frontendDist = path.join(process.cwd(), 'frontend', 'dist')
    if (fs.existsSync(frontendDist)) {
      servedFrontend = true
      app.use(express.static(frontendDist))

      // Root path serves index.html
      app.get('/', (_req, res) => {
        res.sendFile(path.join(frontendDist, 'index.html'))
      })

      // For SPA client-side routing: serve index.html for non-API routes
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api')) return next()
        res.sendFile(path.join(frontendDist, 'index.html'))
      })
    }
  } catch (err) {
    // If any error, continue without static serving
    // eslint-disable-next-line no-console
    console.warn('Frontend static assets not served:', err?.message || err)
  }

  // If frontend not served, provide a simple root endpoint to avoid 404
  if (!servedFrontend) {
    app.get('/', (_req, res) => {
      res.json({ message: 'Backend running. Frontend assets not found. Build frontend into frontend/dist to serve the SPA.' })
    })
  }

  // 404 handler
  app.use((req, res) => {
    res.status(404).json({ error: 'Not Found', path: req.path })
  })

  // Error handler
  app.use(errorHandler)

  return app
}
