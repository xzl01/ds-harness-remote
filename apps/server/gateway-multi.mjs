// Mounted in the pinned DSH Go Gateway Relay container. Each route has its
// own upstream hub, host registry, one-use tickets and concurrent stream cap.
import { createServer } from 'node:http'
import { createConnection } from 'node:net'
import { createInterface } from 'node:readline'
import { createRelayServer } from './src/server.js'
import { PROTOCOL } from './src/crypto.js'
import { parseIceConfig } from './src/ice.js'

const ice = parseIceConfig(process.env, { strict: true })
const limit = Number(process.env.MAX_STREAMS_PER_ACCOUNT ?? 32)
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1024) throw new Error('Invalid MAX_STREAMS_PER_ACCOUNT')
const routes = new Map()
let ready = false

function sync(entries) {
  const next = new Map(entries.map(({ id, token }) => {
    if (!/^[a-f0-9-]{36}$/.test(id) || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Invalid relay route')
    return [id, token]
  }))
  for (const [id, route] of routes) {
    if (route.token === next.get(id)) continue
    routes.delete(id)
    route.relay.close()
    for (const socket of route.sockets) socket.destroy()
  }
  for (const [id, token] of next) {
    if (routes.has(id)) continue
    const relay = createRelayServer({
      ...ice, relayToken: token, basePath: '/relay/' + id,
      maxTotalStreams: limit, maxStreamsPerHost: limit,
    })
    routes.set(id, { relay, token, sockets: new Set() })
  }
}

// The private socket sends full snapshots after durable changes. Drop all
// sessions on control loss, including when Remote stops sending heartbeats.
function subscribe() {
  const control = createConnection(process.env.DSH_GO_RELAY_SOCKET)
  const lines = createInterface({ input: control })
  control.setTimeout(12000, () => control.destroy())
  lines.on('line', line => {
    if (!line || control.destroyed) return
    try {
      sync(JSON.parse(line))
      ready = true
    } catch { control.destroy() }
  })
  lines.on('error', () => control.destroy())
  control.on('error', () => control.destroy())
  control.once('close', () => {
    ready = false
    sync([])
    setTimeout(subscribe, 1000)
  })
}

const server = createServer({ headersTimeout: 10000 }, (req, res) => {
  if (req.method !== 'GET' || req.url !== '/relay/healthz') {
    res.writeHead(404).end()
    return
  }
  res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify({ ok: ready, protocol: PROTOCOL, mode: 'personal' }))
})
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy())
  const match = /^\/relay\/([a-f0-9-]{36})\/v1\/(host|dial|attach)(?:\?|$)/.exec(req.url)
  const route = ready && match && routes.get(match[1])
  if (!route || route.sockets.size >= 3 * limit + 16) {
    socket.end(route ? 'HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n'
      : 'HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
    return
  }
  route.sockets.add(socket)
  socket.once('close', () => route.sockets.delete(socket))
  route.relay.server.emit('upgrade', req, socket, head)
})
subscribe()
server.listen(8787, '0.0.0.0')
