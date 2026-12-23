import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { NetworkWebhookController } from '../controllers/NetworkWebhookController.js'
import { authMiddleware, requireRole } from '../middleware/auth.js'

export function createNetworkRouter() {
  const router = express.Router()
  const staffGuard = [authMiddleware, requireRole(['admin', 'hod', 'faculty', 'staff'])]

  // High-throughput rate limiter for campus Wi-Fi AP association events: 10,000 requests per minute
  const associationLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10000,
    message: { error: 'Too many network association requests, please try again later.' },
    standardHeaders: true,
    legacyHeaders: false
  })

  // Network Webhook Ingestion endpoint (HMAC / x-network-secret authenticated)
  router.post('/association', associationLimiter, NetworkWebhookController.handleAssociation)

  // Live Granular Presence for Faculty/Admin
  router.get('/presence/live', staffGuard, NetworkWebhookController.getLivePresence)

  // DPDP-compliant Sanitized Presence for Students (authenticated)
  router.get('/presence/student', authMiddleware, NetworkWebhookController.getStudentSanitizedPresence)
  router.get('/presence/student/:roll', authMiddleware, NetworkWebhookController.getStudentSanitizedPresence)
  router.get('/student-presence', authMiddleware, NetworkWebhookController.getStudentSanitizedPresence)
  router.get('/student-presence/:roll', authMiddleware, NetworkWebhookController.getStudentSanitizedPresence)

  // Student Dispute Workflows
  router.post('/presence/dispute', authMiddleware, NetworkWebhookController.submitDispute)
  router.get('/presence/disputes', staffGuard, NetworkWebhookController.getDisputes)
  router.patch('/presence/disputes/:id', staffGuard, NetworkWebhookController.resolveDispute)

  // Device Registration & Revocation (Canonical deviceInstallId)
  router.post('/devices/register', authMiddleware, NetworkWebhookController.registerDevice)
  router.post('/devices/revoke', staffGuard, NetworkWebhookController.revokeDevice)

  // Network AP Zones
  router.get('/zones', staffGuard, NetworkWebhookController.getZones)

  return router
}

export default createNetworkRouter
