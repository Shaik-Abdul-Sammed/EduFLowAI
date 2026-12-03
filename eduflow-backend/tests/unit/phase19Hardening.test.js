import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import { IntentClassifier } from '../../src/services/ai/IntentClassifier.js'
import { MultilingualIntentRouter } from '../../src/services/ai/MultilingualIntentRouter.js'
import { AdvancedRagService } from '../../src/services/ai/AdvancedRagService.js'
import { GroundedResponseVerifier } from '../../src/services/ai/GroundedResponseVerifier.js'
import { SSOService } from '../../src/services/auth/SSOService.js'
import { redactPIIString } from '../../src/utils/logger.js'
import { sanitizeAuditEndpoint } from '../../src/middleware/auditLogger.js'
import { OfficerController } from '../../src/controllers/OfficerController.js'

describe('Phase 19 Security, Multilingual & Grounding Unit Suite', () => {
  test('MultilingualIntentRouter & IntentClassifier handle native Telugu, Hindi, and Romanized queries', () => {
    const te = IntentClassifier.classify('హాజరు తక్కువ విద్యార్థులు డ్రాపౌట్ రిస్క్ చూపించు')
    assert.equal(te.targetDomain, 'student-success')
    assert.equal(te.abstained, false)

    const hi = IntentClassifier.classify('बकाया फीस और लंबित शुल्क चालान की सूची दिखाएं')
    assert.equal(hi.targetDomain, 'finance')
    assert.equal(hi.abstained, false)

    const rom = IntentClassifier.classify('cse vidyarthi hajaru thakkuva aur dropout risk check karo')
    assert.equal(rom.targetDomain, 'student-success')

    const ood = IntentClassifier.classify('రేపు సినిమా టికెట్లు ఎక్కడ దొరుకుతాయి')
    assert.equal(ood.isOutOfDomain, true)
    assert.equal(ood.abstained, true)
  })

  test('GroundedResponseVerifier checks [doc_id@version] citations, blocks fabricated numbers, and enforces abstention', () => {
    AdvancedRagService.clearRegistry()
    AdvancedRagService.upsertDocument({
      id: 'naac-2026',
      institutionId: 1,
      sourceName: 'NAAC_RAF_2026',
      text: 'NAAC Criterion 2 requires Student-Faculty Ratio of 15:1 across approved courses.',
      metadata: { version: 2, verified: true, allowedRoles: ['admin', 'faculty'] },
    })
    AdvancedRagService.upsertDocument({
      id: 'naac-2021',
      institutionId: 1,
      sourceName: 'NAAC_2021',
      text: 'Old ratio 25:1 superseded.',
      metadata: { version: 1, superseded: true, allowedRoles: ['admin'] },
    })

    const evidence = [
      {
        id: 'naac-2026',
        sourceName: 'NAAC_RAF_2026',
        text: 'NAAC Criterion 2 requires Student-Faculty Ratio of 15:1 across approved courses.',
        metadata: { version: 2 },
        reRankScore: 0.62,
      },
    ]

    const good = GroundedResponseVerifier.verifyResponse(
      'NAAC Criterion 2 requires Student-Faculty Ratio of 15:1 [naac-2026@v2].',
      evidence,
      { strictGrounding: true }
    )
    assert.equal(good.abstained, false)
    assert.equal(good.citationCorrectness, 1)
    assert.equal(good.faithfulnessScore, 1)

    const badNum = GroundedResponseVerifier.verifyResponse(
      'NAAC Criterion 2 requires Student-Faculty Ratio of 99:1 [naac-2026@v2].',
      evidence,
      { strictGrounding: true }
    )
    assert.equal(badNum.abstained, true)
    assert.equal(badNum.faithfulnessScore, 0)

    const badCite = GroundedResponseVerifier.verifyResponse(
      'NAAC Criterion 2 requires Student-Faculty Ratio of 15:1 [naac-2021@v1].',
      evidence,
      { strictGrounding: true }
    )
    assert.equal(badCite.abstained, true)
    assert.ok(badCite.hallucinatedCitations.includes('[naac-2021@v1]'))
  })

  test('SSOService blocks XXE DOCTYPE/ENTITY, unsigned SAML in strict mode, and forged OIDC JWTs', async () => {
    const xxeSaml = `<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><saml2:Assertion><saml2:NameID>&xxe;@x.edu</saml2:NameID></saml2:Assertion>`
    await assert.rejects(() => SSOService.verifySAMLResponse(xxeSaml, 1), /XXE blocked/)

    const unsignedSaml = `<saml2:Assertion><saml2:NameID>dean@uni.edu</saml2:NameID></saml2:Assertion>`
    await assert.rejects(() => SSOService.verifySAMLResponse(unsignedSaml, 1, { requireSignature: true }), /Unsigned SAML/)

    const forgedJwt = jwt.sign({ sub: '123', email: 'attacker@evil.edu' }, 'wrong-secret')
    await assert.rejects(() => SSOService.verifyOIDCToken(forgedJwt, 1, { secretOrPublicKey: 'real-idp-secret' }), /invalid signature/)
  })

  test('Privacy redaction helpers mask PII tokens, DOBs, phones, emails, and URL secrets', () => {
    const masked = redactPIIString('User student@ssit.edu +919876543210 dob 2004-05-19 Bearer abc.def.ghi')
    assert.ok(!masked.includes('student@ssit.edu'))
    assert.ok(!masked.includes('9876543210'))
    assert.ok(!masked.includes('2004-05-19'))
    assert.ok(!masked.includes('abc.def.ghi'))

    const ep = sanitizeAuditEndpoint('/api/v1/admin/reset-demo-data?secret=eduflow2026&token=xyz999')
    assert.ok(!ep.includes('eduflow2026'))
    assert.ok(!ep.includes('xyz999'))
    assert.ok(ep.includes('secret=[REDACTED]'))
  })

  test('OfficerController.uploadFile rejects legacy binary .xls cleanly with HTTP 400', async () => {
    let statusCode = 200
    let body = null
    const req = { params: { type: 'admissions' }, file: { path: '/tmp/nonexistent.xls', originalname: 'legacy.xls' } }
    const res = {
      status(c) { statusCode = c; return this },
      json(b) { body = b; return this },
    }
    await OfficerController.uploadFile(req, res)
    assert.equal(statusCode, 400)
    assert.match(body.error, /Legacy binary \.xls/)
  })
})
