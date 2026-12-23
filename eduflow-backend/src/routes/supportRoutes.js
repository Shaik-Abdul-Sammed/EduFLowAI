import express from 'express'
import { SupportController } from '../controllers/SupportController.js'
import { authMiddleware, requireRole } from '../middleware/auth.js'

export function createSupportRouter() {
  const router = express.Router()
  const staffGuard = [authMiddleware, requireRole(['admin', 'hod', 'faculty', 'staff'])]

  router.post('/ticket', authMiddleware, SupportController.createTicket)
  router.post('/tickets', authMiddleware, SupportController.createTicket)
  router.get('/tickets', staffGuard, SupportController.getTickets)
  router.patch('/tickets/:id', staffGuard, SupportController.updateTicket)
  router.patch('/tickets/:id/resolve', staffGuard, SupportController.resolveTicket)

  return router
}
