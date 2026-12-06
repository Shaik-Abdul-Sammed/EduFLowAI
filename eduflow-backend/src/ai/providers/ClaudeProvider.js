import Anthropic from '@anthropic-ai/sdk'
import { BaseProvider } from './BaseProvider.js'

export class ClaudeProvider extends BaseProvider {
  constructor(options = {}) {
    super()
    this.name = 'ClaudeProvider'
    const genericKey = process.env.AI_API_KEY || ''
    const isExplicitClaude = (process.env.AI_PROVIDER || '').toLowerCase() === 'claude' || genericKey.startsWith('sk-ant-')
    this.apiKey = options.apiKey || process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY || (isExplicitClaude ? genericKey : '')
    if (!this.apiKey) throw new Error('ANTHROPIC_API_KEY (or CLAUDE_API_KEY) is required for ClaudeProvider')
    this.timeoutMs = Number(options.timeoutMs || process.env.AI_TIMEOUT_MS) || 15000
    this.client = new Anthropic({ apiKey: this.apiKey, timeout: this.timeoutMs, maxRetries: 0 })
    this.model = options.model || process.env.ANTHROPIC_MODEL || process.env.CLAUDE_MODEL || process.env.AI_MODEL || 'claude-3-5-sonnet-20241022'
  }

  async healthCheck() {
    return {
      provider: this.name,
      ok: Boolean(this.apiKey),
      configured: Boolean(this.apiKey),
      model: this.model,
    }
  }

  async chat(messages, systemPrompt = '', options = {}) {
    const claudeMessages = messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }))
    const maxTokens = Number(options.maxTokens || options.max_tokens || process.env.AI_MAX_TOKENS) || 8192
    const temperature = Number(options.temperature ?? process.env.AI_TEMPERATURE ?? 0.1)
    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: maxTokens,
      temperature,
      system: systemPrompt || undefined,
      messages: claudeMessages,
    })
    return res.content?.[0]?.text || ''
  }

  async *chatStream(messages, systemPrompt = '', options = {}) {
    const reply = await this.chat(messages, systemPrompt, options)
    const tokens = reply.split(/(\s+)/)
    const delay = process.env.NODE_ENV === 'test' ? 0 : 8
    for (const tok of tokens) {
      if (tok) {
        yield tok
        if (delay > 0) await new Promise(r => setTimeout(r, delay))
      }
    }
  }

  async extractStructured(text, schema) {
    const prompt = `Extract structured information and respond with ONLY valid JSON matching:\n${JSON.stringify(schema)}\n\nText:\n${text}`
    const res = await this.client.messages.create({ model: this.model, max_tokens: 2048, messages: [{ role: 'user', content: prompt }] })
    return this.safeJsonParse(res.content[0]?.text || '{}', {})
  }

  async generateCode(spec) {
    const prompt = `Generate Flutter Clean Architecture code for:\n${JSON.stringify(spec)}\nReturn ONLY a JSON array of {filename, content} objects.`
    const res = await this.client.messages.create({ model: this.model, max_tokens: 8192, messages: [{ role: 'user', content: prompt }] })
    return this.safeJsonParse(res.content[0]?.text || '[]', [])
  }

  async analyzeAndRepair(errorLog, codeFiles) {
    const prompt = `Fix this Flutter build error:\n${errorLog}\nFiles:\n${JSON.stringify(codeFiles)}\nReturn ONLY a JSON array of {filename, content}.`
    const res = await this.client.messages.create({ model: this.model, max_tokens: 8192, messages: [{ role: 'user', content: prompt }] })
    return this.safeJsonParse(res.content[0]?.text || '[]', [])
  }
}
