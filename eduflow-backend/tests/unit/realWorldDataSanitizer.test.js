import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { RealWorldDataSanitizer } from '../../src/utils/RealWorldDataSanitizer.js'
import { AttendanceQueueService } from '../../src/services/attendance/AttendanceQueueService.js'
import { DataNormalizer } from '../../src/services/ai/DataNormalizer.js'
import { BankReconciliationService } from '../../src/services/finance/BankReconciliationService.js'
import { AdmissionAIController } from '../../src/controllers/AdmissionAIController.js'

describe('RealWorldDataSanitizer & Pipeline Resilience', () => {
  describe('Numeric Sanitization (Indian Denominations & Formats)', () => {
    it('should parse standard Indian comma separated numbers', () => {
      assert.equal(RealWorldDataSanitizer.parseNumeric('1,250'), 1250)
      assert.equal(RealWorldDataSanitizer.parseNumeric('1,00,000'), 100000)
      assert.equal(RealWorldDataSanitizer.parseNumeric('25,500.50'), 25500.50)
    })

    it('should parse Lakhs and Crores denominations', () => {
      assert.equal(RealWorldDataSanitizer.parseNumeric('2.5 Lakhs'), 250000)
      assert.equal(RealWorldDataSanitizer.parseNumeric('2.5L'), 250000)
      assert.equal(RealWorldDataSanitizer.parseNumeric('1.8 Cr'), 18000000)
      assert.equal(RealWorldDataSanitizer.parseNumeric('5 Crore'), 50000000)
      assert.equal(RealWorldDataSanitizer.parseNumeric('25k'), 25000)
    })

    it('should strip currency symbols, slashes, and accounting negatives', () => {
      assert.equal(RealWorldDataSanitizer.parseNumeric('₹ 25,000.00'), 25000)
      assert.equal(RealWorldDataSanitizer.parseNumeric('Rs. 1,500/-'), 1500)
      assert.equal(RealWorldDataSanitizer.parseNumeric('INR 45000'), 45000)
      assert.equal(RealWorldDataSanitizer.parseNumeric('(5,000)'), -5000)
    })

    it('should handle dirty whitespace and invalid fallbacks gracefully', () => {
      assert.equal(RealWorldDataSanitizer.parseNumeric('  \u00A0 1200 \u00A0 '), 1200)
      assert.equal(RealWorldDataSanitizer.parseNumeric('N/A', 0), 0)
      assert.equal(RealWorldDataSanitizer.parseNumeric(null, 10), 10)
      assert.equal(RealWorldDataSanitizer.parseNumeric('', 50), 50)
    })
  })

  describe('Date & Biometric Timestamp Sanitization', () => {
    it('should parse Indian date formats DD-MM-YYYY and DD/MM/YYYY with time', () => {
      const d1 = RealWorldDataSanitizer.parseDate('30-11-2026 09:15:00')
      assert.equal(d1.getFullYear(), 2026)
      assert.equal(d1.getMonth(), 10) // 0-indexed November
      assert.equal(d1.getDate(), 30)
      assert.equal(d1.getHours(), 9)
      assert.equal(d1.getMinutes(), 15)

      const d2 = RealWorldDataSanitizer.parseDate('15/08/2026')
      assert.equal(d2.getFullYear(), 2026)
      assert.equal(d2.getMonth(), 7) // August
      assert.equal(d2.getDate(), 15)
    })

    it('should correctly scale 10-digit Unix epoch seconds and 13-digit milliseconds', () => {
      const epochSeconds = 1764500000 // In year 2025/2026
      const dSec = RealWorldDataSanitizer.parseDate(String(epochSeconds))
      assert.equal(dSec.getFullYear() >= 2025, true)

      const epochMs = epochSeconds * 1000
      const dMs = RealWorldDataSanitizer.parseDate(String(epochMs))
      assert.equal(dMs.getTime(), epochMs)
    })

    it('should never throw RangeError on invalid strings and return fallback Date', () => {
      const fallback = new Date('2026-01-01T00:00:00.000Z')
      const res = RealWorldDataSanitizer.parseDate('INVALID_BIOMETRIC_DATA', fallback)
      assert.equal(res.toISOString(), fallback.toISOString())
    })
  })

  describe('Academic Performance & Scale Normalization', () => {
    it('should convert fractional attendance ratios to percentage', () => {
      assert.equal(RealWorldDataSanitizer.parsePercentage(0.75), 75.0)
      assert.equal(RealWorldDataSanitizer.parsePercentage('0.825'), 82.5)
      assert.equal(RealWorldDataSanitizer.parsePercentage('85.4%'), 85.4)
      assert.equal(RealWorldDataSanitizer.parsePercentage(120), 100.0) // Clamped
      assert.equal(RealWorldDataSanitizer.parsePercentage(-10), 0.0) // Clamped
    })

    it('should normalize CGPA from 4.0 scale, ratios, and percentages', () => {
      assert.equal(RealWorldDataSanitizer.parseCGPA('8.4/10'), 8.4)
      assert.equal(RealWorldDataSanitizer.parseCGPA('3.8/4.0'), 9.5)
      assert.equal(RealWorldDataSanitizer.parseCGPA('85%'), 8.5)
      assert.equal(RealWorldDataSanitizer.parseCGPA(7.8), 7.8)
    })

    it('should handle academic exam anomaly status codes', () => {
      assert.equal(RealWorldDataSanitizer.parseCGPA('MP'), 0.0)
      assert.equal(RealWorldDataSanitizer.parseCGPA('MALPRACTICE'), 0.0)
      assert.equal(RealWorldDataSanitizer.parseCGPA('AB'), 0.0)
      assert.equal(RealWorldDataSanitizer.parseCGPA('ABSENT'), 0.0)
      assert.equal(RealWorldDataSanitizer.parseCGPA('DT'), 0.0)
      assert.equal(RealWorldDataSanitizer.parseCGPA('DETAINED'), 0.0)
    })
  })

  describe('Robust Real-World CSV Ingestion', () => {
    it('should strip UTF-8 BOM, handle CRLF, and parse quoted commas', () => {
      const rawCsv = '\uFEFFRoll No,Student Name,Department,Attendance\r\n' +
        'CS-001,"Sharma, Rahul",CSE,85.5%\r\n' +
        'EC-002,"Verma, Pooja",ECE,0.92\r\n'

      const rows = RealWorldDataSanitizer.parseCSV(rawCsv)
      assert.equal(rows.length, 2)
      assert.equal(rows[0].roll_number, 'CS-001')
      assert.equal(rows[0].student_name, 'Sharma, Rahul')
      assert.equal(rows[0].department, 'CSE')
      assert.equal(rows[1].student_name, 'Verma, Pooja')
    })

    it('should auto-detect semicolon and tab delimiters', () => {
      const semiCsv = 'HT NO;Candidate Name;Branch;Ref No\n2024-CS-01;Amit Patel;CSE;UTR-1002\n'
      const rows = RealWorldDataSanitizer.parseCSV(semiCsv)
      assert.equal(rows.length, 1)
      assert.equal(rows[0].roll_number, '2024-CS-01')
      assert.equal(rows[0].student_name, 'Amit Patel')
      assert.equal(rows[0].utr, 'UTR-1002')
    })
  })

  describe('Integration Across Operational Services', () => {
    it('AttendanceQueueService should accept Indian biometric timestamps without crashing', () => {
      const res = AttendanceQueueService.enqueuePunch({
        student_id: 'TEST-STU-99',
        terminal_id: 'GATE-01',
        timestamp: '30-11-2026 09:30:00',
        status: 'PRESENT',
      })
      assert.equal(res.enqueued, true)
    })

    it('DataNormalizer should sanitize formatted numbers into strict JSON without NaN', () => {
      const normalized = DataNormalizer.normalizeAcademicMetrics({
        totalStudents: '1,250',
        totalFaculty: '85',
        averageAttendance: '82.5%',
        averageCgpa: '8.4/10',
        overdueAmount: '₹ 1,80,000',
      })
      assert.equal(normalized.students, 1250)
      assert.equal(normalized.average_attendance_percentage, 82.5)
      assert.equal(normalized.average_cgpa, 8.4)
      assert.equal(Number.isNaN(normalized.students), false)
      assert.equal(Number.isNaN(normalized.average_attendance_percentage), false)
    })

    it('BankReconciliationService should parse BOM-prefixed CSV with Indian currency formats', () => {
      const csv = '\uFEFFUTR Number,Amount,Description\r\nAXIS-9901,"₹ 25,000.00",FEES FOR EDU-INV-777\r\n'
      const invoices = [
        { id: 'inv-777', invoice_number: 'EDU-INV-777', total_amount: '25,000', student_roll: '2024-CS-777' }
      ]
      const report = BankReconciliationService.reconcileStatement(csv, invoices)
      assert.equal(report.success, true)
      assert.equal(report.matchedCount, 1)
      assert.equal(report.totalReconciledAmount, 25000)
    })

    it('AdmissionAIController should parse comma-delimited income and GPA correctly', () => {
      const categorized = AdmissionAIController.categorizeApplication({
        gpa: '9.2/10',
        entrance_score: '95',
        income: '₹ 3,50,000',
        category: 'General',
      })
      assert.equal(categorized.category, 'Merit-Scholarship')
    })
  })
})
