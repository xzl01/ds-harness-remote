// Test from a client network before advertising the server to either DSH client.
// STUN Binding (RFC 8489). Never print mapped addresses or deployment secrets.
import { randomBytes } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { isIPv4 } from 'node:net'

const ip = process.env.DSH_PUBLIC_IP
const port = Number(process.env.DSH_STUN_PORT || 9443)
if (!isIPv4(ip) || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Set DSH_PUBLIC_IP to the STUN IPv4 address and DSH_STUN_PORT to its UDP port')
}

const socket = createSocket('udp4')
const request = Buffer.alloc(20)
request.writeUInt16BE(0x0001)
request.writeUInt32BE(0x2112a442, 4)
randomBytes(12).copy(request, 8)

function validBinding(data) {
  if (data.length < 20 || data.readUInt16BE(0) !== 0x0101 ||
      data.readUInt16BE(2) !== data.length - 20 ||
      !data.subarray(4, 20).equals(request.subarray(4))) return false
  let mapped = false
  let offset = 20
  while (offset < data.length) {
    if (offset + 4 > data.length) return false
    const type = data.readUInt16BE(offset)
    const size = data.readUInt16BE(offset + 2)
    offset += 4
    if (offset + size > data.length) return false
    if (type === 0x0020 && size === 8 && data[offset + 1] === 1 &&
        (data.readUInt16BE(offset + 2) ^ 0x2112) !== 0) mapped = true
    offset += Math.ceil(size / 4) * 4
  }
  return mapped && offset === data.length
}

let timer
try {
  await new Promise((resolve, reject) => {
    socket.on('error', reject)
    // Connected UDP restricts responses to the endpoint being tested.
    socket.on('message', data => { if (validBinding(data)) resolve() })
    const send = (attempt = 0) => {
      if (attempt === 3) return reject(new Error('No valid STUN reply. Check UDP ingress and the listener.'))
      socket.send(request, error => { if (error) reject(error) })
      timer = setTimeout(() => send(attempt + 1), 500 * 2 ** attempt)
    }
    socket.connect(port, ip, () => send())
  })
  console.log('STUN Binding OK. Verify the selected LAN or P2P path on the client.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  clearTimeout(timer)
  socket.close()
}
