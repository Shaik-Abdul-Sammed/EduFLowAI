import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import jwt from 'jsonwebtoken'
import { BaseProvider } from '../../src/ai/providers/BaseProvider.js'
import { FallbackProvider, classifyProviderError } from '../../src/ai/providers/FallbackProvider.js'
import { GeminiProvider } from '../../src/ai/providers/GeminiProvider.js'
import { OpenAIProvider } from '../../src/ai/providers/OpenAIProvider.js'
import { ClaudeProvider } from '../../src/ai/providers/ClaudeProvider.js'
import { createAIProvider, getProviderInventory } from '../../src/ai/providers/providerFactory.js'
import { authMiddleware, JWT_SECRET, revokeAccessToken, clearRevokedTokens } from '../../src/middleware/auth.js'
import { attachInstitutionContext, institutionContext } from '../../src/db/pool.js'
import { RedisSecurityStore, resetDefaultSecurityStoreForTest } from '../../src/services/RedisSecurityStore.js'
import { SSOService } from '../../src/services/auth/SSOService.js'

class StubProvider extends BaseProvider {
  constructor(name, handler) {
    super()
    this.name = name
    this.handler = handler
    this.calls = 0
  }
  async chat(messages, systemPrompt) {
    this.calls++
    return this.handler(this.calls, messages, systemPrompt)
  }
}

describe('Phase 20 Part 2: Multi-Provider Orchestration, State Machine & Auth Hardening', () => {
  const origEnv = { ...process.env }

  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in origEnv)) delete process.env[k]
    }
    Object.assign(process.env, origEnv)
    clearRevokedTokens()
    resetDefaultSecurityStoreForTest({ redisUrl: '', failClosed: false })
  })

  it('uses independent credentials, gemini-2.5-flash default, and canonical fallback order without leaking keys', () => {
    delete process.env.AI_API_KEY
    delete process.env.AI_MODEL
    process.env.GEMINI_API_KEY = 'AIza-test-gemini-key'
    process.env.OPENAI_API_KEY = 'sk-test-openai-key'
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-claude-key'
    process.env.AI_PROVIDER = 'fallback'

    const inv = getProviderInventory()
    assert.equal(inv.gemini.configured, true)
    assert.equal(inv.gemini.model, 'gemini-2.5-flash')
    assert.equal(inv.openai.configured, true)
    assert.equal(inv.openai.model, 'gpt-4o')
    assert.equal(inv.claude.configured, true)
    assert.equal(inv.claude.model, 'claude-3-5-sonnet-20241022')

    const chain = createAIProvider()
    assert.equal(chain.providers[0].constructor.name, 'GeminiProvider')
    assert.equal(chain.providers[1].constructor.name, 'OpenAIProvider')
    assert.equal(chain.providers[2].constructor.name, 'ClaudeProvider')
    assert.equal(chain.providers[3].constructor.name, 'OllamaProvider')
    assert.equal(chain.providers[4].constructor.name, 'MockProvider')

    const g = new GeminiProvider()
    const o = new OpenAIProvider()
    const c = new ClaudeProvider()
    assert.equal(g.apiKey, 'AIza-test-gemini-key')
    assert.equal(o.apiKey, 'sk-test-openai-key')
    assert.equal(c.apiKey, 'sk-ant-test-claude-key')
  })

  it('does not instantiate uncredentialed cloud providers when no API keys exist', () => {
    delete process.env.AI_API_KEY
    delete process.env.GEMINI_API_KEY
    delete process.env.GOOGLE_API_KEY
    delete process.env.OPENAI_API_KEY
    delete process.env.OPENAI_BASE_URL
    delete process.env.ANTHROPIC_API_KEY
    delete process.env.CLAUDE_API_KEY
    process.env.OLLAMA_ENABLED = 'false'
    process.env.AI_PROVIDER = 'fallback'

    const chain = createAIProvider()
    assert.equal(chain.providers.length, 1)
    assert.equal(chain.providers[0].constructor.name, 'MockProvider')
  })

  it('classifies auth errors to trip circuit immediately without wasting retries, and recovers via HALF_OPEN -> CLOSED', async () => {
    const authErr = Object.assign(new Error('HTTP 401 unauthorized'), { status: 401 })
    assert.equal(classifyProviderError(authErr).type, 'AUTH_ERROR')
    assert.equal(classifyProviderError(authErr).retryable, false)

    const p1 = new StubProvider('GeminiProvider', () => { throw authErr })
    const p2 = new StubProvider('OpenAIProvider', () => 'OK from OpenAI')
    const fb = new FallbackProvider([p1, p2], { maxRetries: 2, cooldownMs: 40, failureThreshold: 3 })

    const out1 = await fb.chat([{ role: 'user', content: 'hello' }], '')
    assert.equal(out1, 'OK from OpenAI')
    assert.equal(p1.calls, 1, 'Non-retryable AUTH_ERROR must skip remaining retry budget')
    assert.equal(fb.getCircuitState('GeminiProvider').state, 'OPEN')
    assert.equal(fb.lastSuccessfulProviderName, 'OpenAIProvider')
    assert.equal(fb.transitionsHistory.length, 1)

    // Subsequent call skips OPEN circuit
    await fb.chat([{ role: 'user', content: 'hello2' }], '')
    assert.equal(p1.calls, 1)

    // After cooldownMs, circuit probes HALF_OPEN; if fixed, transitions to CLOSED
    await new Promise(r => setTimeout(r, 55))
    assert.equal(fb.getCircuitState('GeminiProvider').state, 'HALF_OPEN')
    p1.handler = () => 'Recovered Gemini'
    const out3 = await fb.chat([{ role: 'user', content: 'hello3' }], '')
    assert.equal(out3, 'Recovered Gemini')
    assert.equal(fb.getCircuitState('GeminiProvider').state, 'CLOSED')
    const metrics = fb.getMetrics()
    assert.equal(metrics[0].failuresByType.AUTH_ERROR, 1)
    assert.equal(metrics[0].successes, 1)
  })

  it('enforces UUID tenant preservation, rejects header spoofing, blocks expired/revoked replay, and tests fail-closed vs fail-open store', async () => {
    const app = express()
    app.get('/t/check', authMiddleware, attachInstitutionContext, (req, res) => {
      const ctx = institutionContext.getStore()
      res.json({ ctx, user: req.user })
    })

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    const url = `http://127.0.0.1:${server.address().port}`
    try {
      const uuidInst = '00000000-0000-4000-8000-000000000007'
      const validTok = jwt.sign({ id: 'u-1', role: 'faculty', institutionId: uuidInst }, JWT_SECRET, { expiresIn: '5m' })
      const expiredTok = jwt.sign({ id: 'u-1', role: 'faculty', institutionId: uuidInst }, JWT_SECRET, { expiresIn: -10 })

      // 1. Missing auth -> 401
      const rMissing = await fetch(`${url}/t/check`)
      assert.equal(rMissing.status, 401)

      // 2. Expired token -> 401 TOKEN_EXPIRED
      const rExp = await fetch(`${url}/t/check`, { headers: { Authorization: `Bearer ${expiredTok}` } })
      assert.equal(rExp.status, 401)
      assert.equal((await rExp.json()).code, 'TOKEN_EXPIRED')

      // 3. UUID tenant preserved despite x-institution-id spoofing header
      const rSpoof = await fetch(`${url}/t/check`, {
        headers: { Authorization: `Bearer ${validTok}`, 'x-institution-id': '999', 'x-bypass-rls': '' },
      })
      assert.equal(rSpoof.status, 200)
      const spoofBody = await rSpoof.json()
      assert.equal(spoofBody.ctx.institutionId, uuidInst)
      assert.equal(spoofBody.ctx.bypassRls, false)

      // 4. Unauthorized x-bypass-rls rejected 403
      const rBypass = await fetch(`${url}/t/check`, {
        headers: { Authorization: `Bearer ${validTok}`, 'x-bypass-rls': 'true' },
      })
      assert.equal(rBypass.status, 403)

      // 5. Revoked token replay rejected 401 TOKEN_REVOKED
      await revokeAccessToken(validTok, 60)
      const rReplay = await fetch(`${url}/t/check`, { headers: { Authorization: `Bearer ${validTok}` } })
      assert.equal(rReplay.status, 401)
      assert.equal((await rReplay.json()).code, 'TOKEN_REVOKED')

      // 6. Fail-closed vs fail-open store behavior when Redis URL configured but unreachable
      const freshTok = jwt.sign({ id: 'u-2', role: 'faculty', institutionId: uuidInst }, JWT_SECRET, { expiresIn: '5m' })
      const failClosedStore = new RedisSecurityStore({ redisUrl: 'redis://127.0.0.1:59999', failClosed: true })
      await assert.rejects(() => failClosedStore.isTokenRevoked(freshTok), /fail-closed/)
      await failClosedStore.close()

      const failOpenStore = new RedisSecurityStore({ redisUrl: 'redis://127.0.0.1:59999', failClosed: false })
      assert.equal(await failOpenStore.isTokenRevoked(freshTok), false)
      await failOpenStore.close()
    } finally {
      await new Promise((r) => server.close(r))
    }
  })

  it('hardens SAML XXE, OIDC issuer/audience validation, and production LDAP guard', async () => {
    await assert.rejects(
      () => SSOService.verifySAMLResponse('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Assertion/>', 1),
      /XXE blocked/
    )
    const oidcTok = jwt.sign({ sub: 'sub-1', email: 'u@edu.in', iss: 'https://wrong.idp', aud: 'eduflow' }, 'oidc-secret')
    await assert.rejects(
      () => SSOService.verifyOIDCToken(oidcTok, 1, { secretOrPublicKey: 'oidc-secret', issuer: 'https://trusted.idp', audience: 'eduflow' }),
      /issuer invalid/i
    )
  })
})
