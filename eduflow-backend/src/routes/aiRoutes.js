import { Router } from 'express'
import { AIOrchestrator } from '../ai/AIOrchestrator.js'
import { AIService } from '../services/AIService.js'
import { authMiddleware } from '../middleware/auth.js'
import { validateRequest, aiChatSchema } from '../middleware/validateRequest.js'
import { logger } from '../utils/logger.js'

/** @returns {import('express').Router} */
export function createAIRouter() {
  const router = Router()

  // POST /api/v1/ai/chat
  router.post('/chat', authMiddleware, validateRequest(aiChatSchema), async (req, res) => {
    try {
      let { messages = [], digitalTwin = {}, message } = req.body
      const institutionId = req.user?.institutionId || req.body?.institutionId || '1'
      if ((!messages || !messages.length) && message) {
        messages = [{ role: 'user', content: message }]
      }
      if (!messages.length) return res.status(400).json({ error: 'messages array is required' })

      const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || ''
      const firewall = AIService.checkPromptInjection(lastUserMsg)
      if (firewall.isBlocked) {
        return res.status(400).json({ error: firewall.reason, securityBlocked: true })
      }

      const orchestrator = new AIOrchestrator()
      const reply = await orchestrator.chat(institutionId, messages, digitalTwin)
      res.json({ reply, provider: process.env.AI_PROVIDER || 'gemini' })
    } catch (err) {
      logger.error('AI chat error:', err)
      res.status(500).json({ error: err.message })
    }
  })

  // POST /api/v1/ai/extract
  router.post('/extract', authMiddleware, async (req, res) => {
    try {
      const { text } = req.body
      if (!text) return res.status(400).json({ error: 'text is required' })
      const firewall = AIService.checkPromptInjection(String(text))
      if (firewall.isBlocked) {
        return res.status(400).json({ error: firewall.reason, securityBlocked: true })
      }
      const orchestrator = new AIOrchestrator()
      const knowledge = await orchestrator.extractKnowledge(text)
      res.json({ knowledge, provider: process.env.AI_PROVIDER || 'gemini' })
    } catch (err) {
      console.error('AI extract error:', err.message)
      res.status(500).json({ error: err.message })
    }
  })

  // GET /api/v1/ai/providers
  router.get('/providers', (_req, res) => {
    res.json({
      supported: ['gemini', 'openai', 'claude', 'ollama', 'lmstudio'],
      active: process.env.AI_PROVIDER || 'gemini',
      model: process.env.AI_MODEL || '(provider default)',
    })
  })

  return router
}
