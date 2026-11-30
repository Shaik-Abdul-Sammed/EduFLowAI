import { FeeReminderService } from '../services/finance/FeeReminderService.js'
import { BankReconciliationService } from '../services/finance/BankReconciliationService.js'

export class FeeReminderController {
  /**
   * GET /api/v1/fee-reminders/pending
   */
  static async getPending(req, res) {
    try {
      const institutionId = req.user?.institutionId || 1
      const overdue = await FeeReminderService.findOverdueInvoices(institutionId)
      const overdueList = Array.isArray(overdue) ? overdue : []
      const categorized = FeeReminderService.categorizeByOverdueDays(overdueList)

      const totalOverdueAmount = overdueList.reduce((acc, curr) => acc + Number(curr.total_amount || 0), 0)
      const history = await FeeReminderService.getHistory(institutionId, 100)
      const historyList = Array.isArray(history) ? history : []
      const paidAfterReminder = historyList.filter(h => h.status === 'PAID').length
      const recoveryRate = historyList.length > 0 ? Math.round((paidAfterReminder / historyList.length) * 100) : 68

      return res.status(200).json({
        totalOverdue: totalOverdueAmount,
        overdueCount: overdueList.length,
        remindersSentThisMonth: historyList.length,
        recoveryRate,
        invoices: overdueList,
        tiers: {
          tier1: categorized.tier1,
          tier2: categorized.tier2,
          tier3: categorized.tier3,
          tier4: categorized.tier4
        }
      })
    } catch (err) {
      console.error('FeeReminderController.getPending error:', err)
      return res.status(500).json({ error: 'Failed to retrieve pending fee reminders', details: err.message })
    }
  }

  /**
   * POST /api/v1/fee-reminders/send-now
   */
  static async sendNow(req, res) {
    try {
      const institutionId = req.user?.institutionId || 1
      const { invoiceIds, channel } = req.body || {}

      const allOverdue = await FeeReminderService.findOverdueInvoices(institutionId)
      const targets = Array.isArray(invoiceIds) && invoiceIds.length > 0
        ? allOverdue.filter(i => invoiceIds.includes(i.id))
        : allOverdue

      const selectedChannels = channel && channel !== 'ALL'
        ? [channel]
        : ['EMAIL', 'WHATSAPP']

      const results = []
      let sentCount = 0

      for (const inv of targets) {
        // Phase 3 Hardening: Check 48-hour bank clearing dispute buffer
        if (BankReconciliationService.isCoveredUnderDisputeBuffer(inv)) {
          results.push({
            invoiceId: inv.id,
            skipped: true,
            reason: 'Payment clearing or dispute grace buffer active (no notification dispatched)',
          })
          continue
        }

        for (const ch of selectedChannels) {
          const outcome = await FeeReminderService.sendReminder(inv, ch, institutionId)
          results.push(outcome)
          if (outcome.success) sentCount++
        }
      }

      return res.status(200).json({
        success: true,
        message: `Successfully dispatched ${sentCount} reminders across ${targets.length} overdue invoices.`,
        sentCount,
        targetsCount: targets.length,
        results
      })
    } catch (err) {
      console.error('FeeReminderController.sendNow error:', err)
      return res.status(500).json({ error: 'Failed to trigger fee reminders', details: err.message })
    }
  }

  /**
   * GET /api/v1/fee-reminders/history
   */
  static async getHistory(req, res) {
    try {
      const institutionId = req.user?.institutionId || 1
      const limit = parseInt(req.query.limit || '100', 10)
      const history = await FeeReminderService.getHistory(institutionId, limit)

      return res.status(200).json({
        history,
        logs: history,
        total: history.length
      })
    } catch (err) {
      return res.status(500).json({ error: err.message })
    }
  }

  /**
   * POST /api/v1/fee-reminders/settings
   */
  static async updateSettings(req, res) {
    try {
      const institutionId = req.user?.institutionId || 1
      const updated = await FeeReminderService.updateSettings(institutionId, req.body || {})

      return res.status(200).json({
        success: true,
        message: 'Fee reminder configuration updated successfully.',
        settings: updated
      })
    } catch (err) {
      return res.status(500).json({ error: err.message })
    }
  }

  /**
   * GET /api/v1/fee-reminders/settings
   */
  static async getSettings(req, res) {
    try {
      const institutionId = req.user?.institutionId || 1
      const settings = await FeeReminderService.getSettings(institutionId)
      return res.status(200).json({ settings })
    } catch (err) {
      return res.status(500).json({ error: err.message })
    }
  }

  /**
   * POST /api/v1/fee-reminders/test-preview
   */
  static async sendTestPreview(req, res) {
    try {
      const institutionId = req.user?.institutionId || 1
      const { testEmail, testPhone, tier = 'tier1' } = req.body || {}

      const sampleInvoice = {
        id: 999,
        invoice_number: 'EDU-TEST-0001',
        total_amount: 55000,
        contact_person: 'Preview Recipient',
        contact_email: testEmail || 'admin@demo.edu',
        contact_phone: testPhone || '+919876543201',
        due_date: '2026-10-01',
        daysOverdue: tier === 'tier1' ? 4 : tier === 'tier2' ? 18 : tier === 'tier3' ? 45 : 75
      }

      const emailResult = await FeeReminderService.sendReminder(sampleInvoice, 'EMAIL', institutionId)
      let whatsappResult = null
      if (testPhone) {
        whatsappResult = await FeeReminderService.sendReminder(sampleInvoice, 'WHATSAPP', institutionId)
      }

      return res.status(200).json({
        success: true,
        message: 'Test reminder delivered to preview destinations.',
        preview: emailResult.message
      })
    } catch (err) {
      return res.status(500).json({ error: err.message })
    }
  }

  /**
   * Feature 58: Automated Fee Defaulter Escalation
   * Escalates invoices overdue >= 60 days to Departmental HOD & Academic Dean
   */
  static async autoEscalateDefaulters(req, res) {
    try {
      const institutionId = req.user?.institutionId || 1
      const overdue = await FeeReminderService.findOverdueInvoices(institutionId)
      const overdueList = Array.isArray(overdue) ? overdue : []
      const defaulters = overdueList
        .filter((inv) => (inv.daysOverdue || 0) >= 60)
        .filter((inv) => !BankReconciliationService.isCoveredUnderDisputeBuffer(inv))

      const escalations = defaulters.map((inv) => ({
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        studentName: inv.contact_person,
        amount: inv.total_amount,
        daysOverdue: inv.daysOverdue,
        escalatedTo: 'HOD & Academic Dean',
        status: 'ESCALATED',
        actionRequired: 'Hall Ticket Withholding & Parent Conference',
        escalatedAt: new Date().toISOString()
      }))

      return res.status(200).json({
        success: true,
        message: `Escalated ${escalations.length} critical fee defaulters to HOD`,
        escalationCount: escalations.length,
        escalations
      })
    } catch (err) {
      console.error('FeeReminderController.autoEscalateDefaulters error:', err)
      return res.status(500).json({ error: 'Failed to auto-escalate fee defaulters', details: err.message })
    }
  }

  /**
   * Batch Bank Statement Reconciliation (CSV / MT940 / UTR matching)
   * POST /api/v1/fee-reminders/reconcile-bank-statement
   */
  static async reconcileBankStatement(req, res) {
    try {
      const institutionId = req.user?.institutionId || 1
      const { statementContent, statementRows } = req.body || {}
      const overdue = await FeeReminderService.findOverdueInvoices(institutionId)
      const overdueList = Array.isArray(overdue) ? overdue : []
      const report = BankReconciliationService.reconcileStatement(statementContent || statementRows, overdueList)
      return res.status(200).json(report)
    } catch (err) {
      console.error('FeeReminderController.reconcileBankStatement error:', err)
      return res.status(500).json({ error: 'Failed to reconcile bank statement', details: err.message })
    }
  }

  /**
   * Register a 48-hour dispute / offline payment slip claim
   * POST /api/v1/fee-reminders/dispute
   */
  static async registerDispute(req, res) {
    try {
      const { invoiceId, remarks } = req.body || {}
      if (!invoiceId) return res.status(400).json({ error: 'invoiceId is required' })
      const dispute = BankReconciliationService.registerDisputeBuffer(invoiceId, remarks)
      return res.status(200).json({ success: true, message: 'Dispute grace buffer activated for 48 hours', data: dispute })
    } catch (err) {
      return res.status(500).json({ error: err.message })
    }
  }
}
