import { BaseProvider } from './BaseProvider.js'

export class OllamaProvider extends BaseProvider {
  constructor(options = {}) {
    super()
    this.name = 'OllamaProvider'
    this.baseUrl = (options.baseUrl || process.env.OLLAMA_BASE_URL || process.env.AI_BASE_URL || 'http://localhost:11434').replace(/\/$/, '')
    this.model = options.model || process.env.OLLAMA_MODEL || process.env.AI_MODEL || 'llama3'
    this.timeoutMs = Number(options.timeoutMs || process.env.OLLAMA_TIMEOUT_MS) || 8000
  }

  async healthCheck() {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(1500) })
      return { provider: this.name, ok: res.ok, configured: true, model: this.model, status: res.status }
    } catch (err) {
      return { provider: this.name, ok: false, configured: true, model: this.model, reason: err.message }
    }
  }

  async _chat(messages, systemPrompt, options = {}) {
    const allMessages = systemPrompt ? [{ role: 'system', content: systemPrompt }, ...messages] : messages
    const timeoutMs = Number(options.timeoutMs) || this.timeoutMs
    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, messages: allMessages, stream: false }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      const err = new Error(`Ollama error: ${res.status} ${(await res.text().catch(() => '')).slice(0, 150)}`)
      err.status = res.status
      err.code = res.status === 429 ? 'RATE_LIMIT' : 'UPSTREAM_ERROR'
      throw err
    }
    const data = await res.json()
    return data.message?.content || ''
  }

  async chat(messages, systemPrompt = '', options = {}) { return this._chat(messages, systemPrompt, options) }

  async extractStructured(text, schema) {
    const prompt = `Extract structured info and return ONLY valid JSON matching:\n${JSON.stringify(schema)}\n\nText:\n${text}`
    const content = await this._chat([{ role: 'user', content: prompt }], '')
    return this.safeJsonParse(content || '{}', {})
  }

  async generateCode(spec) {
    const prompt = `Generate Flutter Clean Architecture code for:\n${JSON.stringify(spec)}\nReturn ONLY a JSON array of {filename, content}.`
    const content = await this._chat([{ role: 'user', content: prompt }], '')
    return this.safeJsonParse(content || '[]', [])
  }

  async analyzeAndRepair(errorLog, codeFiles) {
    const prompt = `Fix this Flutter build error:\n${errorLog}\nFiles:\n${JSON.stringify(codeFiles)}\nReturn ONLY a JSON array of {filename, content}.`
    const content = await this._chat([{ role: 'user', content: prompt }], '')
    return this.safeJsonParse(content || '[]', [])
  }
}
