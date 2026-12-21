import express from 'express'
import { FeeReminderController } from '../controllers/FeeReminderController.js'
import { authMiddleware, requireRole } from '../middleware/auth.js'

export function createFeeReminderRouter() {
  const router = express.Router()
  router.use(authMiddleware, requireRole(['admin', 'finance_officer', 'accounts_staff']))

  router.get('/pending', FeeReminderController.getPending)
  router.post('/send-now', FeeReminderController.sendNow)
  router.post('/bulk-send', FeeReminderController.sendNow)
  router.post('/send', FeeReminderController.sendNow)
  router.get('/history', FeeReminderController.getHistory)
  router.get('/settings', FeeReminderController.getSettings)
  router.post('/settings', FeeReminderController.updateSettings)
  router.post('/test-preview', FeeReminderController.sendTestPreview)
  router.post('/auto-escalate', FeeReminderController.autoEscalateDefaulters)
  router.post('/reconcile-bank-statement', FeeReminderController.reconcileBankStatement)
  router.post('/dispute', FeeReminderController.registerDispute)

  return router
}
