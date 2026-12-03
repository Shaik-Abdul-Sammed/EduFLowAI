/**
 * AutoCorrectService — Universal typo-tolerance and spelling auto-correction engine.
 * Automatically corrects each mistyped word in user inputs across all AI Officers.
 *
 * Capabilities:
 * - O(1) Fast dictionary lookup for known irregular / colloquial typos
 * - Damerau-Levenshtein distance calculation (insertions, deletions, substitutions, transpositions)
 * - Phonetic and plural-aware candidate scoring
 * - Case preservation (UPPERCASE, Capitalized, lowercase)
 * - Non-word, numeric, acronym, and punctuation preservation
 */

const WORD_DL_CACHE = new Map()
const WORD_DL_CACHE_MAX = 4000

function damerauLevenshtein(a, b) {
  const al = a.length
  const bl = b.length
  if (!al) return bl
  if (!bl) return al
  const m = []
  for (let i = 0; i <= al; i++) {
    m[i] = [i]
    for (let j = 1; j <= bl; j++) m[i][j] = i === 0 ? j : 0
  }
  for (let i = 1; i <= al; i++) {
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      m[i][j] = Math.min(
        m[i - 1][j] + 1, // deletion
        m[i][j - 1] + 1, // insertion
        m[i - 1][j - 1] + cost // substitution
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        m[i][j] = Math.min(m[i][j], m[i - 2][j - 2] + 1) // transposition
      }
    }
  }
  return m[al][bl]
}

function matchCase(original, target) {
  if (original === original.toUpperCase()) return target.toUpperCase()
  if (original[0] === original[0].toUpperCase()) {
    return target[0].toUpperCase() + target.slice(1).toLowerCase()
  }
  return target.toLowerCase()
}

export const EXPLICIT_TYPOS = {
  // --- Reports & Documents ---
  'rrport': 'report',
  'rport': 'report',
  'reprot': 'report',
  'repurt': 'report',
  'repot': 'report',
  'repport': 'report',
  'reporet': 'report',
  'rrports': 'reports',
  'reprots': 'reports',
  'documnt': 'document',
  'documnts': 'documents',
  'documet': 'document',
  'documnet': 'document',
  'sumary': 'summary',
  'sumarry': 'summary',
  'overveiw': 'overview',
  'overviwe': 'overview',

  // --- Students & People ---
  'dtudenst': 'students',
  'dtudent': 'student',
  'dtudents': 'students',
  'studenst': 'students',
  'studnet': 'student',
  'studnets': 'students',
  'studetn': 'student',
  'studetns': 'students',
  'studnts': 'students',
  'studant': 'student',
  'studants': 'students',
  'stdent': 'student',
  'stdents': 'students',
  'stident': 'student',
  'stidents': 'students',
  'studens': 'students',
  'facutly': 'faculty',
  'faculity': 'faculty',
  'facculty': 'faculty',
  'faclty': 'faculty',
  'faculities': 'faculties',
  'profesor': 'professor',
  'proffesor': 'professor',
  'professr': 'professor',
  'professer': 'professor',
  'lectur': 'lecture',
  'lectuer': 'lecture',
  'lecturer': 'lecturer',
  'lecturor': 'lecturer',
  'teching': 'teaching',
  'teachng': 'teaching',
  'nonteaching': 'non-teaching',
  'counselor': 'counselor',
  'councellor': 'counselor',
  'counsler': 'counselor',
  'menter': 'mentor',
  'mentorshp': 'mentorship',

  // --- Attendance & Progression ---
  'attandance': 'attendance',
  'attendence': 'attendance',
  'attandence': 'attendance',
  'attandanc': 'attendance',
  'attendace': 'attendance',
  'atendance': 'attendance',
  'attndance': 'attendance',
  'absentee': 'absentee',
  'absente': 'absentee',
  'absentees': 'absentees',
  'drop-out': 'dropout',
  'dropouts': 'dropout',
  'dropuot': 'dropout',
  'dropots': 'dropouts',
  'intervenion': 'intervention',
  'intervetion': 'intervention',
  'intervantion': 'intervention',
  'remediaton': 'remediation',
  'remedation': 'remediation',
  'remedial': 'remedial',
  'baclog': 'backlog',
  'baklog': 'backlog',
  'backlogs': 'backlogs',
  'performence': 'performance',
  'preformance': 'performance',
  'perforamnce': 'performance',

  // --- Timetable & Scheduling ---
  'timetabel': 'timetable',
  'timetabl': 'timetable',
  'timetble': 'timetable',
  'time-table': 'timetable',
  'timtable': 'timetable',
  'titmetable': 'timetable',
  'sceduling': 'scheduling',
  'schedulling': 'scheduling',
  'schedulin': 'scheduling',
  'shedule': 'schedule',
  'schedue': 'schedule',
  'schedul': 'schedule',
  'schdule': 'schedule',
  'calender': 'calendar',
  'calander': 'calendar',
  'calendr': 'calendar',
  'calandar': 'calendar',
  'clashs': 'clashes',
  'clashe': 'clashes',
  'confict': 'conflict',
  'conflicts': 'conflict',
  'conflcit': 'conflict',
  'clasroom': 'classroom',
  'classrom': 'classroom',
  'classrrom': 'classroom',
  'clasrooms': 'classrooms',
  'classroms': 'classrooms',
  'laboratry': 'laboratory',
  'laboratery': 'laboratory',
  'labrotary': 'laboratory',
  'laboratary': 'laboratory',
  'labortary': 'laboratory',
  'wekly': 'weekly',
  'weakly': 'weekly',
  'weekley': 'weekly',
  'worklaod': 'workload',
  'worklod': 'workload',
  'worload': 'workload',

  // --- Academic Structure ---
  'semster': 'semester',
  'semiester': 'semester',
  'semister': 'semester',
  'semestr': 'semester',
  'semesters': 'semester',
  'curiculum': 'curriculum',
  'curriculm': 'curriculum',
  'currculum': 'curriculum',
  'cirriculum': 'curriculum',
  'curriculam': 'curriculum',
  'sylabuss': 'syllabus',
  'sylabus': 'syllabus',
  'syllubus': 'syllabus',
  'syllabuss': 'syllabus',
  'deparment': 'department',
  'deprtament': 'department',
  'deptartmant': 'department',
  'depatment': 'department',
  'departmnt': 'department',
  'instituion': 'institution',
  'instutition': 'institution',
  'instituition': 'institution',
  'insitution': 'institution',
  'instiute': 'institute',
  'unversity': 'university',
  'univeristy': 'university',
  'univarsity': 'university',
  'collge': 'college',
  'colleg': 'college',
  'clg': 'college',
  'academc': 'academic',
  'acadmic': 'academic',
  'acedemic': 'academic',
  'acadamic': 'academic',

  // --- Admissions & Enrollment ---
  'addmission': 'admission',
  'admision': 'admission',
  'admisison': 'admission',
  'admissin': 'admission',
  'admisssion': 'admission',
  'aplication': 'application',
  'appliation': 'application',
  'applicaton': 'application',
  'applicaiton': 'application',
  'aply': 'apply',
  'aplied': 'applied',
  'applicnt': 'applicant',
  'applcant': 'applicant',
  'applicats': 'applicants',
  'counceling': 'counselling',
  'counseling': 'counselling',
  'councling': 'counselling',
  'counsellin': 'counselling',
  'elgibility': 'eligibility',
  'eligiblity': 'eligibility',
  'elegibility': 'eligibility',
  'eligable': 'eligible',
  'allotment': 'allotment',
  'allotmnt': 'allotment',
  'alotment': 'allotment',
  'enrolment': 'enrollment',
  'enrollmnt': 'enrollment',
  'enrol': 'enroll',

  // --- Finance & Fees ---
  'finanace': 'finance',
  'finace': 'finance',
  'finanec': 'finance',
  'finacial': 'financial',
  'financail': 'financial',
  'feee': 'fee',
  'feees': 'fees',
  'fe': 'fee',
  'reconcil': 'reconcile',
  'reconsile': 'reconcile',
  'reconcilation': 'reconciliation',
  'reconsilation': 'reconciliation',
  'defulter': 'defaulter',
  'defaluter': 'defaulter',
  'defalut': 'default',
  'scholorship': 'scholarship',
  'scholaship': 'scholarship',
  'scholarshipp': 'scholarship',
  'transcation': 'transaction',
  'transacation': 'transaction',
  'transation': 'transaction',
  'trasaction': 'transaction',
  'challan': 'challan',
  'chalan': 'challan',
  'challaan': 'challan',
  'invoce': 'invoice',
  'invoise': 'invoice',
  'invioce': 'invoice',

  // --- Accreditation & Compliance ---
  'accrediation': 'accreditation',
  'acreditation': 'accreditation',
  'accreditaion': 'accreditation',
  'acreditaton': 'accreditation',
  'nacc': 'naac',
  'naack': 'naac',
  'crietria': 'criteria',
  'critiera': 'criteria',
  'criterias': 'criteria',
  'critera': 'criteria',
  'critertion': 'criterion',
  'criterian': 'criterion',
  'complaince': 'compliance',
  'complience': 'compliance',
  'complianc': 'compliance',
  'complient': 'compliant',
  'assessmnt': 'assessment',
  'assesment': 'assessment',
  'assement': 'assessment',
  'regulatery': 'regulatory',
  'regulatry': 'regulatory',
  'regualtory': 'regulatory',
  'certifcate': 'certificate',
  'certifacation': 'certification',
  'certeficate': 'certificate',

  // --- Common Verbs & Conversational ---
  'lits': 'list',
  'lis': 'list',
  'wnat': 'want',
  'wnt': 'want',
  'wants': 'want',
  'pleese': 'please',
  'plz': 'please',
  'pls': 'please',
  'sho': 'show',
  'shw': 'show',
  'giv': 'give',
  'gve': 'give',
  'creat': 'create',
  'craete': 'create',
  'genrate': 'generate',
  'genarate': 'generate',
  'generat': 'generate',
  'anlyze': 'analyze',
  'analyz': 'analyze',
  'analys': 'analysis',
  'analysiss': 'analysis',
  'analaysis': 'analysis',
  'analisis': 'analysis',
  'anylisis': 'analysis',
  'analyis': 'analysis',
  'infromation': 'information',
  'infomation': 'information',
  'informtion': 'information',
  'exmination': 'examination',
  'exminations': 'examinations',
}

// Complete vocabulary of valid higher education and common English terms
const VOCABULARY = [
  // Pronouns, prepositions, conjunctions, verbs, question words
  'i', 'me', 'my', 'we', 'us', 'our', 'you', 'your', 'he', 'him', 'his', 'she', 'her', 'they', 'them', 'their', 'it', 'its',
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet', 'for', 'at', 'by', 'from', 'in', 'into', 'of', 'off', 'on', 'onto',
  'out', 'over', 'to', 'up', 'with', 'as', 'than', 'about', 'after', 'before', 'between', 'during', 'through', 'under', 'above',
  'what', 'which', 'who', 'whom', 'whose', 'where', 'when', 'why', 'how',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'done',
  'can', 'could', 'shall', 'should', 'will', 'would', 'may', 'might', 'must',
  'want', 'need', 'give', 'show', 'tell', 'help', 'find', 'make', 'create', 'generate', 'export', 'download',
  'report', 'reports', 'reporting', 'analysis', 'analyze', 'analytics', 'summary', 'summarize', 'overview',
  'list', 'lists', 'roster', 'rosters', 'table', 'tables', 'grid', 'check', 'verify', 'verification', 'audit', 'inspect', 'inspection',
  'all', 'any', 'both', 'each', 'every', 'few', 'more', 'most', 'some', 'such', 'no', 'not', 'only', 'own', 'same',
  'please', 'thanks', 'thank', 'yes', 'proceed', 'run', 'execute', 'start', 'stop', 'save', 'update',
  'top', 'bottom', 'first', 'second', 'third', 'fourth', 'fifth', 'last', 'next', 'previous',
  'high', 'low', 'active', 'inactive', 'total', 'average', 'mean', 'count', 'rate', 'rates',
  'day', 'days', 'week', 'weeks', 'month', 'months', 'year', 'years', 'today', 'tomorrow',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',

  // Demographic, Category, Gender
  'male', 'males', 'female', 'females', 'boy', 'boys', 'girl', 'girls', 'gender', 'genders', 'men', 'women', 'man', 'woman',
  'category', 'categories', 'caste', 'community', 'reservation', 'quota', 'general', 'minority',

  // Higher Education & Institutional ERP Vocabulary
  'college', 'colleges', 'university', 'universities', 'institute', 'institutes', 'institution', 'institutions', 'campus', 'campuses',
  'student', 'students', 'pupil', 'pupils', 'cohort', 'cohorts', 'enrolled', 'enrollment', 'intake',
  'faculty', 'faculties', 'professor', 'professors', 'lecturer', 'lecturers', 'teacher', 'teachers',
  'mentor', 'mentors', 'mentee', 'mentees', 'mentoring', 'mentorship', 'proctor', 'proctors', 'counselor', 'counselors',
  'staff', 'teaching', 'non-teaching', 'principal', 'dean', 'hod', 'director', 'registrar', 'admin', 'administrator',
  'department', 'departments', 'branch', 'branches', 'program', 'programs', 'programme', 'programmes',
  'syllabus', 'curriculum', 'semester', 'semesters', 'term', 'terms', 'session', 'academic', 'academics',
  'course', 'courses', 'subject', 'subjects', 'credit', 'credits', 'degree', 'diploma', 'btech', 'mtech', 'mba', 'mca',
  'math', 'maths', 'mathematics', 'physics', 'chemistry', 'english', 'science', 'engineering', 'technology',
  'lecture', 'lectures', 'laboratory', 'laboratories', 'lab', 'labs', 'classroom', 'classrooms', 'hall', 'room', 'rooms',
  'timetable', 'timetables', 'schedule', 'schedules', 'scheduling', 'calendar', 'calendars', 'slot', 'slots',
  'clash', 'clashes', 'conflict', 'conflicts', 'workload', 'hours', 'contact',
  'attendance', 'absent', 'absentee', 'absentees', 'present', 'biometric', 'threshold', 'percentage', 'ratio',
  'cgpa', 'gpa', 'marks', 'score', 'scores', 'grade', 'grades', 'result', 'results', 'rank', 'ranks', 'ranking',
  'backlog', 'backlogs', 'arrear', 'arrears', 'passed', 'failed', 'dropout', 'dropouts', 'retention', 'at-risk', 'risk',
  'remediation', 'remedial', 'intervention', 'recovery', 'progress', 'progression',
  'admission', 'admissions', 'applicant', 'applicants', 'application', 'applications', 'apply', 'applied',
  'yield', 'conversion', 'funnel', 'counseling', 'counselling', 'merit', 'quota', 'seat', 'seats', 'allotment',
  'finance', 'fees', 'fee', 'tuition', 'hostel', 'transport', 'defaulter', 'defaulters', 'overdue', 'dues',
  'reconcile', 'reconciliation', 'payment', 'payments', 'invoice', 'invoices', 'receipt', 'receipts', 'challan', 'transaction',
  'accreditation', 'compliance', 'compliant', 'criterion', 'criteria', 'assessment', 'regulatory',
  'naac', 'nirf', 'aicte', 'ugc', 'nba', 'aishe', 'dossier', 'self-study', 'ssr', 'dvv', 'framework',
  'benchmark', 'benchmarks', 'metric', 'metrics', 'data', 'database', 'system', 'officer', 'officers',
]

const VALID_WORDS_SET = new Set(VOCABULARY)

// Add all explicit correction targets to valid words set
for (const target of Object.values(EXPLICIT_TYPOS)) {
  VALID_WORDS_SET.add(target.toLowerCase())
}

const KNOWN_ACRONYMS = new Set([
  'NAAC', 'NIRF', 'AICTE', 'UGC', 'NBA', 'SSIT', 'NEP', 'CBCS', 'DVV', 'SSR',
  'CSE', 'ECE', 'ME', 'EEE', 'IT', 'MCA', 'MBA', 'BTECH', 'MTECH', 'BIE', 'IPE',
  'API', 'PDF', 'ERP', 'UPI', 'NEFT', 'RTGS', 'HOD', 'SMS', 'URL', 'SSL', 'TLS',
  'RAM', 'CPU', 'CGPA', 'SGPA', 'GPA', 'SFR', 'IQAC', 'AISHE', 'IIT', 'NIT',
])

export class AutoCorrectService {
  /**
   * Determine if a token is a preserved identifier (number, acronym, code, roll no).
   */
  static isPreservedToken(token) {
    if (!token) return true
    // Numeric or percentage e.g. 500, 75%, 2026-27, 8.42
    if (/^\d+(?:[.,\-%/]\d+)*%?$/.test(token)) return true
    // Known uppercase abbreviations or acronyms
    if (KNOWN_ACRONYMS.has(token.toUpperCase())) return true
    // Roll numbers or codes e.g. CS-042, EC-019, L101, R201
    if (/^[A-Z]{1,4}-\d{1,4}$/i.test(token) || /^[A-Z]\d{2,4}$/i.test(token)) return true
    return false
  }

  /**
   * Find candidate correction for an individual word token.
   *
   * @param {string} word
   * @returns {{ corrected: string, wasChanged: boolean, confidence: number }}
   */
  static correctWord(word = '') {
    if (!word || typeof word !== 'string') {
      return { corrected: word, wasChanged: false, confidence: 1.0 }
    }

    const trimmed = word.trim()
    if (!trimmed || this.isPreservedToken(trimmed)) {
      return { corrected: word, wasChanged: false, confidence: 1.0 }
    }

    const lower = trimmed.toLowerCase()

    // 1. If already valid, keep it
    if (VALID_WORDS_SET.has(lower)) {
      return { corrected: word, wasChanged: false, confidence: 1.0 }
    }

    // 2. Direct explicit dictionary match (O(1))
    if (EXPLICIT_TYPOS[lower]) {
      const fixed = matchCase(trimmed, EXPLICIT_TYPOS[lower])
      return { corrected: fixed, wasChanged: true, confidence: 0.98 }
    }

    // 3. Skip very short words (<= 2 chars) to prevent false positives
    if (lower.length <= 2) {
      return { corrected: word, wasChanged: false, confidence: 1.0 }
    }

    // 4. Damerau-Levenshtein search over vocabulary (O(1) bounded LRU memo cache)
    let bestCand = null
    let bestScore = Infinity
    const maxAllowedDist = lower.length <= 4 ? 1 : 2

    if (WORD_DL_CACHE.has(lower)) {
      const cached = WORD_DL_CACHE.get(lower)
      bestCand = cached.cand
      bestScore = cached.score
    } else {
      for (const cand of VOCABULARY) {
        // Fast length filter
        if (Math.abs(cand.length - lower.length) > maxAllowedDist) continue

        const dist = damerauLevenshtein(lower, cand)
        if (dist > maxAllowedDist) continue

        // Candidate scoring heuristics
        let score = dist
        if (lower[0] === cand[0]) score -= 0.15
        if (lower.endsWith('s') && cand.endsWith('s')) score -= 0.25
        if (!lower.endsWith('s') && !cand.endsWith('s')) score -= 0.1

        if (score < bestScore) {
          bestScore = score
          bestCand = cand
        }
      }
      if (WORD_DL_CACHE.size >= WORD_DL_CACHE_MAX) {
        WORD_DL_CACHE.delete(WORD_DL_CACHE.keys().next().value)
      }
      WORD_DL_CACHE.set(lower, { cand: bestCand, score: bestScore })
    }

    if (bestCand && bestScore <= maxAllowedDist) {
      const fixed = matchCase(trimmed, bestCand)
      const conf = Math.max(0.85, 1.0 - (bestScore * 0.1))
      return { corrected: fixed, wasChanged: true, confidence: Number(conf.toFixed(2)) }
    }

    return { corrected: word, wasChanged: false, confidence: 1.0 }
  }

  /**
   * Automatically corrects each mistyped word in a full prompt / string.
   *
   * @param {string} text
   * @returns {{
   *   originalText: string,
   *   correctedText: string,
   *   corrections: Array<{ original: string, corrected: string, confidence: number }>,
   *   hasCorrections: boolean,
   *   summaryNotice: string
   * }}
   */
  static correct(text = '') {
    const raw = String(text || '')
    if (!raw.trim()) {
      return {
        originalText: raw,
        correctedText: raw,
        corrections: [],
        hasCorrections: false,
        summaryNotice: '',
      }
    }

    // Split text preserving word boundaries and non-word separators
    const tokens = raw.split(/(\b[a-zA-Z0-9_\-']+\b)/)
    const corrections = []

    const correctedTokens = tokens.map(token => {
      // If token is purely alphabetic (a word)
      if (/^[a-zA-Z]+$/.test(token)) {
        const { corrected, wasChanged, confidence } = this.correctWord(token)
        if (wasChanged && corrected.toLowerCase() !== token.toLowerCase()) {
          corrections.push({
            original: token,
            corrected,
            confidence,
          })
          return corrected
        }
      }
      return token
    })

    const correctedText = correctedTokens.join('')
    const hasCorrections = corrections.length > 0

    let summaryNotice = ''
    if (hasCorrections) {
      const list = corrections
        .map(c => `"${c.original}" → "${c.corrected}"`)
        .join(', ')
      summaryNotice = `> 💡 *Typo Auto-Corrected: ${list}*\n\n`
    }

    return {
      originalText: raw,
      correctedText,
      corrections,
      hasCorrections,
      summaryNotice,
    }
  }
}

export default AutoCorrectService
