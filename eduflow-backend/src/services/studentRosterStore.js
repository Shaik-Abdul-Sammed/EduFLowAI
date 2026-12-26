// Shared in-memory student roster store used by Admin/Faculty Student CRUD and CV Photo Attendance

let studentSeq = 4

export const adminStudents = [
  { id: 'STU000', name: 'Ananya Sharma', roll: 'SS26', section: 'CSE-6A', stream: 'CSE', year: 3, cgpa: 8.95, phone: '9876500010', email: 'student@eduflow.edu', photoUrl: '', status: 'Enrolled' },
  { id: 'STU001', name: 'Aarav Sharma', roll: '1ST21CS001', section: 'CSE-6A', stream: 'CSE', year: 3, cgpa: 8.92, phone: '9876500011', email: 'aarav.sharma@eduflow.edu', photoUrl: '', status: 'Enrolled' },
  { id: 'STU002', name: 'Diya Patel', roll: '1ST21CS002', section: 'CSE-6A', stream: 'CSE', year: 3, cgpa: 9.15, phone: '9876500012', email: 'diya.patel@eduflow.edu', photoUrl: '', status: 'Enrolled' },
  { id: 'STU003', name: 'Rohan Verma', roll: '1ST21EC014', section: 'ECE-6A', stream: 'ECE', year: 3, cgpa: 7.84, phone: '9876500013', email: 'rohan.v@eduflow.edu', photoUrl: '', status: 'Enrolled' },
  { id: 'STU004', name: 'Sneha Kulkarni', roll: '1ST22ME005', section: 'MECH-A', stream: 'MECH', year: 2, cgpa: 8.41, phone: '9876500014', email: 'sneha.k@eduflow.edu', photoUrl: '', status: 'Enrolled' }
]

export const dismissedStudents = []

export function nextStudentId() {
  studentSeq += 1
  return `STU${String(studentSeq).padStart(3, '0')}`
}

export function getRosterForSection(section, courseId) {
  const active = adminStudents.filter(s => s.status !== 'Dismissed')
  if (!section && !courseId) return active
  const normSec = String(section || '').trim().toUpperCase()
  const normCourse = String(courseId || '').trim().toUpperCase()
  const matches = active.filter(s => {
    const sSec = String(s.section || '').toUpperCase()
    const sStream = String(s.stream || '').toUpperCase()
    if (normSec && sSec === normSec) return true
    if (normSec && normSec.startsWith(sStream) && sStream.length >= 2) return true
    if (normCourse.startsWith('CS') && sStream === 'CSE') return true
    if (normCourse.startsWith('EC') && sStream === 'ECE') return true
    if (normCourse.startsWith('ME') && sStream === 'MECH') return true
    return false
  })
  return matches.length > 0 ? matches : active
}

export function sanitizePhotoInput(rawUrl) {
  if (rawUrl === undefined || rawUrl === null || rawUrl === '') return { ok: true, value: '' }
  if (typeof rawUrl !== 'string') return { ok: false, error: 'photoUrl must be a string' }
  const trimmed = rawUrl.trim()
  if (!trimmed) return { ok: true, value: '' }
  const lower = trimmed.toLowerCase()
  if (lower.includes('<svg') || lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:text')) {
    return { ok: false, error: 'Invalid photoUrl: only PNG/JPEG/WEBP images or safe HTTPS URLs are allowed' }
  }
  if (lower.startsWith('data:image/')) {
    if (trimmed.length > 2200000) {
      return { ok: false, error: 'Student photo exceeds 1.5 MB upload limit after compression' }
    }
    if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
      return { ok: false, error: 'Invalid data URL: only base64 PNG, JPEG, or WEBP images are allowed' }
    }
    const cleanDataUrl = trimmed.replace(/\s+/g, '')
    return { ok: true, value: cleanDataUrl }
  }
  if (trimmed.length > 512 || /[\s"'<>]/.test(trimmed)) {
    return { ok: false, error: 'Invalid photoUrl format' }
  }
  if (/^(https?:\/\/|\/assets\/|\/uploads\/)/i.test(trimmed)) {
    return { ok: true, value: trimmed }
  }
  return { ok: false, error: 'Invalid photoUrl: only PNG/JPEG/WEBP data URLs or safe HTTP(S)/asset URLs are allowed' }
}

export function upsertRosterStudentPhoto({
  id,
  rollNumber,
  roll,
  name,
  email,
  department,
  stream,
  section,
  phone,
  photoUrl,
  dpdpConsent,
} = {}) {
  const cleanRoll = String(rollNumber || roll || '').trim()
  const cleanEmail = String(email || '').trim().toLowerCase()
  const idx = adminStudents.findIndex(
    s =>
      (id && String(s.id) === String(id)) ||
      (cleanRoll && String(s.roll || '').toLowerCase() === cleanRoll.toLowerCase()) ||
      (cleanEmail && String(s.email || '').toLowerCase() === cleanEmail)
  )
  const derivedStream = String(stream || department || 'CSE').toUpperCase().includes('ELEC')
    ? 'ECE'
    : String(stream || department || 'CSE').toUpperCase().includes('MECH')
      ? 'MECH'
      : String(stream || department || 'CSE').split(/\s+/)[0].slice(0, 12) || 'CSE'
  const derivedSection = section || (derivedStream === 'CSE' ? 'CSE-6A' : `${derivedStream}-A`)

  if (idx !== -1) {
    if (photoUrl !== undefined) adminStudents[idx].photoUrl = photoUrl
    if (section) adminStudents[idx].section = section
    if (dpdpConsent !== undefined) adminStudents[idx].dpdpConsent = Boolean(dpdpConsent)
    else if (photoUrl) adminStudents[idx].dpdpConsent = true
    if (name && (!adminStudents[idx].name || adminStudents[idx].name === 'Student')) adminStudents[idx].name = name
    if (cleanEmail && !adminStudents[idx].email) adminStudents[idx].email = cleanEmail
    adminStudents[idx].updatedAt = new Date().toISOString()
    return adminStudents[idx]
  }

  const created = {
    id: id ? String(id) : nextStudentId(),
    name: String(name || 'Student').trim() || 'Student',
    roll: cleanRoll || `STU-${Date.now().toString().slice(-5)}`,
    section: derivedSection,
    stream: derivedStream,
    year: 3,
    cgpa: 8.2,
    phone: String(phone || '9876500000').replace(/\D/g, '').slice(-10) || '9876500000',
    email: cleanEmail || '',
    photoUrl: photoUrl || '',
    dpdpConsent: dpdpConsent !== undefined ? Boolean(dpdpConsent) : Boolean(photoUrl),
    status: 'Enrolled',
    updatedAt: new Date().toISOString(),
  }
  adminStudents.push(created)
  return created
}
