import express from 'express'
import { SSOController } from '../controllers/SSOController.js'
import { authMiddleware, requireRole } from '../middleware/auth.js'

export function createSSORouter() {
  const router = express.Router()
  const adminGuard = [authMiddleware, requireRole(['admin'])]

  // Public / Login SSO discovery and callbacks
  router.get('/:institutionId/providers', SSOController.getProviders)
  router.post('/:institutionId/saml/login', SSOController.initiateSAML)
  router.post('/:institutionId/saml/callback', SSOController.handleSAMLCallback)
  router.post('/:institutionId/oidc/login', SSOController.initiateOIDC)
  router.get('/:institutionId/oidc/callback', SSOController.handleOIDCCallback)
  router.post('/:institutionId/ldap/login', SSOController.handleLDAPLogin)

  // Admin SSO management
  router.post('/admin/config', adminGuard, SSOController.saveSSOConfig)
  router.post('/admin/config/:id/test', adminGuard, SSOController.testSSOConfig)
  router.get('/admin/logs', adminGuard, SSOController.getSSOLogs)
  // Aliases when mounted under /api/v1/admin/sso
  router.post('/config', adminGuard, SSOController.saveSSOConfig)
  router.post('/config/:id/test', adminGuard, SSOController.testSSOConfig)
  router.get('/logs', adminGuard, SSOController.getSSOLogs)

  return router
}
