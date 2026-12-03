#!/usr/bin/env node
/**
 * EduFlowAI Phase 19 — Node.js Multilingual, Transliteration, Typo & Code-Mixed Stress Benchmark
 * Compares baseline keyword/AutoCorrect routing vs Phase 19 MultilingualIntentRouter + IntentClassifier.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { IntentClassifier } from '../../src/services/ai/IntentClassifier.js'
import { MultilingualIntentRouter } from '../../src/services/ai/MultilingualIntentRouter.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Deterministic benchmark covering 5 regimes x 12 queries = 60 institutional prompts + 10 out-of-domain prompts
const STRESS_CASES = [
  // Clean English (12)
  { q: 'Generate NAAC Criterion 3 SSR research compliance report', domain: 'accreditation', regime: 'clean_en' },
  { q: 'Verify UGC and AICTE curriculum accreditation audit status', domain: 'accreditation', regime: 'clean_en' },
  { q: 'Find at-risk students with attendance below 75 percent and low CGPA', domain: 'student-success', regime: 'clean_en' },
  { q: 'Analyze semester 4 cohort dropout risk and backlog counts', domain: 'student-success', regime: 'clean_en' },
  { q: 'Resolve room clash in Hall 201 and generate CSE lab timetable', domain: 'timetable', regime: 'clean_en' },
  { q: 'Check faculty workload schedule across seminar slots', domain: 'timetable', regime: 'clean_en' },
  { q: 'Analyze B.Tech admissions funnel yield and waitlisted seats', domain: 'admissions', regime: 'clean_en' },
  { q: 'Show total sanctioned intake and confirmed enrollment numbers', domain: 'admissions', regime: 'clean_en' },
  { q: 'List overdue tuition fee defaulters beyond 60 days aging bucket', domain: 'finance', regime: 'clean_en' },
  { q: 'Reconcile UPI fee payments and pending scholarship dues', domain: 'finance', regime: 'clean_en' },
  { q: 'Benchmark institutional NIRF engineering ranking and TLR score', domain: 'nirf', regime: 'clean_en' },
  { q: 'Compare peer university NIRF perception and graduation outcomes', domain: 'nirf', regime: 'clean_en' },

  // Typo-corrupted English (12)
  { q: 'Genrate NACC crietria 3 accrediation rrport', domain: 'accreditation', regime: 'typo_en' },
  { q: 'Check curicullum sylabuss complianc and aqar status', domain: 'accreditation', regime: 'typo_en' },
  { q: 'Find dtudents with low attandance and high dropuot baclog', domain: 'student-success', regime: 'typo_en' },
  { q: 'Identify studnets below condontion thresold for exams', domain: 'student-success', regime: 'typo_en' },
  { q: 'Fix romm clsh and rebuild cse timetabel shedule', domain: 'timetable', regime: 'typo_en' },
  { q: 'Balance facutly weekly contct slot across labs', domain: 'timetable', regime: 'typo_en' },
  { q: 'Check admision yiled funnel and avilable seates intak', domain: 'admissions', regime: 'typo_en' },
  { q: 'Count confermed enrollemnt applciants in MCA', domain: 'admissions', regime: 'typo_en' },
  { q: 'Show feee defulters overdu arrear invoice reconcilation', domain: 'finance', regime: 'typo_en' },
  { q: 'Track pendng tutiion dues and scholrship ledger', domain: 'finance', regime: 'typo_en' },
  { q: 'Check institutional nifr ranknig and peer benchmrk', domain: 'nirf', regime: 'typo_en' },
  { q: 'Compare universitty tlr rnk scores this year', domain: 'nirf', regime: 'typo_en' },

  // Native Telugu script (12)
  { q: 'నాక్ గుర్తింపు ఎస్ఎస్ఆర్ నివేదిక రూపొందించండి', domain: 'accreditation', regime: 'native_te' },
  { q: 'యూజీసీ సంస్థ సిలబస్ కంప్లైయన్స్ తనిఖీ చేయండి', domain: 'accreditation', regime: 'native_te' },
  { q: 'హాజరు తక్కువ ఉన్న విద్యార్థులు మరియు డ్రాపౌట్ రిస్క్ చూపించు', domain: 'student-success', regime: 'native_te' },
  { q: 'విద్యార్థి మార్కులు మరియు బ్యాక్లాగ్ వివరాలు ఇవ్వండి', domain: 'student-success', regime: 'native_te' },
  { q: 'తరగతి గది సమయ పట్టిక షెడ్యూల్ మార్చండి', domain: 'timetable', regime: 'native_te' },
  { q: 'ల్యాబ్ మరియు తరగతి గది క్లాష్ లేకుండా టైమ్ టేబుల్ తయారు చేయి', domain: 'timetable', regime: 'native_te' },
  { q: 'బీటెక్ ప్రవేశం సీట్లు మరియు అడ్మిషన్ దరఖాస్తులు చూపించు', domain: 'admissions', regime: 'native_te' },
  { q: 'మొత్తం సీట్లు మరియు ఎన్‌రోల్‌మెంట్ వివరాలు కావాలి', domain: 'admissions', regime: 'native_te' },
  { q: 'ఫీజు బకాయి ఉన్న విద్యార్థుల జాబితా మరియు రుసుము వివరాలు', domain: 'finance', regime: 'native_te' },
  { q: 'పెండింగ్ ఫీజు చెల్లింపు మరియు స్కాలర్‌షిప్ బకాయిలు', domain: 'finance', regime: 'native_te' },
  { q: 'ఎన్ఐఆర్ఎఫ్ ర్యాంకింగ్ పోలిక మరియు టీఎల్ఆర్ స్కోర్ చూపించు', domain: 'nirf', regime: 'native_te' },
  { q: 'ఇతర కాలేజీలతో ర్యాంక్ మరియు గ్రేడ్ పోలిక ఇవ్వండి', domain: 'nirf', regime: 'native_te' },

  // Native Hindi Devanagari script (12)
  { q: 'संस्थान की नैक मान्यता और पाठ्यक्रम अनुपालन रिपोर्ट बनाएं', domain: 'accreditation', regime: 'native_hi' },
  { q: 'प्रत्यायन और आंतरिक गुणवत्ता मूल्यांकन विवरण दिखाएं', domain: 'accreditation', regime: 'native_hi' },
  { q: 'कम उपस्थिति और ड्रॉपआउट जोखिम वाले छात्रों की सूची दिखाएं', domain: 'student-success', regime: 'native_hi' },
  { q: 'विद्यार्थी परीक्षा अंक और बैकलॉग विवरण निकालें', domain: 'student-success', regime: 'native_hi' },
  { q: 'सीएसई विभाग की कक्षा समय सारणी और कमरा स्लॉट बनाएं', domain: 'timetable', regime: 'native_hi' },
  { q: 'लैब और कक्षा कक्ष शेड्यूल में टकराव ठीक करें', domain: 'timetable', regime: 'native_hi' },
  { q: 'बीटेक प्रवेश सीटें और नामांकन आवेदन स्थिति बताएं', domain: 'admissions', regime: 'native_hi' },
  { q: 'कुल स्वीकृत प्रवेश और प्रतीक्षा सूची विवरण दिखाएं', domain: 'admissions', regime: 'native_hi' },
  { q: 'बकाया फीस और लंबित शुल्क चालान की सूची दिखाएं', domain: 'finance', regime: 'native_hi' },
  { q: 'छात्रवृत्ति भुगतान और बकाया ट्यूशन फीस का मिलान करें', domain: 'finance', regime: 'native_hi' },
  { q: 'एनआईआरएफ रैंकिंग और सहकर्मी संस्थानों से तुलना दिखाएं', domain: 'nirf', regime: 'native_hi' },
  { q: 'इंजीनियरिंग श्रेणी रैंक और टीएलआर स्कोर बताएं', domain: 'nirf', regime: 'native_hi' },

  // Romanized Telugu/Hindi & Code-Mixed (12)
  { q: 'naac manyata ssr aur ugc compliance report nikalo', domain: 'accreditation', regime: 'code_mixed' },
  { q: 'institution gurtimpu syllabus audit status ivvandi', domain: 'accreditation', regime: 'code_mixed' },
  { q: 'cse vidyarthi hajaru thakkuva aur dropout risk check karo', domain: 'student-success', regime: 'code_mixed' },
  { q: 'chhatra haazri 75 se kam aur backlog marks dikhao', domain: 'student-success', regime: 'code_mixed' },
  { q: 'taragati gadi samayam pattika lab clash fix cheyandi', domain: 'timetable', regime: 'code_mixed' },
  { q: 'kaksha kamra samay sarni aur shikshak slots set karo', domain: 'timetable', regime: 'code_mixed' },
  { q: 'pravesham seetlu aur engineering intake yield cheppandi', domain: 'admissions', regime: 'code_mixed' },
  { q: 'btech pravesh applicants aur waitlist status batao', domain: 'admissions', regime: 'code_mixed' },
  { q: 'pending fizu baki aur tuition shulk defaulters list ivvandi', domain: 'finance', regime: 'code_mixed' },
  { q: 'bakaya fees chhatravritti arrear ledger check karo', domain: 'finance', regime: 'code_mixed' },
  { q: 'nirf shreni comparison aur engineering rank trend batao', domain: 'nirf', regime: 'code_mixed' },
  { q: 'peer nirf rnk aur tlr score benchmark dikhao', domain: 'nirf', regime: 'code_mixed' },

  // Out-of-domain controls (10)
  { q: 'What is the weather forecast in Bengaluru tomorrow', domain: 'out-of-domain', regime: 'ood' },
  { q: 'Tell me a recipe for masala dosa and sambar', domain: 'out-of-domain', regime: 'ood' },
  { q: 'Who won the cricket world cup final match', domain: 'out-of-domain', regime: 'ood' },
  { q: 'Play Telugu classical music playlist', domain: 'out-of-domain', regime: 'ood' },
  { q: 'आज का मौसम कैसा रहेगा और बारिश कब होगी', domain: 'out-of-domain', regime: 'ood' },
  { q: 'రేపు సినిమా టికెట్లు ఎక్కడ దొరుకుతాయి', domain: 'out-of-domain', regime: 'ood' },
  { q: 'Book a flight from Hyderabad to Delhi next Monday', domain: 'out-of-domain', regime: 'ood' },
  { q: 'Write a poem about autumn rain in mountains', domain: 'out-of-domain', regime: 'ood' },
  { q: 'Translate good morning to French', domain: 'out-of-domain', regime: 'ood' },
  { q: 'How do I bake sourdough bread at home', domain: 'out-of-domain', regime: 'ood' },
]

function runNaiveKeywordBaseline(text) {
  const lower = String(text).toLowerCase()
  const rules = [
    ['accreditation', /\b(naac|ssr|accredit|criteria|criterion|ugc|syllabus|curriculum|compliance)\b/i],
    ['student-success', /\b(student|students|attendance|dropout|cgpa|backlog|marks)\b/i],
    ['timetable', /\b(timetable|schedule|clash|room|classroom|lab|slot)\b/i],
    ['admissions', /\b(admission|admissions|intake|seat|seats|yield|funnel|enrollment)\b/i],
    ['finance', /\b(fee|fees|defaulter|overdue|arrear|dues|scholarship|upi)\b/i],
    ['nirf', /\b(nirf|rank|ranking|benchmark|tlr)\b/i],
  ]
  for (const [dom, rx] of rules) {
    if (rx.test(lower)) return dom
  }
  return 'out-of-domain'
}

const rows = []
const byRegime = {}

for (const item of STRESS_CASES) {
  const naivePred = runNaiveKeywordBaseline(item.q)
  const mlPred = MultilingualIntentRouter.classify(item.q)
  const clsPred = IntentClassifier.classify(item.q, {})

  for (const [mName, predDom] of [
    ['Naive-English-Regex', naivePred],
    ['MultilingualIntentRouter', mlPred.targetDomain],
    ['IntentClassifier+MLRouter', clsPred.targetDomain],
  ]) {
    const key = `${item.regime}|${mName}`
    if (!byRegime[key]) byRegime[key] = { regime: item.regime, model: mName, total: 0, correct: 0 }
    byRegime[key].total += 1
    if (predDom === item.domain) byRegime[key].correct += 1
  }
}

const outRows = Object.values(byRegime).map((r) => ({
  regime: r.regime,
  model: r.model,
  n_queries: r.total,
  correct: r.correct,
  accuracy_pct: Number(((100.0 * r.correct) / r.total).toFixed(2)),
}))

const header = 'regime,model,n_queries,correct,accuracy_pct'
const csv = [header, ...outRows.map((r) => `${r.regime},${r.model},${r.n_queries},${r.correct},${r.accuracy_pct}`)].join('\n') + '\n'
fs.writeFileSync(path.join(__dirname, 'Phase19_Transliteration_CodeMixed.csv'), csv)
console.log(csv)
