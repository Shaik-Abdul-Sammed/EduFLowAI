import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AttendanceQueueService } from '../src/services/attendance/AttendanceQueueService.js'
import { BankReconciliationService } from '../src/services/finance/BankReconciliationService.js'
import { createAIProvider } from '../src/ai/providers/providerFactory.js'

describe('Production 3-Phase Implementation Verification', () => {
  describe('Phase 1: Ingestion & Scaling Queue', () => {
    it('should enqueue high-frequency attendance punch', () => {
      const punch = {
        student_id: 'TEST-STU-001',
        terminal_id: 'GATE-NORTH-01',
        status: 'PRESENT',
        course_code: 'CS301'
      }
      const res1 = AttendanceQueueService.enqueuePunch(punch)
      assert.equal(res1.enqueued, true)
      assert.equal(res1.deduplicated, false)

      // Immediate duplicate punch within 60s should be deduplicated
      const res2 = AttendanceQueueService.enqueuePunch(punch)
      assert.equal(res2.enqueued, false)
      assert.equal(res2.deduplicated, true)
    })

    it('should handle batch punch ingestion and report metrics', () => {
      const batch = [
        { student_id: 'BATCH-001', terminal_id: 'GATE-1' },
        { student_id: 'BATCH-002', terminal_id: 'GATE-1' },
        { student_id: 'BATCH-003', terminal_id: 'GATE-2' }
      ]
      const res = AttendanceQueueService.enqueueBatch(batch)
      assert.equal(res.totalReceived, 3)
      assert.ok(res.accepted >= 1)

      const metrics = AttendanceQueueService.getMetrics()
      assert.ok(metrics.totalEnqueued >= 3)
      assert.ok(typeof metrics.activeQueueDepth === 'number')
    })
  })

  describe('Phase 2: Air-Gapped AI Provider', () => {
    it('should initialize vLLM provider configuration', () => {
      const origProvider = process.env.AI_PROVIDER
      const origBaseUrl = process.env.VLLM_BASE_URL
      try {
        process.env.AI_PROVIDER = 'vllm'
        process.env.VLLM_BASE_URL = 'http://localhost:8000/v1'
        const provider = createAIProvider()
        assert.ok(provider, 'vLLM provider should be instantiated')
        const target = provider.providers ? provider.providers[0] : provider
        assert.equal(target.client?.baseURL, 'http://localhost:8000/v1')
      } finally {
        process.env.AI_PROVIDER = origProvider
        process.env.VLLM_BASE_URL = origBaseUrl
      }
    })
  })

  describe('Phase 3: Financial & Security Hardening', () => {
    it('should reconcile bank statement records against invoices', () => {
      const csv = `UTR_Number,Amount,Description\nAXIS991823,45000,COLLEGE FEE EDU-INV-001\nHDFC778219,30000,HOSTEL FEE 2024-CSE-042`
      const invoices = [
        { id: 'inv-1', invoice_number: 'EDU-INV-001', total_amount: 45000, student_roll: '2024-CSE-001' },
        { id: 'inv-2', invoice_number: 'EDU-INV-002', total_amount: 30000, student_roll: '2024-CSE-042' }
      ]
      const report = BankReconciliationService.reconcileStatement(csv, invoices)
      assert.equal(report.success, true)
      assert.equal(report.matchedCount, 2)
      assert.equal(report.totalReconciledAmount, 75000)
    })

    it('should protect reconciled invoices under the 48-hour dispute buffer', () => {
      const invoice = { id: 'inv-1', invoice_number: 'EDU-INV-001', student_roll: '2024-CSE-001' }
      const isProtected = BankReconciliationService.isCoveredUnderDisputeBuffer(invoice)
      assert.equal(isProtected, true, 'Reconciled invoice should be shielded from escalation notices')

      const unknownInvoice = { id: 'inv-999', invoice_number: 'EDU-UNKNOWN', student_roll: 'UNKNOWN' }
      assert.equal(BankReconciliationService.isCoveredUnderDisputeBuffer(unknownInvoice), false)
    })
  })
})
