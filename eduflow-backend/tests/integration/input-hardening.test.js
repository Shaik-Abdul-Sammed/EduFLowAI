import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import jwt from 'jsonwebtoken'
import { createApp } from '../../src/app.js'

describe('Task C: Input Hardening & Adversarial Payload Suite', () => {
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

  it('blocks stored XSS tags and unsafe URIs across students and exams', async () => {
    const adminToken = makeToken({ id: 1, role: 'admin', email: 'admin@eduflow.edu' })

    const xssStudent = await fetch(`${baseUrl}/api/admin/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: '<script>alert(1)</script>',
        roll: 'XSS001',
        phone: '9876543210',
      }),
    })
    assert.equal(xssStudent.status, 400)

    const xssExam = await fetch(`${baseUrl}/api/admin/exams`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        course: '<img src=x onerror=alert(1)>',
        date: '2026-08-01',
        maxMarks: 100,
      }),
    })
    assert.equal(xssExam.status, 400)

    const svgPhoto = await fetch(`${baseUrl}/api/admin/students/STU001/photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ photoUrl: 'data:image/svg+xml,<svg onload="alert(1)"/>' }),
    })
    assert.equal(svgPhoto.status, 400)
  })

  it('prevents path traversal and handles missing resource IDs cleanly with 404 (never 500)', async () => {
    const adminToken = makeToken({ id: 1, role: 'admin', email: 'admin@eduflow.edu' })

    const traversalRes = await fetch(`${baseUrl}/api/admin/students/..%2F..%2Fetc%2Fpasswd`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(traversalRes.status, 404)

    const missingPut = await fetch(`${baseUrl}/api/admin/students/DOES_NOT_EXIST_999`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Ghost' }),
    })
    assert.equal(missingPut.status, 404)

    const missingExam = await fetch(`${baseUrl}/api/admin/exams/DOES_NOT_EXIST_999`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(missingExam.status, 404)

    const unknownApi = await fetch(`${baseUrl}/api/v1/this-endpoint-does-not-exist`)
    assert.equal(unknownApi.status, 404)
  })

  it('rejects malformed JSON bodies cleanly without leaking stack traces', async () => {
    const adminToken = makeToken({ id: 1, role: 'admin', email: 'admin@eduflow.edu' })
    const res = await fetch(`${baseUrl}/api/admin/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: '{"name": "Broken JSON',
    })
    assert.equal(res.status, 400)
    const text = await res.text()
    assert.ok(!text.includes('node_modules') && !text.includes('at JSON.parse'), 'Error response must not leak stack trace')
  })

  it('rejects oversized >2MB payloads cleanly', async () => {
    const facultyToken = makeToken({ id: 20, role: 'faculty', email: 'faculty@eduflow.edu' })
    const hugeBody = JSON.stringify({ name: 'A'.repeat(2 * 1024 * 1024), roll: 'BIG01', phone: '9876543210' })
    const res = await fetch(`${baseUrl}/api/admin/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${facultyToken}` },
      body: hugeBody,
    })
    assert.ok([400, 413].includes(res.status), `Oversized body must fail cleanly with 400/413, got ${res.status}`)
  })
})
