import { spawn } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const script = fileURLToPath(new URL('../check-stun.mjs', import.meta.url))

it('requires a matching STUN Binding response with a mapped endpoint before reporting success', async () => {
  const server = createSocket('udp4')
  server.bind(0, '127.0.0.1')
  await once(server, 'listening')
  const requests: Buffer[] = []
  server.on('message', (request, sender) => {
    requests.push(request)
    const reply = Buffer.alloc(32)
    request.copy(reply)
    reply.writeUInt16BE(0x0101)
    reply.writeUInt16BE(12, 2)
    reply.writeUInt16BE(0x0020, 20)
    reply.writeUInt16BE(8, 22)
    reply[25] = 1
    reply.writeUInt16BE(sender.port ^ 0x2112, 26)
    reply.writeUInt32BE(0x7f000001 ^ 0x2112a442, 28)
    if (requests.length === 1) reply[12] ^= 1
    if (requests.length === 2) reply.writeUInt16BE(24, 22)
    server.send(reply, sender.port, sender.address)
  })
  const child = spawn(process.execPath, [script], {
    env: { DSH_PUBLIC_IP: '127.0.0.1', DSH_STUN_PORT: String(server.address().port) },
  })
  let output = ''
  child.stdout.on('data', bytes => { output += bytes })
  try {
    const [code] = await once(child, 'close')
    expect(code).toBe(0)
    expect(requests).toHaveLength(3)
    expect(requests[0]).toEqual(requests[2])
    expect(requests[0].readUInt16BE(0)).toBe(1)
    expect(requests[0].readUInt32BE(4)).toBe(0x2112a442)
    expect(output).toContain('STUN Binding OK')
    expect(output).not.toContain('127.0.0.1')
  } finally {
    if (child.exitCode === null) child.kill()
    server.close()
  }
}, 10000)
