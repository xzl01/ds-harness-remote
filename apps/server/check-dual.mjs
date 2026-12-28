// Node 22.4+. Probe a deployed stack without an account or a paired device.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { isIPv4 } from 'node:net'

const friends = process.argv.includes('--friends')
if (friends && !isIPv4(process.env.DSH_PUBLIC_IP || '')) throw new Error('Set DSH_PUBLIC_IP to the public IPv4 address')
const port = Number(process.env.DSH_HTTPS_PORT || '443')
if (friends && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error('Invalid DSH_HTTPS_PORT')
const origin = new URL(friends
  ? `https://${process.env.DSH_PUBLIC_IP}:${port}`
  : process.env.DSH_SERVER_PUBLIC_URL || 'http://localhost:8080')
let token = friends ? process.env.DSH_GO_PERSONAL_TOKEN : process.env.DSH_GO_RELAY_TOKEN
let id = friends ? process.env.DSH_GO_PERSONAL_ID : undefined
if (!friends && !token?.trim()) throw new Error('Set DSH_GO_RELAY_TOKEN')
if (friends && (id || token) && (!/^[a-f0-9-]{36}$/.test(id ?? '') || !token?.trim())) {
  throw new Error('For an authenticated check, set both DSH_GO_PERSONAL_ID and DSH_GO_PERSONAL_TOKEN')
}
const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
if (origin.protocol !== 'https:' && !(local && origin.protocol === 'http:')) {
  throw new Error('Use HTTPS or loopback HTTP for this check')
}
if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
  throw new Error('DSH_SERVER_PUBLIC_URL must be a bare origin')
}

async function get(path) {
  const response = await fetch(new URL(path, origin), {
    redirect: 'error', signal: AbortSignal.timeout(10000), headers: { Origin: origin.origin },
  })
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`)
  return response.json()
}

async function probe(path, message, expected) {
  const url = new URL(path, origin)
  url.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:'
  const socket = new WebSocket(url)
  const signal = AbortSignal.timeout(10000)
  try {
    await once(socket, 'open', { signal })
    if (message) {
      const reply = once(socket, 'message', { signal })
      socket.send(JSON.stringify(message))
      const [event] = await reply
      const result = JSON.parse(event.data)
      if (result.type !== 'error' || result.code !== expected) {
        throw new Error(`Gateway did not return ${expected}. Check relay authentication.`)
      }
    }
  } finally {
    socket.close()
  }
}

if ((await get('/healthz')).status !== 'ok') throw new Error('Remote health check failed')
const discovery = await get('/api/v1/auth/oauth/providers')
if (!Array.isArray(discovery.items) || discovery.items.length) throw new Error('Unexpected Remote discovery')
await probe('/ws/v1/connect')
console.log('Remote HTTP, discovery and WebSocket OK')

const health = await get('/relay/healthz')
if (!health.ok || health.protocol !== 'dsh-go-relay/1') throw new Error('Unexpected Gateway Relay protocol')
if (friends !== (health.mode === 'personal')) throw new Error('Unexpected relay mode. Check --friends and the Compose overlay.')
async function checkPrivateManagement(session) {
  for (const [method, path] of [
    ['GET', '/'], ['GET', '/app/admin'], ['GET', '/app/login'], ['GET', '/app/remote'],
    ['GET', '/api/v1/admin/accounts'], ['POST', '/api/v1/admin/accounts'],
    ['PATCH', '/api/v1/admin/roles'], ['DELETE', '/api/v1/admin/devices/check'],
    ['POST', '/api/v1/account/relay'], ['POST', '/api/v1/account/password'],
  ]) {
    const response = await fetch(new URL(path, origin), {
      method, redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: session ? { Authorization: 'Bearer ' + session } : {},
    })
    await response.body?.cancel()
    if (response.status !== 404) throw new Error(`${method} ${path} must be private, got HTTP ${response.status}`)
  }
  console.log('Public web UI and management APIs blocked')
}

// Only the disposable Actions stack may issue credentials during a smoke test.
if (process.argv.includes('--ci')) {
  if (!friends || origin.hostname !== '127.0.0.1' || process.env.GITHUB_ACTIONS !== 'true'
      || process.env.COMPOSE_PROJECT_NAME !== 'dsh-ci'
      || process.env.DSH_SERVER_ACCOUNT !== 'ci@example.test') throw new Error('Expected disposable CI stack')
  const response = await fetch(new URL('/api/v1/auth/login', origin), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Origin: origin.origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: process.env.DSH_SERVER_ACCOUNT, password: process.env.DSH_SERVER_PASSWORD }),
  })
  if (!response.ok || response.headers.has('set-cookie')) throw new Error('Expected bearer-only login')
  const { token: session } = await response.json()
  if (!session) throw new Error('Missing account token')
  await checkPrivateManagement(session)
  const cli = action => JSON.parse(execFileSync('bash', ['dshctl', 'relay', action], {
    cwd: new URL('.', import.meta.url), encoding: 'utf8', timeout: 30000,
  }))
  const issued = cli('create')
  const shown = cli('show')
  if (issued.token !== shown.token || issued.url !== shown.url || !issued.url.startsWith(origin.origin + '/relay/')) {
    throw new Error('Personal relay configuration mismatch')
  }
  id = issued.url.split('/').at(-1)
  token = issued.token
  if (!/^[a-f0-9-]{36}$/.test(id) || !token) throw new Error('Missing CI relay credentials')
} else if (friends) {
  await checkPrivateManagement()
}
if (friends && !id) {
  console.log('Personal Gateway Relay control channel OK. No individual credentials supplied, skipping personal dial.')
  process.exit(0)
}
// A random unregistered destination distinguishes a valid token from an open relay.
const target = randomBytes(32).toString('base64url')
const path = `/relay${id ? '/' + id : ''}/v1/dial?id=${target}`
const dial = { type: 'dial', v: 1, target }
await probe(path, dial, 'unauthorized')
await probe(path, { ...dial, auth: token }, 'host-offline')
console.log('Gateway Relay HTTP, WebSocket and token enforcement OK')
