import { pool } from '../../db/pool.js'
import { logger } from '../../utils/logger.js'
import { RealWorldDataSanitizer } from '../../utils/RealWorldDataSanitizer.js'

export class AttendanceQueueService {
  static queue = []
  static seenPunches = new Map() // key -> timestamp for 60s sliding window deduplication
  static seenIdempotencyKeys = new Map() // explicit event_id / idempotency_key -> timestamp
  static isProcessing = false
  static flushInterval = null
  static metrics = {
    totalEnqueued: 0,
    totalProcessed: 0,
    totalDeduplicated: 0,
    totalQuarantined: 0,
    lastFlushDurationMs: 0,
    activeQueueDepth: 0,
  }

  static BATCH_SIZE = 100
  static FLUSH_INTERVAL_MS = 500
  static DEDUPE_WINDOW_MS = 60000 // 60 seconds

  /**
   * Start background batch drain interval
   */
  static init() {
    if (!this.flushInterval) {
      this.flushInterval = setInterval(() => {
        this.flushQueue().catch((err) => {
          logger.warn(`AttendanceQueueService flush warning: ${err.message}`)
        })
      }, this.FLUSH_INTERVAL_MS)
      this.flushInterval.unref?.()
    }
  }

  /**
   * Enqueue a single attendance punch with idempotency / deduplication
   * @param {Object} punch { student_id, badge_id, terminal_id, timestamp, status, course_code, institution_id }
   * @returns {Object} { enqueued: boolean, deduplicated: boolean, queueId: string }
   */
  static enqueuePunch(punch) {
    this.init()

    if (!punch || typeof punch !== 'object') {
      this.metrics.totalQuarantined++
      return { enqueued: false, deduplicated: false, quarantined: true, reason: 'Invalid punch payload' }
    }

    const rawId = punch.student_id || punch.badge_id || punch.student_external_id
    const studentIdentifier = rawId !== undefined && rawId !== null ? String(rawId).trim() : ''
    if (!studentIdentifier || studentIdentifier.toUpperCase() === 'UNKNOWN') {
      this.metrics.totalQuarantined++
      return { enqueued: false, deduplicated: false, quarantined: true, reason: 'Missing student identifier' }
    }

    const idempotencyKey = punch.idempotency_key || punch.event_id
    if (idempotencyKey && this.seenIdempotencyKeys.has(String(idempotencyKey))) {
      this.metrics.totalDeduplicated++
      return {
        enqueued: false,
        deduplicated: true,
        message: 'Duplicate idempotency_key ignored',
        studentIdentifier,
        idempotencyKey: String(idempotencyKey),
      }
    }

    const terminalId = punch.terminal_id || 'DEFAULT_GATE'
    const punchDate = RealWorldDataSanitizer.parseDate(punch.timestamp, new Date())
    const punchTime = punchDate.getTime()
    const minuteWindow = Math.floor(punchTime / this.DEDUPE_WINDOW_MS)
    const dedupeKey = `${studentIdentifier}_${terminalId}_${minuteWindow}`

    const now = Date.now()
    // Check punch-minute window deduplication (catches both live double-taps and delayed device replays)
    if (this.seenPunches.has(dedupeKey)) {
      this.metrics.totalDeduplicated++
      return {
        enqueued: false,
        deduplicated: true,
        message: 'Duplicate punch within 60s window ignored',
        studentIdentifier,
        terminalId,
      }
    }

    this.seenPunches.set(dedupeKey, now)
    if (idempotencyKey) {
      this.seenIdempotencyKeys.set(String(idempotencyKey), now)
      if (this.seenIdempotencyKeys.size > 20000) {
        const oldestKey = this.seenIdempotencyKeys.keys().next().value
        this.seenIdempotencyKeys.delete(oldestKey)
      }
    }

    // Housekeeping: purge entries older than 2 minutes from seenPunches
    if (this.seenPunches.size > 20000) {
      for (const [key, ts] of this.seenPunches.entries()) {
        if (now - ts > 120000) this.seenPunches.delete(key)
      }
    }

    const payload = {
      institution_id: punch.institution_id || 1,
      student_external_id: studentIdentifier,
      terminal_id: terminalId,
      date: punch.date || punchDate.toISOString().slice(0, 10),
      timestamp: punchDate.toISOString(),
      status: (punch.status || 'PRESENT').toUpperCase(),
      course_code: punch.course_code || 'GEN-101',
      enqueued_at: now,
    }

    this.queue.push(payload)
    this.metrics.totalEnqueued++
    this.metrics.activeQueueDepth = this.queue.length

    // If batch size reached, trigger immediate flush
    if (this.queue.length >= this.BATCH_SIZE) {
      setImmediate(() => this.flushQueue())
    }

    return {
      enqueued: true,
      deduplicated: false,
      studentIdentifier,
      queueDepth: this.queue.length,
    }
  }

  /**
   * Enqueue a batch of punches (e.g. from biometric gateway sync).
   * Sorts out-of-order timestamps chronologically and quarantines malformed items.
   */
  static enqueueBatch(punches = []) {
    if (!Array.isArray(punches)) {
      return { totalReceived: 0, accepted: 0, duplicates: 0, quarantined: 0, quarantinedItems: [], queueDepth: this.queue.length }
    }

    // Sort chronologically to handle out-of-order offline biometric batches
    const sorted = [...punches].sort((a, b) => {
      const ta = RealWorldDataSanitizer.parseDate(a?.timestamp, new Date(0)).getTime()
      const tb = RealWorldDataSanitizer.parseDate(b?.timestamp, new Date(0)).getTime()
      return ta - tb
    })

    let accepted = 0
    let duplicates = 0
    let quarantined = 0
    const quarantinedItems = []

    for (const p of sorted) {
      const res = this.enqueuePunch(p)
      if (res.enqueued) accepted++
      else if (res.deduplicated) duplicates++
      else if (res.quarantined) {
        quarantined++
        quarantinedItems.push({ punch: p, reason: res.reason })
      }
    }

    return {
      totalReceived: punches.length,
      accepted,
      duplicates,
      quarantined,
      quarantinedItems,
      queueDepth: this.queue.length,
    }
  }

  /**
   * Flush queued records to database in bulk multi-row insert
   */
  static async flushQueue() {
    if (this.isProcessing || this.queue.length === 0) return
    this.isProcessing = true
    const startTime = Date.now()

    const batch = this.queue.splice(0, this.BATCH_SIZE)
    this.metrics.activeQueueDepth = this.queue.length

    try {
      if (batch.length > 0) {
        // Construct bulk insert statement
        const valueStrings = []
        const valueParams = []
        let pIndex = 1

        for (const item of batch) {
          valueStrings.push(`($${pIndex}, $${pIndex + 1}, $${pIndex + 2}, $${pIndex + 3}, $${pIndex + 4})`)
          valueParams.push(
            item.institution_id,
            item.student_external_id,
            item.date,
            item.status,
            item.course_code
          )
          pIndex += 5
        }

        const queryText = `
          INSERT INTO attendance_records (institution_id, student_external_id, date, status, course_code)
          VALUES ${valueStrings.join(', ')}
        `

        await pool.query(queryText, valueParams)
        this.metrics.totalProcessed += batch.length
      }
    } catch (err) {
      logger.warn(`AttendanceQueueService batch insert deferred/re-queued: ${err.message}`)
      const MAX_QUEUE_SIZE = 10000
      if (this.queue.length + batch.length <= MAX_QUEUE_SIZE) {
        this.queue.unshift(...batch)
        this.metrics.activeQueueDepth = this.queue.length
      } else {
        this.metrics.totalQuarantined = (this.metrics.totalQuarantined || 0) + batch.length
      }
      this.metrics.failedFlushes = (this.metrics.failedFlushes || 0) + 1
    } finally {
      this.metrics.lastFlushDurationMs = Date.now() - startTime
      this.isProcessing = false

      // If more remains in queue, flush next slice
      if (this.queue.length > 0) {
        setImmediate(() => this.flushQueue())
      }
    }
  }

  /**
   * Get real-time queue health & throughput metrics
   */
  static getMetrics() {
    return {
      ...this.metrics,
      activeQueueDepth: this.queue.length,
      timestamp: new Date().toISOString(),
    }
  }
}

export default AttendanceQueueService
