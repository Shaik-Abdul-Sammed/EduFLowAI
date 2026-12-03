import http from 'node:http'
import { createApp } from '../../src/app.js'
import { getDefaultSecurityStore } from '../../src/services/RedisSecurityStore.js'

const port = parseInt(process.env.WORKER_PORT || '0', 10)
const fakeDb = {
  query: async () => ({ rows: [] }),
}

async function boot() {
  const store = getDefaultSecurityStore()
  if (process.env.REDIS_SECURITY_URL) {
    await store.ensureConnected(3000)
  }
  const app = createApp({ db: fakeDb })
  const server = http.createServer(app)
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  const actualPort = server.address().port
  process.stdout.write(JSON.stringify({ event: 'READY', port: actualPort, pid: process.pid }) + '\n')

  process.on('SIGTERM', async () => {
    await store.close()
    server.close(() => process.exit(0))
  })
}

boot().catch((err) => {
  console.error('Worker boot error:', err)
  process.exit(1)
})
