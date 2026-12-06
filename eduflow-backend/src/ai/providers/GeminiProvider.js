import { GoogleGenerativeAI } from '@google/generative-ai'
import { BaseProvider } from './BaseProvider.js'

function classifyHttpFailure(status, detail = '') {
  const err = new Error(`Gemini API HTTP ${status}${detail ? `: ${detail}` : ''}`)
  err.status = status
  if (status === 401 || status === 403) err.code = 'AUTH_ERROR'
  else if (status === 429) err.code = 'RATE_LIMIT'
  else if (status >= 500) err.code = 'UPSTREAM_ERROR'
  else err.code = 'CLIENT_ERROR'
  return err
}

export class GeminiProvider extends BaseProvider {
  constructor(options = {}) {
    super()
    this.name = 'GeminiProvider'
    const genericKey = process.env.AI_API_KEY || ''
    const isExplicitGemini = (process.env.AI_PROVIDER || '').toLowerCase() === 'gemini' || genericKey.startsWith('AIza')
    this.apiKey = options.apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || (isExplicitGemini ? genericKey : '')
    if (!this.apiKey) throw new Error('GEMINI_API_KEY (or Gemini AI_API_KEY) is required for GeminiProvider')
    this.client = new GoogleGenerativeAI(this.apiKey)
    this.modelName = options.model || process.env.GEMINI_MODEL || process.env.AI_MODEL || 'gemini-2.5-flash'
    this.model = this.modelName
    this.timeoutMs = Number(options.timeoutMs || process.env.AI_TIMEOUT_MS) || 15000
  }

  async healthCheck() {
    return {
      provider: this.name,
      ok: Boolean(this.apiKey),
      configured: Boolean(this.apiKey),
      model: this.modelName,
    }
  }

  async chat(messages, systemPrompt = '', options = {}) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.modelName}:generateContent`
    const maxTokens = Number(options.maxTokens || options.max_tokens || process.env.AI_MAX_TOKENS) || 8192
    const temperature = Number(options.temperature ?? process.env.AI_TEMPERATURE ?? 0.1)
    const timeoutMs = Number(options.timeoutMs) || this.timeoutMs

    const contents = messages.map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    }))

    const payload = {
      contents,
      generationConfig: { temperature, maxOutputTokens: maxTokens },
      ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {})
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-goog-api-key': this.apiKey
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw classifyHttpFailure(res.status, errText.slice(0, 200))
    }

    const data = await res.json()
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text
    if (text) return text

    // Fallback to SDK response parser only if REST payload omitted text cleanly
    const genModel = this.client.getGenerativeModel({ model: this.modelName, systemInstruction: systemPrompt })
    const history = messages.slice(0, -1).map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }))
    const chatSession = genModel.startChat({ history })
    const lastMsg = messages[messages.length - 1]
    const result = await chatSession.sendMessage(lastMsg.content)
    return result.response.text()
  }

  async *chatStream(messages, systemPrompt = '', options = {}) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.modelName}:streamGenerateContent?alt=sse`
    const maxTokens = Number(options.maxTokens || options.max_tokens || process.env.AI_MAX_TOKENS) || 8192
    const temperature = Number(options.temperature ?? process.env.AI_TEMPERATURE ?? 0.1)
    const timeoutMs = Number(options.timeoutMs) || this.timeoutMs

    const contents = messages.map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    }))

    const payload = {
      contents,
      generationConfig: { temperature, maxOutputTokens: maxTokens },
      ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {})
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-goog-api-key': this.apiKey
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw classifyHttpFailure(res.status, errText.slice(0, 200))
    }

    if (res.body) {
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          const trimmed = line.trim()
          if (trimmed.startsWith('data:')) {
            try {
              const json = JSON.parse(trimmed.slice(5).trim())
              const text = json.candidates?.[0]?.content?.parts?.[0]?.text
              if (text) yield text
            } catch {
              // Ignore partial SSE keepalive lines
            }
          }
        }
      }
      return
    }

    const fullText = await this.chat(messages, systemPrompt, options)
    if (fullText) yield fullText
  }

  async extractStructured(text, schema) {
    const prompt = `Extract structured information from the following text and return ONLY valid JSON matching this schema:\n${JSON.stringify(schema, null, 2)}\n\nText:\n${text}\n\nRespond with ONLY the JSON object, no explanation.`
    const responseText = await this.chat([{ role: 'user', content: prompt }])
    return this.safeJsonParse(responseText || '{}', {})
  }

  async generateCode(spec) {
    const prompt = `You are an expert Flutter developer following Clean Architecture.\nGenerate Flutter code for the following specification:\n${JSON.stringify(spec, null, 2)}\nReturn a JSON array of {filename, content} objects. Return ONLY the JSON array.`
    const responseText = await this.chat([{ role: 'user', content: prompt }])
    return this.safeJsonParse(responseText || '[]', [])
  }

  async analyzeAndRepair(errorLog, codeFiles) {
    const prompt = `You are an expert Flutter developer. Fix the following build error.\n\nError:\n${errorLog}\n\nCode Files:\n${JSON.stringify(codeFiles, null, 2)}\n\nReturn the fixed files as a JSON array of {filename, content} objects. Return ONLY the JSON array.`
    const responseText = await this.chat([{ role: 'user', content: prompt }])
    return this.safeJsonParse(responseText || '[]', [])
  }
}
