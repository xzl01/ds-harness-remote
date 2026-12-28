// Run by dshctl inside the existing server container. No external HTTP target.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'

const help = `用法  ./dshctl [--as 邮箱] 命令
  list                       列出账号、权限和设备
  add 邮箱                   创建账号，输出随机初始密码
  reset 邮箱 --yes           重置普通账号密码，撤销设备授权和中继
  disable 邮箱 --yes         停用普通账号，撤销设备授权和中继
  enable 邮箱                启用普通账号
  grant 邮箱 | demote 邮箱    授予或收回管理员权限（仅部署者）
  revoke 设备ID --yes         撤销本人或普通账号的设备
  passwd --yes               修改本人密码，撤销设备授权和中继（仅 --as 非部署者）
  relay show                 显示本人中继地址和令牌
  relay create               创建本人中继，已有配置时只显示
  relay rotate --yes         替换本人中继，断开旧连接
  relay revoke --yes         撤销本人中继
默认以容器内的部署者身份运行。--as 使用指定账号并从标准输入读取密码。
输出为 JSON，密码和中继令牌请保密。管理命令受服务端限流，遇到 429 请稍后再试。`

const args = process.argv.slice(1)
const member = args[0] === '--as'
const email = member ? args.splice(0, 2)[1] : process.env.DSH_SERVER_ACCOUNT
const [cmd, target] = args
const users = ['add', 'reset', 'disable', 'enable', 'grant', 'demote', 'revoke']
const isRelay = cmd === 'relay' && ['show', 'create', 'rotate', 'revoke'].includes(target)
const destructive = ['disable', 'reset', 'revoke', 'passwd'].includes(cmd) ||
  (isRelay && ['rotate', 'revoke'].includes(target))
const count = (cmd === 'list' || cmd === 'passwd' ? 1 : 2) + Number(destructive)

if (!args.length || ['help', '-h', '--help'].includes(cmd)) {
  console.log(help)
  process.exit(member ? 2 : 0)
}
if (!email || args.length !== count || (destructive && args.at(-1) !== '--yes') ||
    !(isRelay || cmd === 'list' || (member && cmd === 'passwd') ||
      (users.includes(cmd) && target && !target.startsWith('-'))) ||
    (cmd === 'revoke' && !/^[a-zA-Z0-9-]{26,36}$/.test(target))) {
  console.error(help)
  process.exit(2)
}

const [currentPassword, password, repeat] = member
  ? readFileSync(0, 'utf8').split('\n') : [process.env.DSH_SERVER_PASSWORD]
if (!currentPassword || (cmd === 'passwd' && (!password || password !== repeat))) {
  console.error('未读取到密码或两次新密码不一致。')
  process.exit(2)
}

const port = Number(process.env.DSH_SERVER_PORT)
if (!Number.isInteger(port) || port < 1 || port > 65535 ||
    process.env.DSH_SERVER_HOST !== '127.0.0.1') {
  console.error('仅支持在监听 127.0.0.1 的 friends 服务容器内运行。')
  process.exit(2)
}
let session
async function api(path, method = 'GET', data) {
  const res = await fetch('http://127.0.0.1:' + port + '/api/v1/' + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {
      'Content-Type': 'application/json', 'X-Forwarded-For': '127.0.0.1',
      ...(session ? { Authorization: 'Bearer ' + session } : {}),
    },
    body: JSON.stringify(data),
  })
  const result = await res.json()
  if (!res.ok) throw Object.assign(new Error('API'), { status: res.status, code: result.error?.code })
  return result
}

async function manage() {
  const accounts = 'admin/accounts'
  const relay = 'account/relay'
  const change = (path, method, data) => api(path, method, { ...data, currentPassword })
  switch (cmd) {
    case 'list': return api(accounts)
    case 'add':
    case 'reset': {
      const generated = randomBytes(24).toString('base64url')
      await change(accounts, cmd === 'add' ? 'POST' : 'PATCH', { email: target, password: generated })
      return { email: target, password: generated }
    }
    case 'disable':
    case 'enable': return change(accounts, 'PATCH', { email: target, disabled: cmd === 'disable' })
    case 'grant':
    case 'demote': return change('admin/roles', 'PATCH', { email: target, admin: cmd === 'grant' })
    case 'passwd': return change('account/password', 'POST', { password })
    case 'revoke': {
      const { items } = await api('account/devices')
      if (items.some(device => device.deviceId === target)) return api('account/devices/' + target, 'DELETE')
      return change('admin/devices/' + target, 'DELETE')
    }
    case 'relay':
      if (target === 'revoke') return change(relay, 'DELETE')
      if (target !== 'rotate') {
        try {
          return await change(relay, 'POST', { action: 'show' })
        } catch (error) {
          if (target !== 'create' || error.code !== 'RELAY_NOT_CONFIGURED') throw error
        }
      }
      return change(relay, 'POST', { action: 'issue' })
  }
}

try {
  session = (await api('auth/login', 'POST', { email, password: currentPassword })).token
  if (!session) throw new Error('Missing session')
  console.log(JSON.stringify(await manage(), null, 2))
} catch (error) {
  console.error(error.status && /^[A-Z_]+$/.test(error.code)
    ? 'HTTP ' + error.status + ' ' + error.code : '管理请求失败，请检查服务状态。')
  process.exitCode = 1
} finally {
  if (session) await api('auth/logout', 'POST').catch(() => console.error('会话注销失败，请检查服务。'))
}
