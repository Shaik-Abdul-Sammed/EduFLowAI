import { logger } from '../../utils/logger.js'
import { RealWorldDataSanitizer } from '../../utils/RealWorldDataSanitizer.js'

export class BankReconciliationService {
  static DISPUTE_BUFFER_HOURS = 48
  static recentOfflinePayments = new Map() // invoiceId or studentRoll -> payment record

  /**
   * Reconcile an incoming bank statement (CSV text or structured rows) against invoices
   * @param {string|Array} statementContent Raw CSV string or Array of row objects
   * @param {Array} pendingInvoices List of currently pending/overdue invoices
   * @returns {Object} Reconciliation report
   */
  static reconcileStatement(statementContent, pendingInvoices = []) {
    let rows = []
    if (typeof statementContent === 'string') {
      rows = RealWorldDataSanitizer.parseCSV(statementContent)
      // Fallback if parseCSV returned empty but string has rows
      if (rows.length === 0 && statementContent.trim().length > 0) {
        const lines = statementContent.trim().split(/\r?\n/)
        if (lines.length > 1) {
          const header = lines[0].split(',').map(h => h.trim().toLowerCase())
          for (let i = 1; i < lines.length; i++) {
            const parts = lines[i].split(',').map(p => p.trim().replace(/^"|"$/g, ''))
            const rowObj = {}
            header.forEach((h, idx) => { rowObj[h] = parts[idx] })
            rows.push(rowObj)
          }
        }
      }
    } else if (Array.isArray(statementContent)) {
      rows = statementContent
    }

    const matched = []
    const unmatched = []
    let totalReconciledAmount = 0

    for (const row of rows) {
      const utr = row.utr || row.utr_number || row.reference_no || row.ref || `UTR-${Date.now().toString().slice(-6)}`
      const amount = RealWorldDataSanitizer.parseNumeric(row.amount || row.credit || 0)
      const desc = String(row.description || row.narration || row.remarks || '').toUpperCase()
      const rollNumber = String(row.roll || row.student_roll || row.roll_number || '').toUpperCase()

      // Find candidate in pending invoices
      const invoice = pendingInvoices.find(inv => {
        const invNum = String(inv.invoice_number || inv.id || '').toUpperCase()
        const invRoll = String(inv.student_roll || inv.roll || inv.roll_number || '').toUpperCase()
        const invName = String(inv.contact_person || inv.student_name || '').toUpperCase()
        const invAmount = RealWorldDataSanitizer.parseNumeric(inv.total_amount || 0)

        const matchesAmount = Math.abs(invAmount - amount) < 1.0 // Within 1 rupee
        const matchesRef = (invNum && desc.includes(invNum)) ||
                           (invRoll && (desc.includes(invRoll) || rollNumber === invRoll)) ||
                           (invName && desc.includes(invName.split(' ')[0]))

        return matchesAmount || matchesRef
      })

      if (invoice) {
        const recRecord = {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoice_number,
          studentRoll: invoice.student_roll || rollNumber,
          amount,
          utr,
          reconciledAt: new Date().toISOString(),
          status: 'RECONCILED',
        }
        matched.push(recRecord)
        totalReconciledAmount += amount
        this.recentOfflinePayments.set(String(invoice.id), recRecord)
        if (invoice.student_roll) {
          this.recentOfflinePayments.set(String(invoice.student_roll).toUpperCase(), recRecord)
        }
      } else {
        unmatched.push({
          utr,
          amount,
          description: desc,
          reason: 'No matching pending invoice or amount discrepancy',
        })
      }
    }

    logger.info(`Bank statement reconciliation completed: ${matched.length} matched, ${unmatched.length} unmatched. Total: ₹${totalReconciledAmount}`)

    return {
      success: true,
      totalRows: rows.length,
      matchedCount: matched.length,
      unmatchedCount: unmatched.length,
      totalReconciledAmount,
      matched,
      unmatched,
      timestamp: new Date().toISOString(),
    }
  }

  /**
   * Check whether an invoice has an offline clearing payment within the 48-hour dispute buffer
   * Prevents automated WhatsApp/Email legal threats from reaching families whose payment is in clearing.
   * @param {Object} invoice
   * @returns {boolean} True if covered under dispute/clearing buffer
   */
  static isCoveredUnderDisputeBuffer(invoice) {
    const invId = String(invoice?.id)
    const invRoll = String(invoice?.student_roll || invoice?.roll || '').toUpperCase()

    const record = this.recentOfflinePayments.get(invId) || this.recentOfflinePayments.get(invRoll)
    if (!record) return false

    const reconciledTime = new Date(record.reconciledAt).getTime()
    const diffHours = (Date.now() - reconciledTime) / (1000 * 60 * 60)
    return diffHours <= this.DISPUTE_BUFFER_HOURS
  }

  /**
   * Log an explicit parent dispute / offline payment slip claim
   */
  static registerDisputeBuffer(invoiceId, remarks = 'Challan payment slip submitted at campus accounts desk') {
    const record = {
      invoiceId,
      reconciledAt: new Date().toISOString(),
      remarks,
      status: 'UNDER_CLEARING_DISPUTE',
    }
    this.recentOfflinePayments.set(String(invoiceId), record)
    return record
  }
}

export default BankReconciliationService
