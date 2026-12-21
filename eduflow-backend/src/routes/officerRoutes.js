import multer from 'multer'
import os from 'os'
import path from 'path'
import fs from 'fs'
import { Router } from 'express'
import { AIOrchestrator } from '../ai/AIOrchestrator.js'
import { OFFICER_PROMPTS, calculateROI } from '../ai/officers/officerPrompts.js'
import { authMiddleware, requireRole } from '../middleware/auth.js'
import { OfficerRepository } from '../repositories/OfficerRepository.js'
import { OfficerController } from '../controllers/OfficerController.js'
import { OfficerExportController } from '../controllers/OfficerExportController.js'
import { UserRepository } from '../repositories/UserRepository.js'
import { validateRequest, officerPromptSchema } from '../middleware/validateRequest.js'
import { checkOfficerPermission } from '../middleware/staffPermissions.js'
import { cacheService } from '../services/CacheService.js'
import { AutoCorrectService } from '../services/ai/AutoCorrectService.js'
import { AIService } from '../services/AIService.js'

const VALID_OFFICERS = ['accreditation', 'timetable', 'admissions', 'finance', 'student-success']

const uploadDir = path.join(os.tmpdir(), 'eduflow-uploads')
if (!fs.existsSync(uploadDir)) {
  try {
    fs.mkdirSync(uploadDir, { recursive: true })
  } catch (error) {
    console.error('Failed to create uploadDir:', error)
  }
}
const ALLOWED_UPLOAD_EXTS = new Set(['.csv', '.xlsx', '.pdf', '.txt', '.docx'])
const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(String(file?.originalname || '')).toLowerCase()
    if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
      const err = new Error(`Unsupported or unsafe file type: ${ext || 'unknown'}`)
      err.status = 400
      return cb(err, false)
    }
    return cb(null, true)
  },
})

/** @returns {import('express').Router} */
export function createOfficerRouter() {
  const router = Router()

  // Apply auth to all officer routes
  router.use(authMiddleware)

  /**
   * POST /api/v1/officers/autocorrect
   * Automatically corrects all mistyped words in user query
   */
  router.post('/autocorrect', (req, res) => {
    const text = req.body?.text || req.body?.prompt || ''
    const result = AutoCorrectService.correct(text)
    res.json(result)
  })

  /**
   * POST /api/v1/officers/accreditation/generate
   * Generates a mock accreditation report and stores it in the database.
   */
  router.post('/accreditation/generate', requireRole(['admin', 'hod', 'faculty', 'staff']), checkOfficerPermission('accreditation'), validateRequest(officerPromptSchema), OfficerController.generateAccreditation)

  /**
   * POST /api/v1/officers/student-success/predict-risk
   * Returns a mock risk prediction summary
   */
  router.post('/student-success/predict-risk', requireRole(['admin', 'hod', 'faculty', 'staff']), checkOfficerPermission('student-success'), validateRequest(officerPromptSchema), OfficerController.predictStudentRisk)

  /**
   * POST /api/v1/officers/timetable/generate
   * Generates conflict-free timetable
   */
  router.post('/timetable/generate', requireRole(['admin', 'hod', 'faculty', 'staff']), checkOfficerPermission('timetable'), validateRequest(officerPromptSchema), OfficerController.generateTimetable)

  /**
   * POST /api/v1/officers/admissions/predict-yield
   * Predicts admission conversion and yield rate
   */
  router.post('/admissions/predict-yield', requireRole(['admin', 'hod', 'faculty', 'staff']), checkOfficerPermission('admissions'), validateRequest(officerPromptSchema), OfficerController.predictAdmissionsYield)

  /**
   * POST /api/v1/officers/finance/reconcile
   * Reconciles fee payments against bank statements
   */
  router.post('/finance/reconcile', requireRole(['admin', 'hod', 'faculty', 'staff']), checkOfficerPermission('finance'), validateRequest(officerPromptSchema), OfficerController.reconcileFinance)

  /**
   * SSE Streaming Endpoints for AI Officers (Task A)
   */
  router.post('/accreditation/stream', requireRole(['admin', 'hod', 'faculty', 'staff']), checkOfficerPermission('accreditation'), validateRequest(officerPromptSchema), OfficerController.streamAccreditation)
  router.post('/student-success/stream', requireRole(['admin', 'hod', 'faculty', 'staff']), checkOfficerPermission('student-success'), validateRequest(officerPromptSchema), OfficerController.streamStudentRisk)
  router.post('/timetable/stream', requireRole(['admin', 'hod', 'faculty', 'staff']), checkOfficerPermission('timetable'), validateRequest(officerPromptSchema), OfficerController.streamTimetable)
  router.post('/admissions/stream', requireRole(['admin', 'hod', 'faculty', 'staff']), checkOfficerPermission('admissions'), validateRequest(officerPromptSchema), OfficerController.streamAdmissions)
  router.post('/finance/stream', requireRole(['admin', 'hod', 'faculty', 'staff']), checkOfficerPermission('finance'), validateRequest(officerPromptSchema), OfficerController.streamFinance)

  /**
   * POST /api/v1/officers/:type/export-pdf
   * Exports generated officer report text as a branded PDF document.
   */
  router.post('/:type/export-pdf', requireRole(['admin', 'hod', 'faculty', 'staff']), OfficerExportController.exportPdf)
  router.get('/:type/export-pdf', requireRole(['admin', 'hod', 'faculty', 'staff']), OfficerExportController.exportPdf)
  router.get('/export-pdf/status/:jobId', OfficerExportController.getStatus)
  router.get('/export-pdf/download/:jobId', OfficerExportController.downloadPdf)

  /**
   * POST /api/v1/officers/:type/upload
   * Ingests files (.csv, .xlsx, .pdf, .docx), extracts text, and returns extracted content with jobId.
   */
  router.post('/:type/upload', requireRole(['admin', 'hod', 'faculty', 'staff']), upload.single('file'), OfficerController.uploadFile)

  /**
   * POST /api/v1/officers/:type/chat
   * Chat with a specific AI Officer.
   * Body: { messages, digitalTwin, actionType }
   */
  router.post('/:type/chat', requireRole(['admin', 'hod', 'faculty', 'staff']), (req, res, next) => checkOfficerPermission(req.params.type)(req, res, next), async (req, res) => {
    try {
      const { type } = req.params
      if (!VALID_OFFICERS.includes(type)) {
        return res.status(400).json({ error: `Unknown officer type: ${type}. Valid types: ${VALID_OFFICERS.join(', ')}` })
      }

      const { messages = [], digitalTwin = {}, actionType = 'default' } = req.body
      if (!messages.length) return res.status(400).json({ error: 'messages array is required' })

      const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || ''
      const firewall = AIService.checkPromptInjection(lastUserMsg)
      if (firewall.isBlocked) {
        return res.status(400).json({ error: firewall.reason, securityBlocked: true })
      }

      // Build officer-specific system prompt
      const promptFn = OFFICER_PROMPTS[type]
      const systemPrompt = promptFn(digitalTwin)

      // Get AI provider and call with officer persona
      const { createAIProvider } = await import('../ai/providers/providerFactory.js')
      const provider = createAIProvider()
      const reply = await provider.chat(messages, systemPrompt)

      // Calculate ROI
      const roi = calculateROI(type, actionType)

      // Save to DB
      await OfficerRepository.logSession(
        req.user.institutionId,
        type,
        messages,
        { reply },
        roi.hoursSaved,
        roi.moneySaved
      )
      
      await UserRepository.logAudit(req.user.institutionId, req.user.id, `OFFICER_CHAT_${type.toUpperCase()}`, req.ip, req.get('user-agent'), { actionType })

      res.json({
        reply,
        officerType: type,
        provider: provider.lastSuccessfulProviderName || provider.name || provider.constructor.name || process.env.AI_PROVIDER || 'fallback',
        roi,
      })
    } catch (err) {
      console.error(`Officer [${req.params.type}] chat error:`, err.message)
      res.status(500).json({ error: err.message })
    }
  })

  /**
   * GET /api/v1/officers
   * List all available officers and their status.
   */
  router.get('/', OfficerController.getOfficersSummary)

  /**
   * GET /api/v1/officers/roi/summary
   * Return real ROI summary from DB with 5-minute Redis / Memory cache.
   */
  router.get('/roi/summary', cacheService.middleware('officers:roi', 300), OfficerController.getROISummary)

  return router
}
