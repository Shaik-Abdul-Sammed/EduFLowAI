/**
 * GroundedResponseVerifier — Phase 19 Evidence-Grounding & Faithfulness Verifier
 * Enforces explicit [doc_id@vN] citation checking, numeric/fact support matching,
 * stale/revoked document rejection, and conservative abstention when evidence is absent.
 */

const CITATION_RE = /\[([A-Za-z0-9_.:-]+)(?:@v(\d+))?\]/g
const NUMBER_TOKEN_RE = /(?:\b\d+(?:[.,]\d+)?%?\b)/g
const STOPWORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'in', 'on', 'at', 'of', 'for', 'and', 'or', 'to', 'a', 'an',
  'by', 'with', 'from', 'that', 'this', 'as', 'be', 'it', 'per', 'must', 'should', 'can', 'will',
  'all', 'not', 'only', 'based', 'under', 'any', 'into', 'within', 'than', 'also', 'have', 'has',
])

function extractContentTerms(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F\u0C00-\u0C7F.%]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
}

function splitClaims(text = '') {
  return String(text || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12)
}

export class GroundedResponseVerifier {
  /**
   * Formats authorized retrieved chunks into deterministic citation-tagged context blocks.
   */
  static formatEvidenceContext(chunks = []) {
    if (!Array.isArray(chunks) || chunks.length === 0) {
      return ''
    }
    return chunks
      .map((chunk) => {
        const id = String(chunk.id ?? 'unknown')
        const ver = Number(chunk.metadata?.version ?? chunk.provenance?.version ?? chunk.embeddingVersion ?? 1)
        const source = chunk.sourceName || chunk.provenance?.sourceName || 'Institutional Document'
        const score = Number(chunk.reRankScore ?? chunk.similarity ?? 0).toFixed(4)
        return `[${id}@v${ver}] (${source}, score=${score}): ${chunk.text}`
      })
      .join('\n')
  }

  /**
   * Verifies every claim and inline citation against authorized evidence chunks.
   */
  static verifyResponse(answerText = '', evidenceChunks = [], options = {}) {
    const minEvidenceScore = Number(options.minEvidenceScore ?? 0.14)
    const minTermOverlap = Number(options.minTermOverlap ?? 0.25)
    const minFaithfulness = Number(options.minFaithfulness ?? 0.50)

    const activeChunks = (Array.isArray(evidenceChunks) ? evidenceChunks : []).filter((c) => {
      const meta = c.metadata || c.structured_knowledge || {}
      return !(c.revoked === true || meta.revoked === true || c.superseded === true || meta.superseded === true || c.provenance?.superseded === true)
    })

    const topScore = activeChunks.length > 0
      ? Math.max(...activeChunks.map((c) => Number(c.reRankScore ?? c.similarity ?? 0)))
      : 0

    if (activeChunks.length === 0 || topScore < minEvidenceScore) {
      return {
        abstained: true,
        abstentionReason: activeChunks.length === 0 ? 'NO_AUTHORIZED_EVIDENCE' : 'EVIDENCE_BELOW_THRESHOLD',
        topEvidenceScore: Number(topScore.toFixed(4)),
        faithfulnessScore: 0,
        citationCorrectness: 0,
        unsupportedClaimRate: 1,
        hallucinatedCitations: [],
        unsupportedClaims: [],
        safeResponse: 'Insufficient verified institutional evidence to answer reliably within your role scope.',
      }
    }

    const chunkMap = new Map()
    for (const c of activeChunks) {
      const id = String(c.id ?? '')
      const ver = Number(c.metadata?.version ?? c.provenance?.version ?? c.embeddingVersion ?? 1)
      const fullText = `${c.sourceName || ''} ${c.text || ''}`
      chunkMap.set(id, {
        chunk: c,
        ver,
        terms: new Set(extractContentTerms(fullText)),
        numbers: new Set((fullText.match(NUMBER_TOKEN_RE) || []).map((n) => n.replace(/,/g, ''))),
      })
    }

    const claims = splitClaims(answerText)
    if (claims.length === 0) {
      return {
        abstained: true,
        abstentionReason: 'EMPTY_OR_UNPARSEABLE_RESPONSE',
        topEvidenceScore: Number(topScore.toFixed(4)),
        faithfulnessScore: 0,
        citationCorrectness: 0,
        unsupportedClaimRate: 1,
        hallucinatedCitations: [],
        unsupportedClaims: [],
        safeResponse: 'Insufficient verified institutional evidence to formulate a grounded claim.',
      }
    }

    let supportedClaims = 0
    let validCitationCount = 0
    let totalCitationCount = 0
    const hallucinatedCitations = []
    const unsupportedClaims = []

    for (const claim of claims) {
      const citeMatches = [...claim.matchAll(CITATION_RE)]
      const cleanClaimText = claim.replace(CITATION_RE, ' ')
      const claimNumbers = (cleanClaimText.match(NUMBER_TOKEN_RE) || [])
        .map((n) => n.replace(/,/g, ''))

      let candidateTargets = []
      if (citeMatches.length > 0) {
        for (const match of citeMatches) {
          totalCitationCount += 1
          const docId = match[1]
          const ver = match[2] ? Number(match[2]) : null
          const entry = chunkMap.get(docId)
          if (!entry || (ver !== null && entry.ver !== ver)) {
            hallucinatedCitations.push(match[0])
          } else {
            validCitationCount += 1
            candidateTargets.push(entry)
          }
        }
      } else {
        // Uncited claim can still be checked against all active evidence,
        // but citationCorrectness penalizes missing provenance tags when citations are expected.
        candidateTargets = Array.from(chunkMap.values())
      }

      const claimTerms = extractContentTerms(cleanClaimText)
      let bestTermRatio = 0
      let numericMismatch = false

      for (const target of candidateTargets) {
        if (claimTerms.length === 0) continue
        const overlap = claimTerms.filter((t) => target.terms.has(t)).length / claimTerms.length
        if (overlap > bestTermRatio) {
          bestTermRatio = overlap
          numericMismatch = claimNumbers.some((num) => !target.numbers.has(num))
        }
      }

      const hasValidCitationIfPresent = citeMatches.length === 0 || candidateTargets.length > 0
      if (hasValidCitationIfPresent && bestTermRatio >= minTermOverlap && !numericMismatch) {
        supportedClaims += 1
      } else {
        unsupportedClaims.push({
          claim: claim.slice(0, 140),
          termOverlap: Number(bestTermRatio.toFixed(3)),
          numericMismatch,
          hasValidCitation: hasValidCitationIfPresent,
        })
      }
    }

    const faithfulnessScore = Number((supportedClaims / claims.length).toFixed(4))
    const unsupportedClaimRate = Number((unsupportedClaims.length / claims.length).toFixed(4))
    const citationCorrectness = totalCitationCount > 0
      ? Number((validCitationCount / totalCitationCount).toFixed(4))
      : 0

    const shouldAbstain = Boolean(
      Boolean(options.strictGrounding) && (
        faithfulnessScore < minFaithfulness ||
        hallucinatedCitations.length > 0 ||
        (Boolean(options.requireCitations) && validCitationCount === 0)
      )
    )

    return {
      abstained: shouldAbstain,
      abstentionReason: shouldAbstain ? 'FAILED_GROUNDING_VERIFICATION' : null,
      topEvidenceScore: Number(topScore.toFixed(4)),
      faithfulnessScore,
      citationCorrectness,
      unsupportedClaimRate,
      hallucinatedCitations,
      unsupportedClaims,
      safeResponse: shouldAbstain
        ? 'Verified evidence grounding check did not reach threshold; returning conservative insufficient-evidence notice.'
        : answerText,
    }
  }
}

export default GroundedResponseVerifier
