import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createRemoteServer } from '../src/server.js'

const source = readFileSync(new URL('../admin-cli.mjs', import.meta.url), 'utf8')
const owner = 'owner@example.test', password = 'example-owner-password'
const member = 'member@example.test'
let dir: string, port: string, app: ReturnType<typeof createRemoteServer>

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-cli-'))
  app = createRemoteServer({
    account: owner, password, dataFile: join(dir, 'state.json'), trustedProxyIps: ['127.0.0.1'],
    publicUrl: 'https://127.0.0.1:9443', relay: { key: 'a'.repeat(64), socket: join(dir, 'r.sock') },
    logLevel: 'error',
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  port = String((app.server.address() as { port: number }).port)
})
afterEach(async () => {
  await app.close()
  rmSync(dir, { force: true, recursive: true })
})

async function cli(args: string[], stdin = '', status = 0) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', source, '--', ...args], {
    env: {
      DSH_SERVER_HOST: '127.0.0.1', DSH_SERVER_PORT: port,
      DSH_SERVER_ACCOUNT: owner, DSH_SERVER_PASSWORD: password,
    },
  })
  let out = '', err = ''
  child.stdout.on('data', b => { out += b })
  child.stderr.on('data', b => { err += b })
  child.stdin.end(stdin)
  const [code] = await once(child, 'close')
  expect(code, err).toBe(status)
  expect(out + err).not.toContain(password)
  if (status) {
    expect(out).toBe('')
    return err
  }
  expect(err).toBe('')
  return JSON.parse(out)
}

it('keeps roles, password changes and account revocation under server authorization', async () => {
  const initial = (await cli(['add', member])).password
  const as = ['--as', member]
  expect(await cli([...as, 'list'], initial, 1)).toContain('ADMIN_REQUIRED')
  const secret = 'new-member-password'
  await cli([...as, 'passwd', '--yes'], [initial, secret, secret].join('\n'))
  await cli(['grant', member])
  expect((await cli([...as, 'list'], secret)).items[1].isAdmin).toBe(true)
  expect(await cli(['disable', member, '--yes'], '', 1)).toContain('ADMIN_PROTECTED')
  await cli(['demote', member])
  await cli(['disable', member, '--yes'])
  expect((await cli(['list'])).items[1].disabled).toBe(true)
}, 15000)

it('never rotates on a repeated create and isolates each member relay', async () => {
  const initial = (await cli(['add', member])).password
  const relay = ['--as', member, 'relay']
  const created = await cli([...relay, 'create'], initial)
  expect(created.url).toMatch(/^https:\/\/127\.0\.0\.1:9443\/relay\//)
  expect(await cli([...relay, 'create'], initial)).toEqual(created)
  expect(await cli(['relay', 'show'], '', 1)).toContain('RELAY_NOT_CONFIGURED')
  await cli([...relay, 'rotate'], initial, 2)
  expect(await cli([...relay, 'show'], initial)).toEqual(created)
  expect((await cli([...relay, 'rotate', '--yes'], initial)).token).not.toBe(created.token)
  await cli([...relay, 'revoke', '--yes'], initial)
  expect(await cli([...relay, 'show'], initial, 1)).toContain('RELAY_NOT_CONFIGURED')
}, 15000)
