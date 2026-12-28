import { useState } from 'react'
import { Alert, Button, Card, Input, Modal, Popconfirm, Space, Typography } from 'antd'
import { confirmAction } from './confirmAction'

type Credentials = { url: string; token: string }

export function PersonalRelay({ enabled, refresh }: { enabled: boolean; refresh: () => Promise<void> }) {
  const [credentials, setCredentials] = useState<Credentials>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(action: 'show' | 'issue' | 'revoke') {
    if (busy) return
    setBusy(true)
    setError('')
    setCredentials(undefined)
    try {
      if (action === 'revoke') await confirmAction('/account/relay', undefined, 'DELETE')
      else setCredentials(await confirmAction<Credentials>('/account/relay', { action }))
      if (action !== 'show') await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请刷新后重试。')
    } finally { setBusy(false) }
  }
  return <Card className="page-card selfhost-connection" title="DSH Go 个人中继">
    <Typography.Paragraph>仅供 DSH Go 桌面端的“自建中继”使用。使用 Remote 插件时，直接登录上方服务地址即可。</Typography.Paragraph>
    {error && <Alert type="error" message={error} showIcon />}
    <Space wrap>
      <Button type="primary" disabled={busy} onClick={() => run(enabled ? 'show' : 'issue')}>
        {enabled ? '查看中继配置' : '创建个人中继'}
      </Button>
      {enabled && <>
        <Popconfirm title="更换地址和令牌？" description="当前中继连接将断开，请在所有设备上更新配置。"
          okText="更换" cancelText="取消" onConfirm={() => run('issue')}>
          <Button disabled={busy}>更换配置</Button>
        </Popconfirm>
        <Popconfirm title="撤销个人中继？" description="原配置将失效。要解除设备配对，请在电脑端移除设备。"
          okText="撤销" cancelText="取消" onConfirm={() => run('revoke')}>
          <Button danger disabled={busy}>撤销</Button>
        </Popconfirm>
      </>}
    </Space>
    {credentials && <Modal open title="个人中继配置" footer={null} onCancel={() => setCredentials(undefined)}>
      <Typography.Paragraph>在电脑端“设备 → 自建中继”填写下面两项，再用手机扫描新配对码。请勿分享令牌或配对码。</Typography.Paragraph>
      <Typography.Paragraph strong>中继地址</Typography.Paragraph>
      <Typography.Paragraph copyable style={{ overflowWrap: 'anywhere' }}>{credentials.url}</Typography.Paragraph>
      <Typography.Paragraph strong>中继令牌</Typography.Paragraph>
      <Space.Compact block>
        <Input.Password readOnly aria-label="中继令牌" value={credentials.token} autoComplete="off" />
        <Typography.Text copyable={{ text: credentials.token }} style={{ padding: '5px 8px' }}>复制</Typography.Text>
      </Space.Compact>
    </Modal>}
  </Card>
}
