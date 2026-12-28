import { createRef } from 'react'
import { Input, Modal, type InputRef } from 'antd'
import { api } from './api'

// Read the password once at confirmation. No shared unlock window or mutation retries.
export async function confirmAction<T>(path: string, payload?: object, method: 'POST' | 'DELETE' | 'PATCH' = 'POST') {
  const ref = createRef<InputRef>()
  const currentPassword = await new Promise<string>((resolve, reject) => {
    Modal.confirm({
      title: '请验证你的当前密码',
      content: <Input.Password ref={ref} autoComplete="current-password" aria-label="当前密码" maxLength={1024} />,
      okText: '验证并继续', cancelText: '取消',
      onOk() { resolve(ref.current?.input?.value ?? '') },
      onCancel() { reject(new Error('操作已取消。')) },
    })
  })
  if (!currentPassword) throw new Error('请输入当前密码。')
  return api<T>(path, { ...payload, currentPassword }, method)
}
