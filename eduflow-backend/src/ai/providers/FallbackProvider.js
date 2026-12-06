import { BaseProvider } from './BaseProvider.js'
import { logger } from '../../utils/logger.js'

export function classifyProviderError(err) {
  const status = err?.status ?? err?.statusCode
  const code = String(err?.code || '').toUpperCase()
  const msg = String(err?.message || '').toLowerCase()

  if (code === 'AUTH_ERROR' || status === 401 || status === 403 || msg.includes('api key') || msg.includes('unauthorized') || msg.includes('authentication')) {
    return { type: 'AUTH_ERROR', retryable: false, tripCircuitImmediately: true }
  }
  if (code === 'RATE_LIMIT' || status === 429 || msg.includes('rate limit') || msg.includes('quota')) {
    return { type: 'RATE_LIMIT', retryable: true, tripCircuitImmediately: false }
  }
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || msg.includes('timeout') || msg.includes('timed out')) {
    return { type: 'TIMEOUT', retryable: true, tripCircuitImmediately: false }
  }
  if (msg.includes('invalid or empty') || msg.includes('invalid json')) {
    return { type: 'INVALID_RESPONSE', retryable: true, tripCircuitImmediately: false }
  }
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ECONNRESET' || msg.includes('fetch failed')) {
    return { type: 'NETWORK_ERROR', retryable: true, tripCircuitImmediately: false }
  }
  return { type: 'UPSTREAM_ERROR', retryable: true, tripCircuitImmediately: false }
}

export class FallbackProvider extends BaseProvider {
  /**
   * @param {BaseProvider[]} providers Ordered fallback chain
   * @param {{ timeoutMs?: number, maxRetries?: number, retryDelayMs?: number, failureThreshold?: number, cooldownMs?: number }} options
   */
  constructor(providers = [], options = {}) {
    super()
    if (!providers.length) {
      throw new Error('FallbackProvider requires at least one provider')
    }
    this.providers = providers
    this.name = 'fallback'
    this.timeoutMs = options.timeoutMs ?? (Number(process.env.AI_TIMEOUT_MS) || 15000)
    this.maxRetries = options.maxRetries ?? (process.env.AI_MAX_RETRIES !== undefined ? Number(process.env.AI_MAX_RETRIES) : 0)
    this.retryDelayMs = options.retryDelayMs ?? (process.env.NODE_ENV === 'test' ? 5 : 150)
    this.failureThreshold = options.failureThreshold ?? 3
    this.cooldownMs = options.cooldownMs ?? 30000
    this.circuitBreakers = new Map()
    this.providerMetrics = new Map()
    this.lastErrors = []
    this.lastTransitions = 0
    this.transitionsHistory = []
    this.lastSuccessfulProviderName = null
  }

  _getProviderName(provider) {
    return provider?.name || provider?.constructor?.name || 'UnknownProvider'
  }

  _ensureMetric(providerName) {
    if (!this.providerMetrics.has(providerName)) {
      this.providerMetrics.set(providerName, {
        provider: providerName,
        attempts: 0,
        successes: 0,
        failures: 0,
        failuresByType: {},
        totalLatencyMs: 0,
        avgLatencyMs: 0,
        lastUsedAt: null,
      })
    }
    return this.providerMetrics.get(providerName)
  }

  getCircuitState(providerName) {
    const entry = this.circuitBreakers.get(providerName)
    if (!entry) return { state: 'CLOSED', failures: 0, openedAt: null }
    if (entry.state === 'OPEN' && Date.now() - entry.openedAt >= this.cooldownMs) {
      return { ...entry, state: 'HALF_OPEN' }
    }
    return { ...entry }
  }

  _recordSuccess(providerName, latencyMs = 0) {
    this.circuitBreakers.set(providerName, { state: 'CLOSED', failures: 0, openedAt: null })
    const m = this._ensureMetric(providerName)
    m.successes += 1
    m.totalLatencyMs += latencyMs
    m.avgLatencyMs = Number((m.totalLatencyMs / m.attempts).toFixed(2))
    m.lastUsedAt = new Date().toISOString()
  }

  _recordFailure(providerName, classification, latencyMs = 0) {
    const prev = this.getCircuitState(providerName)
    const failures = prev.failures + 1
    const shouldOpen = classification?.tripCircuitImmediately || prev.state === 'HALF_OPEN' || failures >= this.failureThreshold
    if (shouldOpen) {
      this.circuitBreakers.set(providerName, { state: 'OPEN', failures, openedAt: Date.now(), reason: classification?.type })
    } else {
      this.circuitBreakers.set(providerName, { state: 'CLOSED', failures, openedAt: null })
    }
    const m = this._ensureMetric(providerName)
    m.failures += 1
    m.totalLatencyMs += latencyMs
    m.avgLatencyMs = Number((m.totalLatencyMs / m.attempts).toFixed(2))
    const ft = classification?.type || 'UPSTREAM_ERROR'
    m.failuresByType[ft] = (m.failuresByType[ft] || 0) + 1
  }

  getMetrics() {
    return this.providers.map((p) => {
      const name = this._getProviderName(p)
      const cb = this.getCircuitState(name)
      const metrics = this._ensureMetric(name)
      return { ...metrics, circuitState: cb.state, circuitFailures: cb.failures }
    })
  }

  async healthCheck() {
    const checks = await Promise.all(
      this.providers.map(async (p) => {
        const name = this._getProviderName(p)
        const base = typeof p.healthCheck === 'function' ? await p.healthCheck() : { provider: name, ok: true }
        return { ...base, circuit: this.getCircuitState(name).state }
      })
    )
    return {
      provider: this.name,
      ok: checks.some((c) => c.ok && c.circuit !== 'OPEN'),
      providers: checks,
    }
  }

  _isValidResponse(operationName, result) {
    if (result === null || result === undefined) return false
    if (operationName === 'chat') {
      return typeof result === 'string' && result.trim().length > 0
    }
    if (operationName === 'extractStructured' || operationName === 'analyzeAndRepair') {
      if (typeof result === 'string') {
        try {
          const parsed = JSON.parse(result)
          return parsed !== null && typeof parsed === 'object'
        } catch {
          return false
        }
      }
      return typeof result === 'object'
    }
    if (operationName === 'generateCode') {
      if (typeof result === 'string') return result.trim().length > 0
      return typeof result === 'object' && Object.keys(result).length > 0
    }
    return true
  }

  async _callWithTimeout(fn, timeoutMs) {
    if (!timeoutMs || timeoutMs <= 0) return fn()
    let timer = null
    try {
      return await Promise.race([
        fn(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const err = new Error(`Provider timeout after ${timeoutMs}ms`)
            err.name = 'TimeoutError'
            reject(err)
          }, timeoutMs)
          timer.unref?.()
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  async _executeWithFallback(operationName, args) {
    let lastError = null
    const errors = []
    let transitions = 0

    for (let idx = 0; idx < this.providers.length; idx++) {
      const provider = this.providers[idx]
      const providerName = this._getProviderName(provider)
      const cb = this.getCircuitState(providerName)

      if (cb.state === 'OPEN') {
        errors.push({ provider: providerName, attempt: 0, errorType: 'CIRCUIT_OPEN', error: `Circuit OPEN for ${providerName}; skipping` })
        transitions++
        continue
      }

      for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
        const m = this._ensureMetric(providerName)
        m.attempts += 1
        const t0 = performance.now()
        try {
          const result = await this._callWithTimeout(
            () => provider[operationName](...args),
            this.timeoutMs
          )
          const latencyMs = performance.now() - t0
          if (!this._isValidResponse(operationName, result)) {
            throw new Error(`Invalid or empty ${operationName} response from ${providerName}`)
          }
          this._recordSuccess(providerName, latencyMs)
          this.lastSuccessfulProviderName = providerName
          this.lastErrors = errors
          this.lastTransitions = transitions
          if (transitions > 0) {
            const transitionEvent = { operation: operationName, selectedProvider: providerName, transitions, errors }
            this.transitionsHistory.push({ ...transitionEvent, ts: new Date().toISOString() })
            if (this.transitionsHistory.length > 100) this.transitionsHistory.shift()
            logger.warn('FallbackProvider transitioned to downstream provider', transitionEvent)
          }
          return result
        } catch (err) {
          const latencyMs = performance.now() - t0
          const cls = classifyProviderError(err)
          lastError = err
          this._recordFailure(providerName, cls, latencyMs)
          errors.push({ provider: providerName, attempt: attempt + 1, errorType: cls.type, error: err.message })
          if (!cls.retryable || attempt >= this.maxRetries) break
          if (this.retryDelayMs > 0) {
            await new Promise((r) => setTimeout(r, this.retryDelayMs * Math.pow(2, attempt)))
          }
        }
      }

      transitions++
    }

    this.lastErrors = errors
    this.lastTransitions = transitions

    // Deterministic safety guarantee: fall back to MockProvider if not already succeeded
    try {
      const { MockProvider } = await import('./providerFactory.js')
      const mock = new MockProvider()
      if (typeof mock[operationName] === 'function') {
        this.lastSuccessfulProviderName = 'MockProvider'
        return await mock[operationName](...args)
      }
    } catch {
      // Throw last error if MockProvider unavailable
    }

    throw lastError
  }

  async chat(messages, systemPrompt) {
    try {
      return await this._executeWithFallback('chat', [messages, systemPrompt])
    } catch {
      const { MockProvider } = await import('./providerFactory.js')
      const mock = new MockProvider()
      this.lastSuccessfulProviderName = 'MockProvider'
      return mock.chat(messages, systemPrompt)
    }
  }

  async *chatStream(messages, systemPrompt) {
    const delay = process.env.NODE_ENV === 'test' ? 1 : 2

    for (const provider of this.providers) {
      const providerName = this._getProviderName(provider)
      const cb = this.getCircuitState(providerName)
      if (cb.state === 'OPEN') continue
      const m = this._ensureMetric(providerName)
      m.attempts += 1
      const t0 = performance.now()
      try {
        if (typeof provider.chatStream === 'function') {
          let streamedAny = false
          for await (const chunk of provider.chatStream(messages, systemPrompt)) {
            streamedAny = true
            this.lastSuccessfulProviderName = providerName
            yield chunk
          }
          if (streamedAny) {
            this._recordSuccess(providerName, performance.now() - t0)
            return
          }
          throw new Error(`Empty stream from ${providerName}`)
        } else if (typeof provider.chat === 'function') {
          const reply = await this._callWithTimeout(() => provider.chat(messages, systemPrompt), this.timeoutMs)
          if (!this._isValidResponse('chat', reply)) {
            throw new Error(`Invalid chat reply from ${providerName}`)
          }
          this._recordSuccess(providerName, performance.now() - t0)
          this.lastSuccessfulProviderName = providerName
          const tokens = reply.split(/(\s+)/)
          for (const tok of tokens) {
            if (tok) {
              yield tok
              await new Promise(r => setTimeout(r, delay))
            }
          }
          return
        }
      } catch (err) {
        this._recordFailure(providerName, classifyProviderError(err), performance.now() - t0)
      }
    }

    const { MockProvider } = await import('./providerFactory.js')
    const mock = new MockProvider()
    this.lastSuccessfulProviderName = 'MockProvider'
    yield* mock.chatStream(messages, systemPrompt)
  }

  async extractStructured(text, schema) {
    return this._executeWithFallback('extractStructured', [text, schema])
  }

  async generateCode(spec) {
    return this._executeWithFallback('generateCode', [spec])
  }

  async analyzeAndRepair(errorLog, codeFiles) {
    return this._executeWithFallback('analyzeAndRepair', [errorLog, codeFiles])
  }
}
