import { createHmac } from 'node:crypto'
import { existsSync, lstatSync, unlinkSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import type { Store } from './store.js'

// Only Remote and the relay mount this Unix socket. No account names, password
// verifiers, device identities or master key are sent to the Gateway process.
export function relayControl(store: Store, config: { key: string; socket: string }) {
  if (!/^[a-f0-9]{64}$/i.test(config.key)) throw new Error('DSH_GO_RELAY_MASTER_KEY must be 32 random bytes in hex')
  const key = Buffer.from(config.key, 'hex')
  const token = (id: string) => createHmac('sha256', key).update('dsh-go-relay/v1/' + id).digest('base64url')
  const peers = new Set<Socket>()
  const snapshot = () => JSON.stringify(store.relayRoutes().map(({ id }) => ({ id, token: token(id) }))) + '\n'
  function send(peer: Socket, frame: string) {
    if (peer.writableLength || peer.destroyed) peer.destroy()
    else peer.write(frame)
  }
  const listener = createServer(peer => {
    peers.add(peer)
    peer.on('error', () => peer.destroy())
    peer.once('close', () => peers.delete(peer))
    send(peer, snapshot())
  })
  if (existsSync(config.socket)) {
    if (!lstatSync(config.socket).isSocket()) throw new Error('Invalid relay control socket')
    unlinkSync(config.socket)
  }
  listener.listen(config.socket)
  store.onRelayChange = () => {
    const frame = snapshot()
    for (const peer of peers) send(peer, frame)
  }
  const heartbeat = setInterval(() => {
    for (const peer of peers) send(peer, '\n')
  }, 3000)
  heartbeat.unref()
  return {
    token,
    close() {
      clearInterval(heartbeat)
      for (const peer of peers) peer.destroy()
      listener.close()
    },
  }
}
