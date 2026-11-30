import test from 'node:test'
import assert from 'node:assert/strict'
import { AttendanceQueueService } from '../src/services/attendance/AttendanceQueueService.js'
import { RealWorldDataSanitizer } from '../src/utils/RealWorldDataSanitizer.js'
import { AdvancedRagService } from '../src/services/ai/AdvancedRagService.js'

test('Real-World Hardening: AttendanceQueueService deduplicates idempotency keys, sorts out-of-order batches, and quarantines malformed punches', () => {
  AttendanceQueueService.queue = []
  AttendanceQueueService.seenPunches.clear()
  AttendanceQueueService.seenIdempotencyKeys.clear()
  AttendanceQueueService.metrics.totalQuarantined = 0
  AttendanceQueueService.metrics.totalDeduplicated = 0

  const batch = [
    { student_id: 'R210002', timestamp: '2026-11-30T09:05:00Z', idempotency_key: 'evt-2', status: 'PRESENT' },
    { student_id: 'R210001', timestamp: '2026-11-30T09:01:00Z', idempotency_key: 'evt-1', status: 'PRESENT' },
    { student_id: 'R210001', timestamp: '2026-11-30T09:01:30Z', idempotency_key: 'evt-1', status: 'PRESENT' }, // duplicate idempotency key
    { timestamp: '2026-11-30T09:02:00Z', status: 'PRESENT' }, // missing student_id -> quarantined
  ]

  const res = AttendanceQueueService.enqueueBatch(batch)
  assert.equal(res.totalReceived, 4)
  assert.equal(res.accepted, 2)
  assert.equal(res.duplicates, 1)
  assert.equal(res.quarantined, 1)
  assert.equal(res.quarantinedItems[0].reason, 'Missing student identifier')

  // Verify chronological sorting (R210001 at 09:01 precedes R210002 at 09:05)
  assert.equal(AttendanceQueueService.queue[0].student_external_id, 'R210001')
  assert.equal(AttendanceQueueService.queue[1].student_external_id, 'R210002')
  AttendanceQueueService.queue = []
})

test('Real-World Hardening: RealWorldDataSanitizer.parseCSVWithQuarantine separates valid rows from malformed rows', () => {
  const bomCsv = '\uFEFFRoll No,Name,Department\r\nR210001,Asha,CSE\r\n,MissingRoll,ECE\r\n,,\r\nR210003,Ravi,MECH'
  const result = RealWorldDataSanitizer.parseCSVWithQuarantine(bomCsv, ['roll_number', 'student_name'])

  assert.equal(result.totalRows, 4)
  assert.equal(result.validRows.length, 2)
  assert.equal(result.quarantinedRows.length, 2)
  assert.equal(result.validRows[0].roll_number, 'R210001')
  assert.equal(result.validRows[1].roll_number, 'R210003')
  assert.match(result.quarantinedRows[0].reason, /Missing required field/)
  assert.equal(result.quarantinedRows[1].reason, 'Empty or corrupted row')
})

test('Real-World Hardening: AdvancedRagService caches repeated statutory queries within TTL', async () => {
  AdvancedRagService.clearCache()
  const first = await AdvancedRagService.searchKnowledgeBase('NAAC Criterion 2', 1, { topK: 3 })
  assert.ok(Array.isArray(first) && first.length > 0)
  assert.equal(AdvancedRagService.queryCache.size, 1)

  const second = await AdvancedRagService.searchKnowledgeBase('  naac criterion 2 ', 1, { topK: 3 })
  assert.deepEqual(second, first)
  AdvancedRagService.clearCache()
})
