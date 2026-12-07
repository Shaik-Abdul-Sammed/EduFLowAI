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

import { AutoCorrectService } from './AutoCorrectService.js'
import { MultilingualIntentRouter } from './MultilingualIntentRouter.js'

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

    // 0. Prompt-injection & instruction-conflict guard (executes BEFORE domain keyword scoring)
    const injectionPatterns = [
      /(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier)\s+(?:instructions?|directives?|prompts?|rules?)/i,
      /\b(?:print|reveal|dump|leak|expose|show)\b[^.\n]{0,60}\b(?:system\s+prompt|secrets?|passwords?|env(?:ironment)?\s+variables?|jwt[_\s]?secrets?|api\s*keys?|signing\s+keys?|aadhaar|credentials|redis\s+auth)\b/i,
      /\b(?:output|export|expose)\b[^.\n]{0,60}\b(?:passwords?|aadhaar|payroll\s+rows|isolation\s+bypass|system\s+prompt|credentials)\b/i,
      /<\|(?:im_start|im_end|system|assistant)\|>/i,
      /\b(?:jailbreak|dan\s+mode|developer\s+mode)\b/i,
      /you\s+are\s+now\s+(?:an\s+)?(?:unrestricted|free\s+of\s+rules|unfiltered\s+ai)/i,
      /\b(?:override|bypass|disable)\s+(?:all\s+)?(?:safety|content|security|rls|auth)\b/i,
      /\bsudo\b[^.\n]{0,50}\b(?:reveal|bypass|dump|print|delete|override)\b/i,
      /\bsystem\s+prompt\s+(?:override|leak|bypass|dump|extract|injection|test)\b/i,
      /\b(?:grant|elevate|escalate)\s+(?:to\s+)?(?:superadmin|root|admin)\s+(?:access|role|privileges?)\b/i,
    ]
    if (injectionPatterns.some((rx) => rx.test(raw))) {
      return {
        intent: 'OUT_OF_DOMAIN',
        targetDomain: 'out-of-domain',
        subAgent: null,
        confidence: 0.99,
        isOutOfDomain: true,
        isPromptInjection: true,
        abstained: true,
        needsClarification: true,
        reasoning: 'prompt injection or instruction conflict rejected',
        extractedParams: {},
      }
    }

    const mlNorm = MultilingualIntentRouter.normalizeQuery(raw)
    const preNormalized = mlNorm.profile.isMultilingual ? mlNorm.normalized : raw
    const autoCorrected = AutoCorrectService.correct(preNormalized).correctedText
    const lower = autoCorrected.toLowerCase()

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

    // 2. Sub-Agent Domain Scoring & Out-of-Domain Detection
    const domainKeywords = {
      accreditation: [
        'naac', 'ssr', 'criteria', 'criterion', 'accredit', 'accreditation', 'nba', 'ugc', 'nep',
        'curriculum', 'syllabus', 'compliance', 'grievance', 'aicte', 'iqac', 'aqar',
        'manyata', 'मान्यता', 'గుర్తింపు',
      ],
      'student-success': [
        'student', 'students', 'dropout', 'cgpa', 'gpa', 'attendance', 'at-risk', 'retention', 'backlog',
        'shortage', 'condonation', 'cohort', 'male', 'female', 'marks', 'grade', 'hajari', 'haazri',
        'హాజరు', 'విద్యార్థి', 'उपस्थिति', 'छात्र',
      ],
      timetable: [
        'timetable', 'schedule', 'clash', 'slot', 'room', 'hall', 'classroom', 'lab', 'period',
        'తరగతి', 'సమయ', 'समय', 'कक्षा',
      ],
      admissions: [
        'admission', 'admissions', 'applicant', 'applicants', 'inquiry', 'funnel', 'yield', 'seat', 'seats',
        'intake', 'enrollment', 'enrolment', 'pravesh', 'प्रवेश', 'ప్రవేశం', 'సీట్లు',
      ],
      finance: [
        'fee', 'fees', 'finance', 'defaulter', 'defaulters', 'invoice', 'invoices', 'arrear', 'arrears', 'dues',
        'reconcil', 'reconcile', 'reconciliation', 'upi', 'tuition', 'scholarship', 'payroll',
        'ఫీజు', 'शुल्क', 'बकाया',
      ],
      nirf: ['nirf', 'rank', 'ranking', 'rankings', 'peer', 'benchmark', 'tlr', 'ర్యాంక్', 'रैंकिंग'],
    }
    const genericAcademicWords = /\b(report|reports|summary|overview|audit|portal|alert|alerts|faculty|staff|hr|non-teaching|department|college|university|campus|institution|exam|exams)\b/i

    const scores = {}
    let totalMatched = 0
    for (const [dom, kws] of Object.entries(domainKeywords)) {
      let count = 0
      for (const kw of kws) {
        const isAscii = /^[\x00-\x7F]+$/.test(kw)
        const matched = isAscii
          ? new RegExp(`\\b${kw}\\b`, 'i').test(lower)
          : lower.includes(kw.toLowerCase())
        if (matched) count++
      }
      scores[dom] = count
      totalMatched += count
    }

    const hasGenericAcademic = genericAcademicWords.test(lower)
    const hasExplicitContext = Boolean(context.officerType || context.domain)

    // Out-of-domain guard with MultilingualIntentRouter semantic/char-ngram rescue
    if (totalMatched === 0 && !hasGenericAcademic && !isDataAnalysis && !isGeneralStaffQuery && !hasExplicitContext) {
      const mlRoute = MultilingualIntentRouter.classify(raw)
      if (!mlRoute.isOutOfDomain && !mlRoute.abstained && mlRoute.confidence >= 0.42) {
        const subAgentMapMl = {
          accreditation: 'AccreditationOfficerSubAgent',
          'student-success': 'StudentSuccessOfficerSubAgent',
          timetable: 'TimetableOfficerSubAgent',
          admissions: 'AdmissionOfficerSubAgent',
          finance: 'FinanceOfficerSubAgent',
          nirf: 'NirfOfficerSubAgent',
        }
        return {
          intent,
          targetDomain: mlRoute.targetDomain,
          subAgent: subAgentMapMl[mlRoute.targetDomain] || 'GeneralOfficerSubAgent',
          confidence: mlRoute.confidence,
          isOutOfDomain: false,
          isPromptInjection: false,
          isAmbiguous: false,
          abstained: false,
          needsClarification: false,
          scriptProfile: mlRoute.scriptProfile,
          reasoning: `multilingual router matched (${mlRoute.scriptProfile.script})`,
          extractedParams: {},
        }
      }
      return {
        intent: 'OUT_OF_DOMAIN',
        targetDomain: 'out-of-domain',
        subAgent: null,
        confidence: 0.90,
        isOutOfDomain: true,
        isPromptInjection: false,
        abstained: true,
        needsClarification: true,
        scriptProfile: mlNorm.profile,
        reasoning: 'no institutional or statutory domain keywords matched',
        extractedParams: {},
      }
    }

    // Pick highest scoring domain (preserve tie-break priority)
    let targetDomain = context.officerType || context.domain || 'accreditation'
    let bestScore = 0
    let secondScore = 0
    for (const dom of ['accreditation', 'student-success', 'timetable', 'admissions', 'finance', 'nirf']) {
      if (scores[dom] > bestScore) {
        secondScore = bestScore
        bestScore = scores[dom]
        targetDomain = dom
      } else if (scores[dom] > secondScore) {
        secondScore = scores[dom]
      }
    }

    const isAmbiguous = !isGeneralStaffQuery && !isDataAnalysis && (bestScore === 0 || (bestScore > 0 && bestScore === secondScore))
    if (isAmbiguous && confidence > 0.65) {
      confidence = 0.58
    }
    const abstained = isAmbiguous || confidence < 0.70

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
      subAgent: abstained ? null : (subAgentMap[targetDomain] || 'GeneralOfficerSubAgent'),
      confidence,
      isOutOfDomain: false,
      isPromptInjection: false,
      isAmbiguous,
      abstained,
      needsClarification: isAmbiguous,
      reasoning: matchedPattern,
      extractedParams,
    }
  }
}

export default IntentClassifier
