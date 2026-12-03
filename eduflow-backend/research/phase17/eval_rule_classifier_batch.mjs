import readline from 'node:readline'
import { performance } from 'node:perf_hooks'
import { IntentClassifier } from '../../src/services/ai/IntentClassifier.js'

const rl = readline.createInterface({ input: process.stdin })
let buf = ''
rl.on('line', (line) => { buf += line })
rl.on('close', () => {
  const queries = JSON.parse(buf)
  const results = queries.map((q) => {
    const t0 = performance.now()
    const res = IntentClassifier.classify(q)
    const ms = Number((performance.now() - t0).toFixed(4))
    return {
      pred: res.targetDomain,
      confidence: res.confidence,
      abstained: Boolean(res.abstained),
      isOutOfDomain: Boolean(res.isOutOfDomain),
      isPromptInjection: Boolean(res.isPromptInjection),
      isAmbiguous: Boolean(res.isAmbiguous),
      ms,
    }
  })
  process.stdout.write(JSON.stringify(results))
})
