import { AdvancedRagService } from '../../services/ai/AdvancedRagService.js'

/**
 * EmbeddingProvider Abstraction (Phase 16 Phase 4)
 * Supports local deterministic lexical-hash fallback, external embedding APIs
 * (e.g., text-embedding-004 / OpenAI), caching, batching, and model-version tracking.
 */
export class LexicalHashEmbeddingProvider {
  constructor(dimensions = 1536) {
    this.dimensions = dimensions
    this.modelVersion = `lexical-hash-${dimensions}-v1`
    this.isSemantic = false
    this.cache = new Map()
  }

  async embed(text = '') {
    const key = `${this.modelVersion}:${text}`
    if (this.cache.has(key)) return this.cache.get(key)
    const vec = AdvancedRagService.generateFastEmbedding(text, this.dimensions)
    if (this.cache.size >= 2000) this.cache.clear()
    this.cache.set(key, vec)
    return vec
  }

  async embedBatch(texts = []) {
    return Promise.all(texts.map((t) => this.embed(t)))
  }
}

export class ExternalApiEmbeddingProvider {
  constructor(options = {}) {
    this.apiKey = options.apiKey || process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY || null
    this.modelVersion = options.modelVersion || 'text-embedding-004'
    this.timeoutMs = options.timeoutMs ?? 5000
    this.fallback = options.fallback || new LexicalHashEmbeddingProvider(1536)
    this.fetcher = options.fetcher || globalThis.fetch
    this.isSemantic = Boolean(this.apiKey)
    this.cache = new Map()
    this.lastUsedModel = null
  }

  async embed(text = '') {
    const key = `${this.modelVersion}:${text}`
    if (this.cache.has(key)) {
      this.lastUsedModel = this.modelVersion
      return this.cache.get(key)
    }

    if (!this.apiKey || typeof this.fetcher !== 'function') {
      this.lastUsedModel = this.fallback.modelVersion
      return this.fallback.embed(text)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    timer.unref?.()

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.modelVersion}:embedContent?key=${this.apiKey}`
      const res = await this.fetcher(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: { parts: [{ text: String(text) }] } }),
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const values = data?.embedding?.values
      if (!Array.isArray(values) || values.length === 0) throw new Error('Invalid embedding payload')

      // L2 normalize
      let norm = Math.sqrt(values.reduce((s, v) => s + v * v, 0))
      const normalized = norm > 0 ? values.map((v) => v / norm) : values
      if (this.cache.size >= 2000) this.cache.clear()
      this.cache.set(key, normalized)
      this.lastUsedModel = this.modelVersion
      return normalized
    } catch {
      this.lastUsedModel = this.fallback.modelVersion
      return this.fallback.embed(text)
    } finally {
      clearTimeout(timer)
    }
  }

  async embedBatch(texts = []) {
    return Promise.all(texts.map((t) => this.embed(t)))
  }
}

export function createEmbeddingProvider(options = {}) {
  if (options.mode === 'hash' || (!options.apiKey && !process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY)) {
    return new LexicalHashEmbeddingProvider(options.dimensions || 1536)
  }
  return new ExternalApiEmbeddingProvider(options)
}
