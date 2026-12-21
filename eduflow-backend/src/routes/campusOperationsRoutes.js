import { Router } from 'express'
import { CampusOperationsController } from '../controllers/CampusOperationsController.js'
import { ProctoringController } from '../controllers/ProctoringController.js'
import { authMiddleware, requireRole } from '../middleware/auth.js'

export function createCampusOperationsRouter() {
  const router = Router()
  const anyAuth = [authMiddleware]
  const staffGuard = [authMiddleware, requireRole(['admin', 'hod', 'faculty', 'staff'])]
  const adminFinanceGuard = [authMiddleware, requireRole(['admin', 'finance_officer', 'accounts_staff'])]
  const adminAdmissionsGuard = [authMiddleware, requireRole(['admin', 'admissions', 'hod'])]

  // Phase 1: Grievance Redressal
  router.post('/grievances', anyAuth, CampusOperationsController.submitGrievance)
  router.get('/grievances', anyAuth, CampusOperationsController.getGrievances)
  router.get('/grievances/:id', anyAuth, CampusOperationsController.getGrievanceById)
  router.patch('/grievances/:id/status', staffGuard, CampusOperationsController.updateGrievanceStatus)
  router.patch('/grievances/:id/resolve', staffGuard, CampusOperationsController.resolveGrievance)

  // Phase 1: Parent Portal & Mentor Chat
  router.get('/parent/overview', anyAuth, CampusOperationsController.getParentPortalOverview)
  router.get('/parent/chat', anyAuth, CampusOperationsController.getParentMentorChat)
  router.post('/parent/chat', anyAuth, CampusOperationsController.sendParentMentorMessage)

  // Phase 2: Library Management
  router.get('/library/books', anyAuth, CampusOperationsController.getLibraryBooks)
  router.post('/library/books', staffGuard, CampusOperationsController.addLibraryBook)
  router.post('/library/issue', staffGuard, CampusOperationsController.issueLibraryBook)
  router.post('/library/return', staffGuard, CampusOperationsController.returnLibraryBook)
  router.get('/library/issues', staffGuard, CampusOperationsController.getLibraryIssues)

  // Phase 2: Hostel Management
  router.get('/hostel/allocations', anyAuth, CampusOperationsController.getHostelAllocations)
  router.post('/hostel/allocate', staffGuard, CampusOperationsController.allocateHostelRoom)
  router.get('/hostel/gate-logs', staffGuard, CampusOperationsController.getHostelGateLogs)
  router.post('/hostel/gate-pass', anyAuth, CampusOperationsController.logHostelGatePass)

  // Phase 2: Student Leave Management
  router.post('/leave/apply', anyAuth, CampusOperationsController.applyLeave)
  router.get('/leave/requests', anyAuth, CampusOperationsController.getLeaveRequests)
  router.patch('/leave/:id/status', staffGuard, CampusOperationsController.updateLeaveStatus)

  // Phase 3: Budget Tracking
  router.get('/finance/budgets', adminFinanceGuard, CampusOperationsController.getBudgets)
  router.post('/finance/budgets', adminFinanceGuard, CampusOperationsController.setBudget)
  router.get('/finance/expenses', adminFinanceGuard, CampusOperationsController.getExpenses)
  router.post('/finance/expenses', adminFinanceGuard, CampusOperationsController.recordExpense)

  // Phase 3: Scholarship Management
  router.post('/scholarships/apply', anyAuth, CampusOperationsController.applyScholarship)
  router.get('/scholarships', adminFinanceGuard, CampusOperationsController.getScholarships)
  router.patch('/scholarships/:id/verify', adminFinanceGuard, CampusOperationsController.verifyScholarship)

  // Phase 3: Online Admissions (apply + application status check remain public for prospective applicants)
  router.post('/admissions/apply', CampusOperationsController.submitAdmission)
  router.get('/admissions/status/:appNo', CampusOperationsController.getAdmissionStatus)
  router.get('/admissions', adminAdmissionsGuard, CampusOperationsController.getAdmissionsList)

  // Phase 4: Placement Readiness & Mock Tests
  router.get('/placement/drives', anyAuth, CampusOperationsController.getPlacementDrives)
  router.post('/placement/drives', staffGuard, CampusOperationsController.createPlacementDrive)
  router.post('/placement/drives/:id/apply', anyAuth, CampusOperationsController.applyPlacementDrive)
  router.get('/placement/mock-tests', anyAuth, CampusOperationsController.getMockTests)
  router.post('/placement/mock-tests/:id/submit', anyAuth, CampusOperationsController.submitMockTest)
  router.get('/placement/mock-tests/submissions', staffGuard, CampusOperationsController.getMockTestSubmissions)

  // Phase 5: Faculty Appraisal & Payroll
  router.get('/faculty/appraisals', staffGuard, CampusOperationsController.getFacultyAppraisals)
  router.post('/faculty/appraisals', staffGuard, CampusOperationsController.submitFacultyAppraisal)
  router.get('/finance/payslips', [authMiddleware, requireRole(['admin', 'finance_officer', 'accounts_staff', 'faculty', 'hod'])], CampusOperationsController.getPayslips)
  router.post('/finance/payslips/generate', adminFinanceGuard, CampusOperationsController.generatePayslip)
  router.get('/finance/payslips/:id/pdf', [authMiddleware, requireRole(['admin', 'finance_officer', 'accounts_staff', 'faculty', 'hod'])], CampusOperationsController.getPayslipPdf)

  // Phase 6: Automated Online Exam & Proctoring
  router.get('/exams/online', anyAuth, CampusOperationsController.getOnlineExams)
  router.post('/exams/online/:id/submit', anyAuth, CampusOperationsController.submitOnlineExam)
  router.post('/exams/online/:id/violation', anyAuth, ProctoringController.recordViolation)
  router.get('/exams/online/:id/violations', staffGuard, ProctoringController.getViolations)
  router.post('/exams/:id/violation', anyAuth, ProctoringController.recordViolation)
  router.get('/exams/:id/violations', staffGuard, ProctoringController.getViolations)

  // Phase 7: Academics & Continuous Assessment Marks Entry
  router.get('/academics/marks', anyAuth, CampusOperationsController.getMarks)
  router.post('/academics/marks', authMiddleware, requireRole(['faculty', 'admin', 'hod']), CampusOperationsController.saveMarks)
  router.post('/academics/marks/publish', authMiddleware, requireRole(['faculty', 'admin', 'hod']), CampusOperationsController.publishMarks)

  // Phase 8: Assignments & Student Submissions
  router.get('/academics/assignments', anyAuth, CampusOperationsController.getAssignments)
  router.post('/academics/assignments', staffGuard, CampusOperationsController.createAssignment)
  router.post('/academics/assignments/:id/submit', anyAuth, CampusOperationsController.submitAssignment)
  router.get('/academics/assignments/submissions', staffGuard, CampusOperationsController.getAssignmentSubmissions)
  router.get('/assignments', anyAuth, CampusOperationsController.getAssignments)
  router.post('/assignments', staffGuard, CampusOperationsController.createAssignment)
  router.post('/assignments/:id/submit', anyAuth, CampusOperationsController.submitAssignment)
  router.get('/assignments/submissions', staffGuard, CampusOperationsController.getAssignmentSubmissions)

  // Phase 9: Class Timetable & Schedule
  router.get('/academics/timetable', anyAuth, CampusOperationsController.getTimetable)
  router.get('/timetable', anyAuth, CampusOperationsController.getTimetable)

  return router
}
