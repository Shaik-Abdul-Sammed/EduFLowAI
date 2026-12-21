import { Router } from 'express'
import { ReportDeliveryController } from '../controllers/ReportDeliveryController.js'
import { authMiddleware, requireRole } from '../middleware/auth.js'

export function createReportDeliveryRouter() {
  const router = Router()

  // Public retrieval by signed report token; sharing & email require authenticated staff/admin
  const staffGuard = [authMiddleware, requireRole(['admin', 'hod', 'faculty', 'staff'])]
  router.get('/token/:token', ReportDeliveryController.getReportByToken)
  router.get('/download/:token', ReportDeliveryController.downloadPublicReportPdf)
  router.post('/share', staffGuard, ReportDeliveryController.shareReport)
  router.post('/email', staffGuard, ReportDeliveryController.emailReport)

  // Protected Admin routes
  const adminGuard = [authMiddleware, requireRole(['admin'])]
  router.post('/deliver', adminGuard, ReportDeliveryController.deliverReport)
  router.get('/', adminGuard, ReportDeliveryController.getDeliveredReports)

  return router
}

export default createReportDeliveryRouter
