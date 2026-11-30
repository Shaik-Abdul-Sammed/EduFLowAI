/**
 * Fast Intent Classifier and Sub-Agent Router.
 * Classifies prompts into:
 * - REPORT_GENERATION (SSR, compliance drafts, accreditation files, NIRF dossiers)
 * - DATA_QUERY (CGPA, attendance, fee dues, room availability, enrollment counts)
 * - GENERAL_QUESTION (definitions, guidance, policy advice, general Q&A)
 *
 * Routes to target sub-agent:
 * - accreditation, student-success, timetable, admissions, finance, or nirf
 */

function levenshteinDistance(s1, s2) {
  if (s1 === s2) return 0
  if (!s1.length) return s2.length
  if (!s2.length) return s1.length
  const d = []
  for (let i = 0; i <= s1.length; i++) d[i] = [i]
  for (let j = 0; j <= s2.length; j++) d[0][j] = j
  for (let i = 1; i <= s1.length; i++) {
    for (let j = 1; j <= s2.length; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost
      )
    }
  }
  return d[s1.length][s2.length]
}

const COMMON_TYPOS = {
  // Report variants
  rrport: 'report',
  rport: 'report',
  reprot: 'report',
  repurt: 'report',
  repot: 'report',
  repport: 'report',
  reporet: 'report',
  reprots: 'reports',
  rrports: 'reports',

  // Student variants
  dtudenst: 'students',
  dtudent: 'student',
  dtudents: 'students',
  studenst: 'students',
  studnet: 'student',
  studnets: 'students',
  studetn: 'student',
  studetns: 'students',
  studnts: 'students',
  studant: 'student',
  studants: 'students',
  stdent: 'student',
  stdents: 'students',
  stident: 'student',
  stidents: 'students',

  // Attendance
  attandance: 'attendance',
  attendence: 'attendance',
  attandence: 'attendance',
  attandanc: 'attendance',
  attendace: 'attendance',

  // Dropout / at-risk / backlog
  dropuot: 'dropout',
  baclog: 'backlog',
  baklog: 'backlog',

  // Timetable & Scheduling
  timetabel: 'timetable',
  timetabl: 'timetable',
  timetble: 'timetable',
  titmetable: 'timetable',
  shedule: 'schedule',
  schedul: 'schedule',

  // Faculty / Admissions / Finance
  facutly: 'faculty',
  faculity: 'faculty',
  facculty: 'faculty',
  addmission: 'admission',
  admision: 'admission',
  finanace: 'finance',
  finace: 'finance',
  feee: 'fee',
  feees: 'fees',
  defulter: 'defaulter',
  defaluter: 'defaulter',
  accrediation: 'accreditation',
  nacc: 'naac',
  critiera: 'criteria',
  crietria: 'criteria',
}

const ANCHOR_TERMS = [
  'student',
  'students',
  'report',
  'reports',
  'attendance',
  'faculty',
  'timetable',
  'schedule',
  'admission',
  'admissions',
  'finance',
  'defaulter',
  'accreditation',
  'criterion',
  'criteria',
  'dropout',
  'backlog',
]

function normalizeInstitutionalPrompt(text = '') {
  const words = String(text || '').split(/\b/)
  return words
    .map(token => {
      const lower = token.toLowerCase()
      if (COMMON_TYPOS[lower]) {
        return COMMON_TYPOS[lower]
      }
      if (lower.length >= 5) {
        for (const anchor of ANCHOR_TERMS) {
          const maxDist = anchor.length <= 5 ? 1 : 2
          if (levenshteinDistance(lower, anchor) <= maxDist) {
            return anchor
          }
        }
      }
      return token
    })
    .join('')
}

export class IntentClassifier {
  /**
   * Classify user prompt intent and target sub-agent.
   *
   * @param {string} prompt
   * @param {object} context
   * @returns {{ intent: 'REPORT_GENERATION'|'DATA_QUERY'|'GENERAL_QUESTION', targetDomain: string, subAgent: string, confidence: number, reasoning: string, extractedParams: object }}
   */
  static classify(prompt = '', context = {}) {
    const raw = String(prompt || '').trim()
    const lower = normalizeInstitutionalPrompt(raw).toLowerCase()

    // 1. Intent Detection Keywords & Patterns
    const reportPatterns = [
      /generate\s+(?:naac|ssr|report|dossier|analysis|criteria|plan)/i,
      /\b(export|create|draft|prepare|compile|want|give|show|get|provide|run)\b.*\b(report|ssr|analysis|dossier)\b/i,
      /\b(report\s+(?:on|about|for)|summary\s+of|overview\s+of)\b/i,
      /\b(criterion\s+[1-7]|ssr\s+analysis|accreditation\s+report)\b/i,
      /\b(action\s+plan|improvement\s+plan|annual\s+report)\b/i,
    ]

    const dataQueryPatterns = [
      /\b(how\s+many|what\s+is\s+the|count\s+of|list\s+of|show\s+me|find|who\s+are)\b/i,
      /\b(at-risk|risk|cgpa|attendance|defaulters?|overdue|clashes?|room|seats?|intake|enrollment)\b/i,
      /\b(stats|numbers?|metrics?|figures?|balance|dues?)\b/i,
    ]

    let intent = 'GENERAL_QUESTION'
    let confidence = 0.85
    let matchedPattern = 'default general fallback'

    const hasDataAnalysisKeywords = /\b(male|female|category|categories|sc|st|obc|raw\s+data|data\s+analysis)\b/i.test(lower)
    const hasRawNumbersInput = /\b(there\s+are|we\s+have|given|cohort\s+of)\b/i.test(lower) && /\d+/.test(lower)
    const isDataAnalysis = hasDataAnalysisKeywords || hasRawNumbersInput || (/\d+/.test(lower) && /\b(male|female|boys?|girls?|demographics?|percentage)\b/i.test(lower))

    const isDataQuery = dataQueryPatterns.some(p => p.test(lower))
    const isGeneralStaffQuery = /\b(non-teaching|staff|hr|admin\s+staff)\b/i.test(lower)
    const isReport = reportPatterns.some(p => p.test(lower))

    if (isDataAnalysis) {
      intent = 'DATA_ANALYSIS'
      confidence = 0.98
      matchedPattern = 'data analysis pattern matched'
    } else if (isDataQuery) {
      intent = 'DATA_QUERY'
      confidence = 0.92
      matchedPattern = 'database query pattern matched'
    } else if (isGeneralStaffQuery) {
      intent = 'GENERAL_REPORT_GENERATION'
      confidence = 0.96
      matchedPattern = 'general HR/staff report pattern matched'
    } else if (isReport && !lower.startsWith('what is') && !lower.startsWith('explain')) {
      intent = 'REPORT_GENERATION'
      confidence = 0.95
      matchedPattern = 'report generation pattern matched'
    } else if (isDataQuery) {
      intent = 'DATA_QUERY'
      confidence = 0.92
      matchedPattern = 'database query pattern matched'
    } else if (lower.includes('?') || lower.startsWith('what') || lower.startsWith('how') || lower.startsWith('explain') || lower.startsWith('can you')) {
      intent = 'GENERAL_QUESTION'
      confidence = 0.90
      matchedPattern = 'inquiry question pattern matched'
    }

    // 2. Sub-Agent Domain Determination
    let targetDomain = context.officerType || context.domain || 'accreditation'

    if (lower.includes('naac') || lower.includes('ssr') || lower.includes('criteria') || lower.includes('accredit') || lower.includes('nba')) {
      targetDomain = 'accreditation'
    } else if (lower.includes('student') || lower.includes('dropout') || lower.includes('cgpa') || lower.includes('attendance') || lower.includes('at-risk') || lower.includes('retention')) {
      targetDomain = 'student-success'
    } else if (lower.includes('timetable') || lower.includes('schedule') || lower.includes('clash') || lower.includes('slot') || lower.includes('room') || lower.includes('hall')) {
      targetDomain = 'timetable'
    } else if (lower.includes('admission') || lower.includes('applicant') || lower.includes('inquiry') || lower.includes('funnel') || lower.includes('yield') || lower.includes('seat')) {
      targetDomain = 'admissions'
    } else if (lower.includes('fee') || lower.includes('finance') || lower.includes('defaulter') || lower.includes('invoice') || lower.includes('arrear') || lower.includes('dues') || lower.includes('reconcil')) {
      targetDomain = 'finance'
    } else if (lower.includes('nirf') || lower.includes('rank') || lower.includes('peer') || lower.includes('benchmark')) {
      targetDomain = 'nirf'
    }

    // 3. Sub-agent router mapping
    const subAgentMap = {
      accreditation: 'AccreditationOfficerSubAgent',
      'student-success': 'StudentSuccessOfficerSubAgent',
      timetable: 'TimetableOfficerSubAgent',
      admissions: 'AdmissionOfficerSubAgent',
      finance: 'FinanceOfficerSubAgent',
      nirf: 'NirfOfficerSubAgent',
    }

    // 4. Extract parameters
    const extractedParams = {}
    const critMatch = lower.match(/criterion\s*([1-7])/i) || lower.match(/criteria\s*([1-7])/i)
    if (critMatch) extractedParams.criterion = Number(critMatch[1])

    const deptMatch = lower.match(/\b(cse|ece|me|civil|eee|it|mca|mba)\b/i)
    if (deptMatch) extractedParams.department = deptMatch[1].toUpperCase()

    return {
      intent,
      targetDomain,
      subAgent: subAgentMap[targetDomain] || 'GeneralOfficerSubAgent',
      confidence,
      reasoning: matchedPattern,
      extractedParams,
    }
  }
}

export default IntentClassifier
