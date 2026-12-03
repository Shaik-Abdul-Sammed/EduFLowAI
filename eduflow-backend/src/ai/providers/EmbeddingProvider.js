import { spawn } from 'node:child_process'
import readline from 'node:readline'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AdvancedRagService } from '../../services/ai/AdvancedRagService.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/**
 * EmbeddingProvider Abstraction (Phase 16 + Phase 17 Local Dense)
 * Supports:
 * 1. LexicalHashEmbeddingProvider (1536-d deterministic offline baseline, isSemantic=false)
 * 2. LocalPythonDenseEmbeddingProvider (sentence-transformers/all-MiniLM-L6-v2, 384-d Apache-2.0, isSemantic=true)
 * 3. ExternalApiEmbeddingProvider (Gemini/OpenAI remote API with lexical-hash fallback)
 */
export class LexicalHashEmbeddingProvider {
  constructor(dimensions = 1536) {
    this.dimensions = dimensions
    this.modelVersion = `lexical-hash-${dimensions}-v1`
    this.isSemantic = false
    this.license = 'MIT (in-repo)'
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

  invalidate(text) {
    if (text) this.cache.delete(`${this.modelVersion}:${text}`)
    else this.cache.clear()
  }
}

export class LocalPythonDenseEmbeddingProvider {
  constructor(options = {}) {
    this.modelVersion = options.modelVersion || 'sentence-transformers/all-MiniLM-L6-v2'
    this.dimensions = options.dimensions || 384
    this.isSemantic = true
    this.license = 'Apache-2.0'
    this.pythonBin = options.pythonBin || 'python3'
    this.workerPath = options.workerPath || path.resolve(__dirname, '../../../research/phase17/dense_embed_worker.py')
    this.fallback = options.fallback || new LexicalHashEmbeddingProvider(1536)
    this.cache = new Map()
    this.proc = null
    this.rl = null
    this.readyPromise = null
    this.meta = null
    this.pendingQueue = []
    this.lastUsedModel = null
  }

  async _ensureWorker() {
    if (this.readyPromise) return this.readyPromise
    this.readyPromise = new Promise((resolve, reject) => {
      const child = spawn(this.pythonBin, [this.workerPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          EDUFLOW_DENSE_MODEL: this.modelVersion,
        },
      })
      this.proc = child
      const rl = readline.createInterface({ input: child.stdout })
      this.rl = rl

      let initialized = false
      rl.on('line', (line) => {
        if (!initialized) {
          try {
            const msg = JSON.parse(line)
            if (msg.ready) {
              initialized = true
              this.meta = msg
              this.dimensions = msg.dimensions || this.dimensions
              resolve(msg)
              return
            }
          } catch (e) {
            reject(e)
            return
          }
        }
        const waiter = this.pendingQueue.shift()
        if (waiter) {
          try {
            waiter.resolve(JSON.parse(line))
          } catch (e) {
            waiter.reject(e)
          }
        }
      })

      child.on('error', (err) => {
        if (!initialized) reject(err)
        while (this.pendingQueue.length) this.pendingQueue.shift().reject(err)
      })
      child.on('exit', (code) => {
        const err = new Error(`Dense worker exited with code ${code}`)
        if (!initialized) reject(err)
        while (this.pendingQueue.length) this.pendingQueue.shift().reject(err)
        this.proc = null
        this.readyPromise = null
      })
    })
    return this.readyPromise
  }

  async _rpc(payload) {
    await this._ensureWorker()
    return new Promise((resolve, reject) => {
      this.pendingQueue.push({ resolve, reject })
      this.proc.stdin.write(JSON.stringify(payload) + '\n')
    })
  }

  async embed(text = '') {
    const key = `${this.modelVersion}:${text}`
    if (this.cache.has(key)) {
      this.lastUsedModel = this.modelVersion
      return this.cache.get(key)
    }
    const [vec] = await this.embedBatch([text])
    return vec
  }

  async embedBatch(texts = []) {
    if (!texts.length) return []
    const out = new Array(texts.length)
    const missingIdx = []
    const missingTexts = []

    for (let i = 0; i < texts.length; i++) {
      const key = `${this.modelVersion}:${texts[i]}`
      if (this.cache.has(key)) {
        out[i] = this.cache.get(key)
      } else {
        missingIdx.push(i)
        missingTexts.push(String(texts[i] || ''))
      }
    }

    if (missingTexts.length > 0) {
      try {
        const res = await this._rpc({ op: 'embed', texts: missingTexts, batchSize: 32 })
        if (!res?.ok || !Array.isArray(res.embeddings)) {
          throw new Error(res?.error || 'Dense embedding RPC failed')
        }
        for (let j = 0; j < missingIdx.length; j++) {
          const origIdx = missingIdx[j]
          const vec = res.embeddings[j]
          if (this.cache.size >= 4000) this.cache.clear()
          this.cache.set(`${this.modelVersion}:${texts[origIdx]}`, vec)
          out[origIdx] = vec
        }
        this.lastUsedModel = this.modelVersion
      } catch {
        this.lastUsedModel = this.fallback.modelVersion
        const fbVecs = await this.fallback.embedBatch(missingTexts)
        for (let j = 0; j < missingIdx.length; j++) {
          out[missingIdx[j]] = fbVecs[j]
        }
      }
    } else {
      this.lastUsedModel = this.modelVersion
    }

    return out
  }

  async rerank(query, docs = []) {
    if (!docs.length) return { scores: [], latencyMs: 0 }
    return this._rpc({ op: 'rerank', query: String(query || ''), docs: docs.map((d) => String(d || '')) })
  }

  invalidate(text) {
    if (text) this.cache.delete(`${this.modelVersion}:${text}`)
    else this.cache.clear()
  }

  async close() {
    if (this.rl) this.rl.close()
    if (this.proc && !this.proc.killed) {
      this.proc.kill('SIGTERM')
    }
    this.proc = null
    this.readyPromise = null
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
      const norm = Math.sqrt(values.reduce((s, v) => s + v * v, 0))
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
  if (options.mode === 'local-dense') {
    return new LocalPythonDenseEmbeddingProvider(options)
  }
  if (options.mode === 'hash' || (!options.apiKey && !process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY)) {
    return new LexicalHashEmbeddingProvider(options.dimensions || 1536)
  }
  return new ExternalApiEmbeddingProvider(options)
}
