/**
 * Demo Mode configuration and route visibility filter.
 * Non-verified preview modules and incomplete cross-role routes are hidden from
 * sidebar navigation and redirected to /demo-preview when VITE_DEMO_MODE=true.
 */

export const DEMO_HIDDEN_PAGES = [
  '/student-dashboard/exam-schedule',
  '/admin-dashboard/naac-dashboard',
  '/admin-dashboard/naac-ai-analysis',
  '/admin-dashboard/nirf',
  '/student-dashboard/resume-builder',
  '/student-dashboard/online-exam',
  '/student-dashboard/virtual-labs',
  '/student-dashboard/ar-scanner',
  '/digital-twin',
  '/faculty-dashboard/speed-grader',
  '/staff-dashboard/speed-grader',
  '/hod-dashboard/faculty-appraisal',
  '/admin-dashboard/faculty-appraisal',
  '/admin-dashboard/whatsapp-attendance',
  '/admin-dashboard/budget',
  '/finance-dashboard/budget',
  '/student-dashboard/transport-tracking',
]

export function isDemoMode() {
  return typeof process !== 'undefined' && process.env?.VITE_DEMO_MODE === 'true'
}

export function isHiddenInDemo(pathname, demoEnabled = isDemoMode()) {
  if (!demoEnabled || !pathname) return false
  const normalized = String(pathname).split('?')[0].split('#')[0].replace(/\/+$/, '') || '/'
  return DEMO_HIDDEN_PAGES.includes(normalized)
}
