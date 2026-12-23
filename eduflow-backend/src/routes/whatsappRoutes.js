import express from 'express'
import { WhatsAppWebhookController } from '../controllers/WhatsAppWebhookController.js'
import { authMiddleware, requireRole } from '../middleware/auth.js'

export function createWhatsAppRouter() {
  const router = express.Router()
  const staffGuard = [authMiddleware, requireRole(['admin', 'hod', 'faculty', 'staff'])]

  // Public Webhook endpoints (Twilio & Meta verify token / HMAC)
  router.get('/webhook', WhatsAppWebhookController.verifyWebhook)
  router.post('/webhook', WhatsAppWebhookController.handleInboundMessage)

  // Protected System & Simulator endpoints
  router.get('/status', staffGuard, WhatsAppWebhookController.getStatus)
  router.post('/simulate-message', staffGuard, WhatsAppWebhookController.handleInboundMessage)

  // Staged Attendance Queue
  router.get('/staged', staffGuard, WhatsAppWebhookController.getStaged)
  router.post('/staged/confirm-all', staffGuard, WhatsAppWebhookController.confirmAllStaged)
  router.post('/staged/:id/confirm', staffGuard, WhatsAppWebhookController.confirmStaged)
  router.post('/staged/:id/reject', staffGuard, WhatsAppWebhookController.rejectStaged)

  // Logs & Directory & Export
  router.get('/logs', staffGuard, WhatsAppWebhookController.getLogs)
  router.get('/faculty', staffGuard, WhatsAppWebhookController.getFaculty)
  router.get('/export-csv', staffGuard, WhatsAppWebhookController.exportCsv)

  // Governance Summaries & Leave Management
  router.get('/hod-daily-summary', staffGuard, WhatsAppWebhookController.getHodDailySummary)
  router.get('/dean-attendance-summary', staffGuard, WhatsAppWebhookController.getDeanAttendanceSummary)
  router.post('/leave', staffGuard, WhatsAppWebhookController.registerFacultyLeave)

  return router
}
