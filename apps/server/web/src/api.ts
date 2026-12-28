export interface Account { account: string; isAdmin: boolean; isOwner?: boolean }
export interface Device {
  deviceId: string; identityKey: string; name: string; role: 'host' | 'client'; platform: string;
  clientVersion: string; harnessVersion?: string; online: boolean; lastSeenAt?: number;
}
export interface DeviceList { personalRelay?: boolean; items: Device[]; serverUrl: string; transport: string }
export class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}
export async function api<T>(path: string, body?: unknown, method?: 'GET' | 'POST' | 'DELETE' | 'PATCH'): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/v1${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10000),
    })
  } catch { throw new RequestError('连接失败，请重试。', 0) }
  const data = await response.json()
  if (!response.ok) {
    const messages: Record<string, string> = {
      REAUTH_FAILED: '当前密码错误，请重试。', ACCOUNT_EXISTS: '该邮箱已有账号或已关联设备。', ACCOUNT_NOT_FOUND: '账号不存在，请刷新后重试。',
      ADMIN_REQUIRED: '需要管理员权限。', ADMIN_PROTECTED: '请先由部署者收回该账号的管理员权限。', OWNER_REQUIRED: '只有部署者可修改管理员权限。',
      ACCOUNT_DISABLED: '请先启用账号。', RELAY_NOT_CONFIGURED: '中继配置已失效，请刷新。',
      INVALID_MESSAGE: '请检查输入的邮箱和密码。', AUTH_INVALID: '账号或密码错误，请重试。', ACCOUNT_AUTH_REQUIRED: '登录已过期，请重新登录。', RATE_LIMITED: '请求频繁，请稍后重试。', DEVICE_NOT_FOUND: '设备不存在，请刷新后重试。', DEVICE_REVOKED: '该设备已被撤销，请重新登录。' }
    throw new RequestError(messages[data.error?.code] ?? '请求失败，请稍后重试。', response.status)
  }
  return data as T
}
