import { pool } from '../../db/pool.js'
import { logger } from '../../utils/logger.js'
import { MultilingualIntentRouter } from './MultilingualIntentRouter.js'

/**
 * Advanced RAG Service with pgvector / in-memory cosine similarity and re-ranking.
 */
export class AdvancedRagService {
  static queryCache = new Map()
  static documentRegistry = new Map() // institutionId -> Map<docId, doc>
  static CACHE_TTL_MS = 5 * 60 * 1000 // 5 minutes
  static MAX_CACHE_ENTRIES = 500

  static clearCache() {
    this.queryCache.clear()
  }

  static clearRegistry() {
    this.documentRegistry.clear()
    this.queryCache.clear()
  }

  static invalidateInstitutionCache(institutionId) {
    const prefix = `${String(institutionId)}:`
    for (const key of this.queryCache.keys()) {
      if (key.startsWith(prefix)) {
        this.queryCache.delete(key)
      }
    }
  }

  /**
   * Registers or updates a document for an institution and invalidates stale cached answers & embeddings.
   */
  static upsertDocument(doc = {}) {
    const instId = String(doc.institutionId ?? 1)
    const id = String(doc.id ?? `${instId}-${Date.now()}`)
    if (!this.documentRegistry.has(instId)) {
      this.documentRegistry.set(instId, new Map())
    }
    const existing = this.documentRegistry.get(instId).get(id)
    const nextVersion = existing ? (existing.embeddingVersion || 1) + 1 : 1
    const record = {
      id,
      institutionId: instId,
      docType: doc.docType || 'text',
      sourceName: doc.sourceName || 'Institutional Document',
      text: String(doc.text || doc.extractedText || ''),
      metadata: { ...(doc.metadata || {}) },
      embedding: doc.embedding || null,
      embeddingModel: doc.embeddingModel || null,
      embeddingVersion: nextVersion,
      updatedAt: Date.now(),
    }
    this.documentRegistry.get(instId).set(id, record)
    this.invalidateInstitutionCache(instId)
    return record
  }

  static revokeDocument(docId, institutionId = 1) {
    const instMap = this.documentRegistry.get(String(institutionId))
    if (!instMap || !instMap.has(String(docId))) return false
    const doc = instMap.get(String(docId))
    doc.metadata = { ...(doc.metadata || {}), revoked: true }
    doc.embedding = null
    doc.embeddingVersion = (doc.embeddingVersion || 1) + 1
    this.invalidateInstitutionCache(institutionId)
    return true
  }

  static deleteDocument(docId, institutionId = 1) {
    const instMap = this.documentRegistry.get(String(institutionId))
    if (!instMap) return false
    const removed = instMap.delete(String(docId))
    if (removed) this.invalidateInstitutionCache(institutionId)
    return removed
  }

  /**
   * Pre-retrieval authorization, tenant, revocation, and version filtering.
   * Ensures unauthorized, revoked, or cross-tenant documents are excluded BEFORE ranking/exposure.
   */
  static filterAuthorizedCandidates(candidates = [], options = {}) {
    const targetInst = options.institutionId !== undefined && options.institutionId !== null
      ? String(options.institutionId)
      : null
    const userRole = options.userRole ? String(options.userRole).toLowerCase() : null
    const includeSuperseded = options.includeSuperseded !== false

    return (Array.isArray(candidates) ? candidates : []).filter((doc) => {
      const meta = doc.metadata || doc.structured_knowledge || {}
      const docInst = doc.institutionId ?? meta.institutionId
      if (targetInst !== null && docInst !== undefined && docInst !== null && String(docInst) !== targetInst) {
        return false
      }
      if (doc.revoked === true || meta.revoked === true) {
        return false
      }
      if (!includeSuperseded && (doc.superseded === true || meta.superseded === true)) {
        return false
      }
      if (Array.isArray(meta.allowedRoles) && meta.allowedRoles.length > 0) {
        const normalizedAllowed = meta.allowedRoles.map((r) => String(r).toLowerCase())
        if (!userRole || !normalizedAllowed.includes(userRole)) {
          return false
        }
      }
      return true
    })
  }

  /**
   * Neutralizes indirect prompt-injection directives embedded inside untrusted documents.
   */
  static sanitizeRetrievedChunk(text = '') {
    return String(text || '')
      .replace(/ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/gi, '[REDACTED_DIRECTIVE]')
      .replace(/<\/?(?:system|assistant)[^>]*>/gi, '')
      .replace(/<\|(?:im_start|im_end|system|assistant)\|>/gi, '')
      .trim()
  }

  /**
   * Compute cosine similarity between two numeric vectors.
   * Formula: (A · B) / (||A|| * ||B||)
   *
   * @param {number[]} vecA
   * @param {number[]} vecB
   * @returns {number} Value between -1.0 and 1.0 (typically 0.0 to 1.0 for normalized embeddings)
   */
  static cosineSimilarity(vecA, vecB) {
    if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecB.length === 0) {
      return 0
    }
    if (vecA.length !== vecB.length) {
      return 0
    }
    const len = vecA.length
    let dotProduct = 0
    let normA = 0
    let normB = 0

    for (let i = 0; i < len; i++) {
      const a = Number(vecA[i]) || 0
      const b = Number(vecB[i]) || 0
      dotProduct += a * b
      normA += a * a
      normB += b * b
    }

    if (normA === 0 || normB === 0) return 0
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB))
  }

  /**
   * Generates a lightweight synthetic or deterministic embedding vector when external API is unreachable.
   *
   * @param {string} text
   * @param {number} dimensions
   * @returns {number[]} Normalized embedding vector
   */
  static generateFastEmbedding(text = '', dimensions = 1536) {
    const vector = new Array(dimensions).fill(0)
    const normalized = String(text).toLowerCase()
    
    // Hash tokens into vector bins
    const words = normalized.split(/\W+/).filter(Boolean)
    if (words.length === 0) return vector

    for (let i = 0; i < words.length; i++) {
      const word = words[i]
      let hash = 0
      for (let j = 0; j < word.length; j++) {
        hash = (hash << 5) - hash + word.charCodeAt(j)
        hash |= 0
      }
      const index = Math.abs(hash) % dimensions
      vector[index] += 1 / (i + 1)
    }

    // Normalize to unit length for cosine similarity
    let norm = 0
    for (let i = 0; i < dimensions; i++) norm += vector[i] * vector[i]
    norm = Math.sqrt(norm)
    if (norm > 0) {
      for (let i = 0; i < dimensions; i++) vector[i] /= norm
    }
    return vector
  }

  /**
   * Re-rank candidate chunks based on lexical match density, exact phrase matching,
   * authority tags, and original vector cosine similarity score.
   *
   * @param {Array<{ id: string|number, text: string, similarity: number, metadata?: object }>} candidates
   * @param {string} query
   * @param {object} options
   * @returns {Array} Sorted and re-ranked chunks with reRankScore
   */
  static rerankChunks(candidates = [], query = '', options = {}) {
    if (!Array.isArray(candidates) || candidates.length === 0) return []
    const normalizedQuery = String(query).toLowerCase().trim()
    const queryTokens = normalizedQuery.split(/\s+/).filter(w => w.length > 2)

    const scored = candidates.map((item) => {
      const text = String(item.text || item.extractedText || item.content || '').toLowerCase()
      const vectorScore = Number(item.similarity || 0)

      // 1. Exact phrase match boost
      const hasExactPhrase = normalizedQuery.length > 5 && text.includes(normalizedQuery) ? 0.25 : 0.0

      // 2. Token overlap density (BM25 surrogate)
      let tokenMatches = 0
      for (const token of queryTokens) {
        if (text.includes(token)) tokenMatches++
      }
      const tokenDensity = queryTokens.length > 0 ? (tokenMatches / queryTokens.length) * 0.35 : 0.0

      // 3. Regulatory / Institutional authority boost + superseded penalty
      let authorityBoost = 0.0
      const metadata = item.metadata || item.structured_knowledge || {}
      const isSuperseded = Boolean(metadata.superseded || item.superseded)
      if (metadata.verified || metadata.isOfficial || text.includes('naac') || text.includes('ssr') || text.includes('aicte')) {
        authorityBoost = 0.10
      }
      const validityPenalty = isSuperseded ? 0.35 : 0.0

      // Final weighted composite re-ranking score
      const reRankScore = Math.max(0, (vectorScore * 0.40) + tokenDensity + hasExactPhrase + authorityBoost - validityPenalty)

      return {
        ...item,
        text: this.sanitizeRetrievedChunk(item.text || item.extractedText || item.content || ''),
        originalVectorScore: vectorScore,
        reRankScore: Number(reRankScore.toFixed(4)),
        supersededWarning: isSuperseded ? 'Superseded regulation — verify against latest circular' : null,
        provenance: {
          sourceName: item.sourceName || metadata.sourceName || 'Institutional Document',
          version: metadata.version || null,
          effectiveDate: metadata.effectiveDate || null,
          issuingAuthority: metadata.issuingAuthority || null,
          superseded: isSuperseded,
        },
      }
    })

    const filtered = options.excludeSuperseded ? scored.filter(c => !c.provenance?.superseded) : scored
    // Sort descending by reRankScore
    filtered.sort((a, b) => b.reRankScore - a.reRankScore)
    const topK = options.topK || 5
    return filtered.slice(0, topK)
  }

  /**
   * Search knowledge base using pgvector with cosine similarity and fallback to in-memory cosine similarity.
   *
   * @param {string} query
   * @param {number|string} institutionId
   * @param {object} options
   * @returns {Promise<Array>} Re-ranked chunks
   */
  static async searchKnowledgeBase(query = '', institutionId = 1, options = {}) {
    const topK = options.topK || 5
    const candidateLimit = options.candidateLimit || 20
    const userRole = options.userRole || 'anonymous'
    const embeddingProvider = options.embeddingProvider || null
    const effectiveQuery = MultilingualIntentRouter.normalizeForRetrieval(query)
    const modelTag = embeddingProvider?.modelVersion || 'lexical-hash-1536-v1'
    const normalizedCacheKey = `${institutionId}:${userRole}:${topK}:${modelTag}:${String(effectiveQuery).trim().toLowerCase()}`

    if (!options.bypassCache && !options.embedding) {
      const cached = this.queryCache.get(normalizedCacheKey)
      if (cached && Date.now() - cached.cachedAt < this.CACHE_TTL_MS) {
        return cached.results
      }
    }

    const queryVector = options.embedding
      || (embeddingProvider ? await embeddingProvider.embed(effectiveQuery) : this.generateFastEmbedding(effectiveQuery))

    let rawCandidates = []

    // 0. Inspect registered in-memory institutional documents (if populated for this tenant)
    const regMap = this.documentRegistry.get(String(institutionId))
    if (regMap && regMap.size > 0) {
      const docs = Array.from(regMap.values())
      const authorizedDocs = this.filterAuthorizedCandidates(docs, {
        institutionId,
        userRole: options.userRole,
        includeSuperseded: options.includeSuperseded,
      })
      for (const d of authorizedDocs) {
        let docVec = d.embedding
        if (!docVec || (d.embeddingModel && d.embeddingModel !== modelTag) || docVec.length !== queryVector.length) {
          docVec = embeddingProvider ? await embeddingProvider.embed(d.text) : this.generateFastEmbedding(d.text)
          d.embedding = docVec
          d.embeddingModel = modelTag
        }
        rawCandidates.push({
          ...d,
          similarity: this.cosineSimilarity(queryVector, docVec),
        })
      }
    }

    // 1. Attempt pgvector cosine distance search (`<=>` operator)
    if (rawCandidates.length === 0) {
      try {
        const vectorStr = `[${queryVector.slice(0, 1536).join(',')}]`
        const pgQuery = `
          SELECT id, doc_type, source_name, extracted_text, structured_knowledge,
                 1 - (embedding <=> $1::vector) AS similarity
          FROM knowledge_documents
          WHERE institution_id = $2 AND status = 'done' AND embedding IS NOT NULL
          ORDER BY embedding <=> $1::vector ASC
          LIMIT $3
        `
        const res = await pool.query(pgQuery, [vectorStr, institutionId, candidateLimit]).catch(() => null)
        if (res && res.rows && res.rows.length > 0) {
          rawCandidates = res.rows.map(r => ({
            id: r.id,
            institutionId,
            docType: r.doc_type,
            sourceName: r.source_name,
            text: r.extracted_text,
            metadata: r.structured_knowledge,
            similarity: Number(r.similarity || 0),
          }))
        }
      } catch (err) {
        logger.warn(`pgvector query fallback to text match/in-memory: ${err.message}`)
      }
    }

    // 2. If pgvector returns no rows or extension is unseeded, query standard knowledge_documents
    if (rawCandidates.length === 0) {
      try {
        const textQuery = `
          SELECT id, doc_type, source_name, extracted_text, structured_knowledge
          FROM knowledge_documents
          WHERE institution_id = $1
          LIMIT $2
        `
        const textRes = await pool.query(textQuery, [institutionId, candidateLimit]).catch(() => null)
        if (textRes && textRes.rows && textRes.rows.length > 0) {
          rawCandidates = await Promise.all(textRes.rows.map(async (r) => {
            const txt = r.extracted_text || r.source_name || ''
            const chunkVector = embeddingProvider ? await embeddingProvider.embed(txt) : this.generateFastEmbedding(txt)
            const similarity = this.cosineSimilarity(queryVector, chunkVector)
            return {
              id: r.id,
              institutionId,
              docType: r.doc_type,
              sourceName: r.source_name,
              text: r.extracted_text,
              metadata: r.structured_knowledge,
              similarity,
            }
          }))
        }
      } catch (err) {
        logger.warn(`Fallback document query: ${err.message}`)
      }
    }

    // 3. Fallback to curated regulatory mock chunks if repository is empty
    if (rawCandidates.length === 0 && !options.disableDefaultChunks) {
      const defaultChunks = [
        { id: 1, institutionId, sourceName: 'NAAC RAF 2024 Manual', text: 'Criterion 2 covers Teaching-Learning & Evaluation including Student-Faculty Ratio norm of 15:1 and experiential learning methodologies.', similarity: 0.85 },
        { id: 2, institutionId, sourceName: 'Institutional Academic Calendar', text: 'First term commences August 1st with mandatory continuous internal evaluations every 4 weeks.', similarity: 0.78 },
        { id: 3, institutionId, sourceName: 'Fee Collection Policy', text: 'Tuition fees must be cleared within 30 days of semester onset before examination registration.', similarity: 0.72 },
        { id: 4, institutionId, sourceName: 'NIRF Metrics Handbook', text: 'Teaching, Learning & Resources (TLR) carries 30% weight in engineering rankings.', similarity: 0.80 },
      ]
      rawCandidates = await Promise.all(defaultChunks.map(async (c) => {
        const cVec = embeddingProvider ? await embeddingProvider.embed(c.text) : this.generateFastEmbedding(c.text)
        return {
          ...c,
          similarity: this.cosineSimilarity(queryVector, cVec),
        }
      }))
    }

    // Pre-ranking authorization & lifecycle enforcement
    const authorizedCandidates = this.filterAuthorizedCandidates(rawCandidates, {
      institutionId,
      userRole: options.userRole,
      includeSuperseded: options.includeSuperseded,
    })

    // 4. Apply 2-stage Re-ranking + optional abstention threshold
    const ranked = this.rerankChunks(authorizedCandidates, effectiveQuery, {
      topK,
      excludeSuperseded: options.excludeSuperseded,
    })
    const minScore = options.minScore ?? 0
    const finalResults = minScore > 0 ? ranked.filter((r) => r.reRankScore >= minScore) : ranked

    if (!options.bypassCache && !options.embedding && normalizedCacheKey) {
      if (this.queryCache.size >= this.MAX_CACHE_ENTRIES) {
        const oldestKey = this.queryCache.keys().next().value
        this.queryCache.delete(oldestKey)
      }
      this.queryCache.set(normalizedCacheKey, { results: finalResults, cachedAt: Date.now() })
    }

    return finalResults
  }
}

export default AdvancedRagService
