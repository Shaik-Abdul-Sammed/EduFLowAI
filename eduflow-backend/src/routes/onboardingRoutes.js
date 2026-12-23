import express from 'express'
import multer from 'multer'
import { OnboardingController } from '../controllers/OnboardingController.js'
import { OnboardingAIController } from '../controllers/OnboardingAIController.js'
import { authMiddleware, requireRole } from '../middleware/auth.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
})

export function createOnboardingRouter() {
  const router = express.Router()
  const adminGuard = [authMiddleware, requireRole(['admin'])]

  // AI-Powered Prospectus Extraction
  router.post('/ai-extract', adminGuard, upload.single('prospectus'), OnboardingAIController.extract)
  router.post('/ai-apply', adminGuard, OnboardingAIController.apply)

  // Templates & status (authenticated)
  router.get('/templates/faculty.csv', authMiddleware, OnboardingController.getFacultyTemplate)
  router.get('/templates/students.csv', authMiddleware, OnboardingController.getStudentTemplate)
  router.get('/status', authMiddleware, OnboardingController.getStatus)

  // Wizard steps
  router.post('/step1-profile', adminGuard, OnboardingController.step1Profile)
  router.post('/step2-departments', adminGuard, OnboardingController.step2Departments)
  router.post('/step3-faculty', adminGuard, OnboardingController.step3Faculty)
  router.post('/step4-students', adminGuard, OnboardingController.step4Students)
  router.post('/step5-academic', adminGuard, OnboardingController.step5Academic)
  router.post('/step6-financial', adminGuard, OnboardingController.step6Financial)
  router.post('/finish', adminGuard, OnboardingController.finish)

  return router
}

