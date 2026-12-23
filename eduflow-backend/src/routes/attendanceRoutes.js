import express from 'express'
import { authMiddleware, requireRole } from '../middleware/auth.js'
import { AttendanceController } from '../controllers/AttendanceController.js'

const router = express.Router()

// Presence Pulse Report (Callable by student app / background beacon pulse with session code)
router.post('/presence/report', AttendanceController.reportPresence)

// High-throughput biometric & RFID punch ingestion (supports high-concurrency 9:00 AM rush)
router.post('/punch', AttendanceController.ingestPunch)
router.post('/punch/batch', AttendanceController.ingestPunchBatch)

router.use(authMiddleware)

// Real-time punch ingestion queue metrics
router.get('/queue/metrics', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.getQueueMetrics)

// Session-bound rotating code to prevent proxy attendance (Faculty-only)
router.post('/session/:sessionId/code', requireRole('faculty', 'admin', 'hod', 'teacher'), AttendanceController.generateSessionCode)
router.get('/session/:sessionId/review-roster', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.getSessionReviewRoster)
router.post('/session/:sessionId/finalize', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.finalizeAttendanceSession)

// Per-room RSSI calibration
router.post('/rooms/:roomId/calibrate', requireRole('admin', 'hod', 'staff'), AttendanceController.calibrateRoom)
router.get('/rooms/:roomId/calibration', AttendanceController.getRoomCalibration)

// AP-to-Room Physical Mapping (replaces zone blacklist)
router.post('/ap-room-map', requireRole('admin', 'hod', 'staff'), AttendanceController.upsertApRoomMap)
router.post('/ap-room-map/bulk', requireRole('admin', 'hod', 'staff'), AttendanceController.bulkUploadApRoomMap)
router.get('/ap-room-map', AttendanceController.getApRoomMappings)

// DPDP Privacy Consent Routes
router.post('/consent/presence-tracking', AttendanceController.updatePrivacyConsent)
router.get('/consent/presence-tracking', AttendanceController.getPrivacyConsent)

router.get('/stats', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.getStats)
router.get('/at-risk', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.getAtRisk)
router.get('/records', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.getRecords)
router.get('/audit', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.getAudit)
router.get('/student/:studentId', AttendanceController.getStudentAttendance)
router.post('/upload-csv', requireRole('admin', 'hod', 'staff'), AttendanceController.uploadCsv)
router.post('/ingest/sample', requireRole('admin', 'hod', 'staff'), AttendanceController.ingestSample)
router.post('/sync-now', requireRole('admin', 'hod'), AttendanceController.syncNow)
router.post('/notify-parents', requireRole('admin', 'hod', 'faculty', 'teacher'), AttendanceController.notifyParents)
router.post('/counseling-note', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.logCounselingNote)
router.get('/counseling-notes', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.getCounselingNotes)
router.post('/ble-sync', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.bleSync)
router.get('/ble-roster/:courseId', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.getBleRoster)

// Classroom Computer Vision Photo Attendance, Non-Class Alerts, Delayed CRUD & Retention Purge
router.post('/photo-scan', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.scanClassroomPhoto)
router.get('/photo-sessions', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.listPhotoSessions)
router.get('/photo-session/:sessionId', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.getPhotoSession)
router.put('/photo-session/:sessionId/records/:rollNumber', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.updatePhotoSessionRecord)
router.patch('/photo-session/:sessionId/alerts/:alertId', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.resolveUnknownAlert)
router.delete('/photo-session/:sessionId', requireRole('faculty', 'admin', 'hod', 'teacher', 'staff'), AttendanceController.deletePhotoSession)
router.post('/photo-retention/purge', requireRole('faculty', 'admin', 'hod'), AttendanceController.purgePhotoRetention)

export default router
