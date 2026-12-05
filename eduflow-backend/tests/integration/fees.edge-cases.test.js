import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { createApp } from '../../src/app.js'

describe('Integration Edge Cases: Fees, Payments & Reminder Batch', () => {
  let server
  let baseUrl
  const secret = process.env.JWT_SECRET || 'eduflow-secure-secret-key-123'

  before(async () => {
    const app = createApp()
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, resolve))
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  })

  function makeToken(user) {
    return jwt.sign(user, secret, { expiresIn: '15m' })
  }

  it('handles partial payment deduction, rejects overpayment and unapproved ₹0, and issues scholarship ₹0 receipt', async () => {
    const studentToken = makeToken({ id: 80, role: 'student', rollNumber: '1ST21CS001', email: 'aarav@eduflow.edu' })

    // Zero or negative remittance without scholarship flag must fail with 400
    for (const badAmount of [0, -500, 'abc', 9999999]) {
      const badRes = await fetch(`${baseUrl}/api/v1/payments/remit-fee`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
        body: JSON.stringify({ amount: badAmount, studentRoll: '1ST21CS001' }),
      })
      assert.equal(badRes.status, 400, `Amount ${badAmount} must be rejected with 400`)
    }

    // Partial payment of ₹10,000 against ₹40,000 pending balance -> leaves ₹30,000 pending
    const partialRes = await fetch(`${baseUrl}/api/v1/payments/remit-fee`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ amount: 10000, studentRoll: '1ST21CS001', method: 'UPI' }),
    })
    assert.equal(partialRes.status, 201)
    const partialBody = await partialRes.json()
    assert.equal(partialBody.feeData.pendingAmount, 30000)

    // Overpayment attempt ₹35,000 > remaining ₹30,000 -> blocked with 400
    const overRes = await fetch(`${baseUrl}/api/v1/payments/remit-fee`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ amount: 35000, studentRoll: '1ST21CS001' }),
    })
    assert.equal(overRes.status, 400)

    // 100% scholarship waiver generates a ₹0 receipt and settles pending balance
    const waiverRes = await fetch(`${baseUrl}/api/v1/payments/remit-fee`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ amount: 0, scholarshipWaiver: true, studentRoll: '1ST21CS001' }),
    })
    assert.equal(waiverRes.status, 201)
    const waiverBody = await waiverRes.json()
    assert.equal(waiverBody.transaction.amount, 0)
    assert.equal(waiverBody.feeData.pendingAmount, 0)
  })

  it('blocks wrong-student access (403) and verifies HMAC Razorpay signature checks', async () => {
    const studentToken = makeToken({ id: 80, role: 'student', rollNumber: '1ST21CS001', email: 'aarav@eduflow.edu' })

    const otherLedgerRes = await fetch(`${baseUrl}/api/v1/payments/student-fees?studentRoll=1ST21EC014`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    })
    assert.equal(otherLedgerRes.status, 403)

    const otherRemitRes = await fetch(`${baseUrl}/api/v1/payments/remit-fee`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ amount: 100, studentRoll: '1ST21EC014' }),
    })
    assert.equal(otherRemitRes.status, 403)

    // Create UPI order (status CREATED / PENDING), then test tampered vs valid signature verification
    const orderRes = await fetch(`${baseUrl}/api/v1/payments/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ amount: 5000, studentRoll: '1ST21CS001' }),
    })
    assert.equal(orderRes.status, 201)
    const { order } = await orderRes.json()

    const badVerify = await fetch(`${baseUrl}/api/v1/payments/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        razorpay_order_id: order.id,
        razorpay_payment_id: 'pay_test_1',
        razorpay_signature: 'tampered_sig',
      }),
    })
    assert.equal(badVerify.status, 400)

    const secretKey = process.env.RAZORPAY_KEY_SECRET || 'eduflow_secret_2026'
    const validSig = crypto.createHmac('sha256', secretKey).update(`${order.id}|pay_test_1`).digest('hex')
    const okVerify = await fetch(`${baseUrl}/api/v1/payments/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        razorpay_order_id: order.id,
        razorpay_payment_id: 'pay_test_1',
        razorpay_signature: validSig,
      }),
    })
    assert.equal(okVerify.status, 200)
    assert.equal((await okVerify.json()).transaction.status, 'CAPTURED')
  })

  it('rejects non-finite/huge admin fee amounts and completes 200-invoice fee reminder batch quickly', async () => {
    const adminToken = makeToken({ id: 1, role: 'admin', email: 'admin@eduflow.edu' })

    const badAdminFee = await fetch(`${baseUrl}/api/admin/fees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ studentRoll: '1ST21CS001', amount: 99999999 }),
    })
    assert.equal(badAdminFee.status, 400)

    const startMs = Date.now()
    const batchRes = await fetch(`${baseUrl}/api/v1/fee-reminders/send-now`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        invoiceIds: Array.from({ length: 200 }, (_, i) => i + 1),
        channel: 'WHATSAPP',
      }),
    })
    const elapsedMs = Date.now() - startMs
    assert.equal(batchRes.status, 200)
    assert.ok(elapsedMs < 15000, `Fee reminder batch should finish well under 60s, took ${elapsedMs}ms`)
  })
})
