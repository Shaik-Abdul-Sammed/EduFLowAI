import OpenAI from 'openai'
import { BaseProvider } from './BaseProvider.js'

export class OpenAIProvider extends BaseProvider {
  constructor(options = {}) {
    super()
    this.name = 'OpenAIProvider'
    const genericKey = process.env.AI_API_KEY || ''
    const isExplicitOpenAI = (process.env.AI_PROVIDER || '').toLowerCase() === 'openai' ||
      (genericKey.startsWith('sk-') && !genericKey.startsWith('sk-ant-'))
    this.apiKey = options.apiKey || process.env.OPENAI_API_KEY || (isExplicitOpenAI ? genericKey : '')
    if (!this.apiKey && !options.baseURL && !process.env.OPENAI_BASE_URL && !process.env.AI_BASE_URL) {
      throw new Error('OPENAI_API_KEY (or OpenAI AI_API_KEY) is required for OpenAIProvider')
    }
    this.timeoutMs = Number(options.timeoutMs || process.env.AI_TIMEOUT_MS) || 15000
    this.client = new OpenAI({
      apiKey: this.apiKey || 'local-endpoint',
      baseURL: options.baseURL || process.env.OPENAI_BASE_URL || process.env.AI_BASE_URL || undefined,
      timeout: this.timeoutMs,
      maxRetries: 0,
    })
    this.model = options.model || process.env.OPENAI_MODEL || process.env.AI_MODEL || 'gpt-4o'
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
    const allMessages = systemPrompt ? [{ role: 'system', content: systemPrompt }, ...messages] : messages
    const maxTokens = Number(options.maxTokens || options.max_tokens || process.env.AI_MAX_TOKENS) || 8192
    const temperature = Number(options.temperature ?? process.env.AI_TEMPERATURE ?? 0.1)
    const res = await this.client.chat.completions.create({
      model: this.model,
      messages: allMessages,
      max_tokens: maxTokens,
      temperature,
    })
    return res.choices[0].message.content
  }

  async *chatStream(messages, systemPrompt = '', options = {}) {
    const allMessages = systemPrompt ? [{ role: 'system', content: systemPrompt }, ...messages] : messages
    const maxTokens = Number(options.maxTokens || options.max_tokens || process.env.AI_MAX_TOKENS) || 8192
    const temperature = Number(options.temperature ?? process.env.AI_TEMPERATURE ?? 0.1)
    const stream = await this.client.chat.completions.create({
      model: this.model,
      messages: allMessages,
      max_tokens: maxTokens,
      temperature,
      stream: true,
    })
    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content
      if (content) yield content
    }
  }

  async extractStructured(text, schema) {
    const prompt = `Extract structured information and return ONLY valid JSON matching this schema:\n${JSON.stringify(schema)}\n\nText:\n${text}`
    const res = await this.client.chat.completions.create({
      model: this.model,
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
    })
    return this.safeJsonParse(res.choices[0]?.message?.content || '{}', {})
  }

  async generateCode(spec) {
    const prompt = `Generate Flutter Clean Architecture code for:\n${JSON.stringify(spec)}\nReturn ONLY a JSON array of {filename, content} objects.`
    const res = await this.client.chat.completions.create({ model: this.model, messages: [{ role: 'user', content: prompt }] })
    return this.safeJsonParse(res.choices[0]?.message?.content || '[]', [])
  }

  async analyzeAndRepair(errorLog, codeFiles) {
    const prompt = `Fix this Flutter build error.\nError:\n${errorLog}\nFiles:\n${JSON.stringify(codeFiles)}\nReturn ONLY a JSON array of {filename, content} with fixes applied.`
    const res = await this.client.chat.completions.create({ model: this.model, messages: [{ role: 'user', content: prompt }] })
    return this.safeJsonParse(res.choices[0]?.message?.content || '[]', [])
  }
}
