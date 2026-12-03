import { AutoCorrectService } from './AutoCorrectService.js'

const DEVANAGARI_RE = /[\u0900-\u097F]/g
const TELUGU_RE = /[\u0C00-\u0C7F]/g
const LATIN_RE = /[A-Za-z]/g

const ROMANIZED_INDIC_SYNONYMS = {
  // Hindi / Devanagari Romanized
  vidyarthi: 'student',
  vidyarthiyon: 'students',
  chhatra: 'student',
  chatra: 'student',
  hajari: 'attendance',
  haazri: 'attendance',
  upasthiti: 'attendance',
  pariksha: 'exam',
  ank: 'marks',
  pravesh: 'admission',
  shulk: 'fee',
  fees: 'fee',
  bakaya: 'defaulter',
  baqaya: 'defaulter',
  manyata: 'accreditation',
  samay: 'timetable',
  sarni: 'timetable',
  kaksha: 'classroom',
  kamra: 'room',
  shreni: 'ranking',
  chhatravritti: 'scholarship',
  vetan: 'payroll',
  shikshak: 'faculty',
  adhyapak: 'faculty',
  // Telugu Romanized
  vidyardhi: 'student',
  vidyardhulu: 'students',
  hajaru: 'attendance',
  taragati: 'classroom',
  gadi: 'room',
  fizu: 'fee',
  fisu: 'fee',
  baki: 'defaulter',
  gurtimpu: 'accreditation',
  pravesham: 'admission',
  seetlu: 'seats',
  samayam: 'timetable',
  pattika: 'timetable',
  marpu: 'marks',
  utteernata: 'dropout',
}

const DOMAIN_LEXICON = {
  accreditation: [
    'naac', 'ssr', 'criterion', 'criteria', 'accreditation', 'nba', 'ugc', 'nep',
    'curriculum', 'syllabus', 'compliance', 'grievance', 'aicte', 'iqac', 'aqar',
    'manyata', 'मान्यता', 'గుర్తింపు', 'मूल्यांकन', 'प्रत्यायन', 'సంస్థ', 'కోర్సు',
  ],
  'student-success': [
    'student', 'students', 'dropout', 'cgpa', 'gpa', 'attendance', 'at-risk', 'retention',
    'backlog', 'shortage', 'condonation', 'cohort', 'marks', 'grade', 'exam',
    'hajari', 'haazri', 'vidyarthi', 'chhatra', 'హాజరు', 'విద్యార్థి', 'మార్కులు', 'డ్రాపౌట్',
    'उपस्थिति', 'छात्र', 'परीक्षा', 'अंक', 'विद्यार्थी', 'उपस्थिती',
  ],
  timetable: [
    'timetable', 'schedule', 'clash', 'slot', 'room', 'hall', 'classroom', 'lab', 'period',
    'faculty', 'workload', 'తరగతి', 'సమయ', 'గది', 'పట్టిక', 'समय', 'कक्षा', 'कमरा', 'सारणी',
  ],
  admissions: [
    'admission', 'admissions', 'applicant', 'applicants', 'inquiry', 'funnel', 'yield',
    'seat', 'seats', 'intake', 'enrollment', 'enrolment', 'pravesh', 'pravesham', 'seetlu',
    'प्रवेश', 'सीटें', 'नामांकन', 'ప్రవేశం', 'సీట్లు', 'అడ్మిషన్',
  ],
  finance: [
    'fee', 'fees', 'finance', 'defaulter', 'defaulters', 'invoice', 'arrear', 'arrears',
    'dues', 'reconciliation', 'upi', 'tuition', 'scholarship', 'payroll', 'rupees',
    'bakaya', 'shulk', 'fizu', 'baki', 'ఫీజు', 'బకాయి', 'రుసుము', 'शुल्क', 'बकाया', 'फीस',
  ],
  nirf: [
    'nirf', 'rank', 'ranking', 'rankings', 'peer', 'benchmark', 'tlr', 'perception',
    'graduation', 'outreach', 'ర్యాంక్', 'ర్యాంకింగ్', 'रैंकिंग', 'श्रेणी',
  ],
}

const DOMAIN_PROTOTYPES = {
  accreditation: [
    'generate naac criterion ssr accreditation compliance audit report',
    'aqar iqac ugc nba regulatory inspection curriculum syllabus check',
    'సంస్థ గుర్తింపు నాక్ నివేదిక సిలబస్ కంప్లైయన్స్',
    'मान्यता नैक रिपोर्ट पाठ्यक्रम अनुपालन आकलन',
  ],
  'student-success': [
    'identify at risk dropout students low attendance below 75 percent low cgpa',
    'student cohort retention condonation backlog marks grade alert',
    'హాజరు తక్కువ విద్యార్థులు డ్రాపౌట్ రిస్క్ మార్కులు',
    'छात्र उपस्थिति कम अंक ड्रॉपआउट जोखिम परीक्षा परिणाम',
  ],
  timetable: [
    'resolve room clash generate conflict free class lab timetable schedule',
    'faculty contact hours classroom slot hall allocation schedule',
    'తరగతి గది సమయ పట్టిక షెడ్యూల్ ఖాళీ గది',
    'समय सारणी कक्षा कमरा स्लॉट टकराव लैब शेड्यूल',
  ],
  admissions: [
    'admissions funnel conversion yield sanctioned intake seats enrollment',
    'applicants waitlisted B.Tech intake seats admitted count',
    'ప్రవేశం సీట్లు అడ్మిషన్ దరఖాస్తులు ఎన్‌రోల్‌మెంట్',
    'प्रवेश सीटें नामांकन आवेदन रूपांतरण उपज',
  ],
  finance: [
    'overdue fee defaulters arrear aging invoice reconciliation upi scholarship payroll',
    'tuition dues unpaid student fees pending payment reminder',
    'ఫీజు బకాయి చెల్లింపు స్కాలర్‌షిప్ రుసుము ఇన్‌వాయిస్',
    'बकाया फीस शुल्क भुगतान चालान छात्रवृत्ति',
  ],
  nirf: [
    'nirf ranking benchmark peer institutions tlr score perception research outcomes',
    'top engineering university ranking comparison parameter score',
    'ఎన్ఐఆర్ఎఫ్ ర్యాంకింగ్ పోలిక స్కోర్',
    'एनआईआरएफ रैंकिंग तुलना स्कोर प्रदर्शन',
  ],
}

function extractCharNgrams(text, nMin = 3, nMax = 4) {
  const padded = ` ${String(text).normalize('NFKC').toLowerCase().trim()} `
  const tf = new Map()
  for (let n = nMin; n <= nMax; n++) {
    for (let i = 0; i <= padded.length - n; i++) {
      const gram = padded.slice(i, i + n)
      if (!gram.trim()) continue
      tf.set(gram, (tf.get(gram) || 0) + 1)
    }
  }
  let normSq = 0
  for (const val of tf.values()) normSq += val * val
  return { tf, norm: Math.sqrt(normSq) || 1 }
}

function ngramCosine(a, b) {
  if (!a.tf.size || !b.tf.size) return 0
  let dot = 0
  for (const [k, v] of a.tf.entries()) {
    const bv = b.tf.get(k)
    if (bv) dot += v * bv
  }
  return dot / (a.norm * b.norm)
}

const COMPILED_PROTOTYPES = Object.fromEntries(
  Object.entries(DOMAIN_PROTOTYPES).map(([dom, texts]) => [
    dom,
    texts.map((t) => extractCharNgrams(t)),
  ])
)

export class MultilingualIntentRouter {
  /**
   * Detects Unicode script composition and Romanized Indic / code-mixing signals.
   */
  static detectScriptProfile(text = '') {
    const s = String(text || '').normalize('NFKC')
    const devCount = (s.match(DEVANAGARI_RE) || []).length
    const telCount = (s.match(TELUGU_RE) || []).length
    const latCount = (s.match(LATIN_RE) || []).length
    const tokens = s.toLowerCase().split(/\s+/).filter(Boolean)
    const romanHits = tokens.filter((t) => Object.prototype.hasOwnProperty.call(ROMANIZED_INDIC_SYNONYMS, t))

    let script = 'latin'
    if (telCount > 0 && devCount === 0 && latCount === 0) script = 'telugu'
    else if (devCount > 0 && telCount === 0 && latCount === 0) script = 'devanagari'
    else if ((telCount > 0 || devCount > 0) && latCount > 0) script = 'code-mixed'
    else if (telCount > 0 || devCount > 0) script = telCount >= devCount ? 'telugu' : 'devanagari'

    return {
      script,
      devanagariChars: devCount,
      teluguChars: telCount,
      latinChars: latCount,
      isMultilingual: telCount > 0 || devCount > 0 || romanHits.length > 0,
      isCodeMixed: (telCount > 0 || devCount > 0) && latCount > 0 || (romanHits.length > 0 && tokens.length > romanHits.length),
      isRomanizedIndic: romanHits.length > 0,
      romanizedTerms: romanHits,
    }
  }

  /**
   * Normalizes multilingual + Romanized Indic + mistyped Latin queries while preserving Indic characters.
   */
  static normalizeQuery(text = '') {
    const nfkc = String(text || '').normalize('NFKC').trim()
    const profile = this.detectScriptProfile(nfkc)
    const mappedTokens = nfkc.split(/(\s+)/).map((part) => {
      if (!part.trim()) return part
      const lower = part.toLowerCase().replace(/^[.,!?;:]+|[.,!?;:]+$/g, '')
      if (Object.prototype.hasOwnProperty.call(ROMANIZED_INDIC_SYNONYMS, lower)) {
        return ROMANIZED_INDIC_SYNONYMS[lower]
      }
      if (/^[A-Za-z-]+$/.test(part) && typeof AutoCorrectService?.correctWord === 'function') {
        const res = AutoCorrectService.correctWord(part)
        return typeof res === 'string' ? res : (res?.corrected || part)
      }
      return part
    })
    return {
      raw: nfkc,
      normalized: mappedTokens.join('').replace(/\s+/g, ' ').trim(),
      profile,
    }
  }

  /**
   * Language-aware calibrated institutional intent & domain router.
   */
  static classify(text = '', options = {}) {
    const { normalized, profile } = this.normalizeQuery(text)
    const lower = normalized.toLowerCase()
    const qGrams = extractCharNgrams(normalized)
    const abstainThreshold = Number(options.abstainThreshold ?? 0.36)

    const rawScores = {}
    let totalLexHits = 0
    for (const [dom, kws] of Object.entries(DOMAIN_LEXICON)) {
      let lexHits = 0
      for (const kw of kws) {
        const isAscii = /^[\x00-\x7F]+$/.test(kw)
        const hit = isAscii
          ? new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower)
          : lower.includes(kw.toLowerCase())
        if (hit) lexHits += 1
      }
      totalLexHits += lexHits
      const protoMax = Math.max(...COMPILED_PROTOTYPES[dom].map((p) => ngramCosine(qGrams, p)))
      // Weight lexical hits and character-ngram similarity calibrated per script regime
      rawScores[dom] = (lexHits * 1.45) + (protoMax * (profile.script === 'latin' ? 2.4 : 3.2))
    }

    // Softmax probability calibration (temperature = 0.75)
    const temperature = 0.75
    const entries = Object.entries(rawScores)
    const maxLogit = Math.max(...entries.map(([, v]) => v))
    const exps = entries.map(([dom, v]) => [dom, Math.exp((v - maxLogit) / temperature)])
    const sumExp = exps.reduce((acc, [, e]) => acc + e, 0) || 1
    const probs = Object.fromEntries(exps.map(([dom, e]) => [dom, Number((e / sumExp).toFixed(4))]))

    const sorted = Object.entries(probs).sort((a, b) => b[1] - a[1])
    const [topDomain, topProb] = sorted[0]
    const [, secondProb] = sorted[1] || ['none', 0]
    const margin = Number((topProb - secondProb).toFixed(4))
    const maxProtoOnly = Math.max(
      ...Object.values(COMPILED_PROTOTYPES).flat().map((p) => ngramCosine(qGrams, p))
    )

    const isOutOfDomain = totalLexHits === 0 && maxProtoOnly < 0.14
    const abstained = isOutOfDomain || topProb < abstainThreshold || (totalLexHits === 0 && margin < 0.10)

    return {
      targetDomain: isOutOfDomain ? 'out-of-domain' : topDomain,
      confidence: topProb,
      margin,
      abstained,
      isOutOfDomain,
      normalizedQuery: normalized,
      scriptProfile: profile,
      domainProbabilities: probs,
    }
  }
  /**
   * Produces a conservative retrieval query augmented with canonical domain English anchors
   * ONLY when Indic script, Romanized Indic terms, or auto-corrected typos are detected.
   */
  static normalizeForRetrieval(text = '') {
    const { raw, normalized, profile } = this.normalizeQuery(text)
    if (!profile.isMultilingual && normalized.toLowerCase() === raw.toLowerCase()) {
      return normalized
    }
    const indicDomainHints = [
      [/నెక్|నాక్|नैक/i, 'naac'],
      [/గుర్తింపు|मान्यता|प्रत्यायन/i, 'accreditation'],
      [/ఎస్ఎస్ఆర్|సిలబస్|पाठ्यक्रम/i, 'ssr syllabus ratio'],
      [/హాజరు|उपस्थिति/i, 'attendance percent condonation'],
      [/విద్యార్థి|విద్యార్థులు|छात्र|विद्यार्थी/i, 'student'],
      [/డ్రాపౌట్|ड्रॉपआउट/i, 'dropout risk'],
      [/తరగతి|గది|कक्षा|कमरा/i, 'classroom hall'],
      [/సమయ|పట్టిక|समय|सारणी/i, 'timetable schedule clash'],
      [/ల్యాబ్|लैब/i, 'lab slots'],
      [/ప్రవేశం|ప్రవేశ|प्रवेश/i, 'admissions'],
      [/సీట్లు|सीटें|नामांकन|बीटेक/i, 'intake btech seats enrollment'],
      [/ఫీజు|బకాయి|రుసుము|फीस|शुल्क|बकाया/i, 'fee tuition refund'],
      [/वापसी/i, 'refund'],
      [/ఎన్ఐఆర్ఎఫ్|एनआईआरएफ|टीएलआर/i, 'nirf tlr'],
      [/ర్యాంకింగ్|ర్యాంక్|रैंकिंग/i, 'ranking'],
    ]
    const extras = []
    for (const [rx, en] of indicDomainHints) {
      if (rx.test(normalized)) extras.push(en)
    }
    return extras.length > 0 ? `${normalized} ${extras.join(' ')}` : normalized
  }
}

export default MultilingualIntentRouter
