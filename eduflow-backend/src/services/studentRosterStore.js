// Shared in-memory student roster store used by Admin/Faculty Student CRUD and CV Photo Attendance

let studentSeq = 4

export const adminStudents = [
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
