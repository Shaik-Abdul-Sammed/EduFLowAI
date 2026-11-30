import { test, describe } from 'node:test'
import assert from 'node:assert'
import { AutoCorrectService } from '../../src/services/ai/AutoCorrectService.js'

describe('AutoCorrectService — Word-by-Word Typo Correction', () => {
  test('corrects each mistyped word in a multi-word sentence', () => {
    const input = 'I wnat a rrport on the dtudenst, pleese!'
    const result = AutoCorrectService.correct(input)

    assert.strictEqual(result.hasCorrections, true)
    assert.strictEqual(result.correctedText, 'I want a report on the students, please!')
    assert.strictEqual(result.corrections.length, 4)

    const originals = result.corrections.map(c => c.original)
    const corrected = result.corrections.map(c => c.corrected)

    assert.deepStrictEqual(originals, ['wnat', 'rrport', 'dtudenst', 'pleese'])
    assert.deepStrictEqual(corrected, ['want', 'report', 'students', 'please'])
    assert(result.summaryNotice.includes('"rrport" → "report"'))
    assert(result.summaryNotice.includes('"dtudenst" → "students"'))
  })

  test('corrects timetable and faculty typos while preserving casing', () => {
    const input = 'Plz shw me the Faclty Timetbl and clasroom schedul'
    const result = AutoCorrectService.correct(input)

    assert.strictEqual(result.hasCorrections, true)
    assert.strictEqual(result.correctedText, 'Please show me the Faculty Timetable and classroom schedule')
    assert(result.corrections.some(c => c.original === 'Faclty' && c.corrected === 'Faculty'))
    assert(result.corrections.some(c => c.original === 'Timetbl' && c.corrected === 'Timetable'))
    assert(result.corrections.some(c => c.original === 'clasroom' && c.corrected === 'classroom'))
    assert(result.corrections.some(c => c.original === 'schedul' && c.corrected === 'schedule'))
  })

  test('corrects finance and defaulter typos without corrupting valid words or numbers', () => {
    const input = 'Lits of top 5 defaluters with feee arrears over 60 days'
    const result = AutoCorrectService.correct(input)

    assert.strictEqual(result.hasCorrections, true)
    assert.strictEqual(result.correctedText, 'List of top 5 defaulters with fee arrears over 60 days')
    assert(result.corrections.some(c => c.original === 'Lits' && c.corrected === 'List'))
    assert(result.corrections.some(c => c.original === 'defaluters' && c.corrected === 'defaulters'))
    assert(result.corrections.some(c => c.original === 'feee' && c.corrected === 'fee'))
  })

  test('preserves uppercase acronyms, roll numbers, percentages, and currencies', () => {
    const input = 'Review CSE Sem-4 student CS-042 with 48% attendance and 8.42 CGPA for NAAC SSR'
    const result = AutoCorrectService.correct(input)

    assert.strictEqual(result.hasCorrections, false)
    assert.strictEqual(result.correctedText, input)
    assert.strictEqual(result.corrections.length, 0)
    assert.strictEqual(result.summaryNotice, '')
  })

  test('handles clean sentences with zero false positive corrections', () => {
    const input = 'Generate conflict-free timetable for Computer Science Department with 15 classrooms'
    const result = AutoCorrectService.correct(input)

    assert.strictEqual(result.hasCorrections, false)
    assert.strictEqual(result.correctedText, input)
  })

  test('correctWord correctly evaluates single words and preserves uppercase', () => {
    const res1 = AutoCorrectService.correctWord('RRPORT')
    assert.strictEqual(res1.corrected, 'REPORT')
    assert.strictEqual(res1.wasChanged, true)

    const res2 = AutoCorrectService.correctWord('dtudenst')
    assert.strictEqual(res2.corrected, 'students')
    assert.strictEqual(res2.wasChanged, true)

    const res3 = AutoCorrectService.correctWord('students')
    assert.strictEqual(res3.corrected, 'students')
    assert.strictEqual(res3.wasChanged, false)
  })
})
