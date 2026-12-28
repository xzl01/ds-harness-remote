import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Card, Drawer, Empty, Form, Input, Modal, Popconfirm, Space, Table, Tag, Typography } from 'antd'
import { ArrowLeftOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons'
import { confirmAction } from './confirmAction'
import { api, RequestError, type Account, type Device } from './api'

type ManagedDevice = Pick<Device, 'deviceId' | 'name' | 'role' | 'platform' | 'online' | 'lastSeenAt'>
type Member = Account & { disabled: boolean; devices: ManagedDevice[] }
type PasswordAction = { mode: 'create' } | { mode: 'reset' | 'self'; account: string }
type PasswordFields = { email: string; currentPassword: string; password: string; confirm: string }
const { Title, Text, Paragraph } = Typography
const online = (member: Member) => member.devices.filter(d => d.online).length
const errorMessage = (error: unknown) => error instanceof Error ? error.message : '请求失败，请稍后重试。'

export function PasswordDialog(props: PasswordAction & { onClose: () => void; onSuccess: () => void }) {
  const [form] = Form.useForm<PasswordFields>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const title = { create: '创建账号', reset: '重置密码', self: '修改密码' }[props.mode]
  async function submit({ email, currentPassword, password }: PasswordFields) {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      if (props.mode === 'create') await api('/admin/accounts', { email, password, currentPassword })
      else if (props.mode === 'reset') await api('/admin/accounts', { email: props.account, password, currentPassword }, 'PATCH')
      else await api('/account/password', { currentPassword, password })
      form.resetFields()
      props.onSuccess()
    } catch (err) { setError(errorMessage(err)) }
    finally { setSaving(false) }
  }
  return <Modal open title={title} okText={title} confirmLoading={saving} onOk={form.submit}
    onCancel={() => { if (!saving) props.onClose() }} cancelButtonProps={{ disabled: saving }}>
    <Form layout="vertical" requiredMark={false} form={form} onFinish={submit}>
      {props.mode === 'create'
        ? <Form.Item name="email" label="账号邮箱" rules={[{ required: true, type: 'email', max: 254, message: '请输入有效邮箱' }]}>
            <Input autoComplete="off" placeholder="name@example.com" />
          </Form.Item>
        : <><Paragraph strong className="selfhost-account">{props.account}</Paragraph>
            <Paragraph type="secondary">保存后，该账号的所有设备和浏览器都需要重新登录。该账号的个人中继配置将失效，Remote 扫码设备需要重新配对。</Paragraph></>}
      <Form.Item name="currentPassword" label="你的当前密码" rules={[{ required: true, message: '请输入当前密码' }]}>
        <Input.Password autoComplete="current-password" />
      </Form.Item>
      <Form.Item name="password" label={props.mode === 'create' ? '初始密码' : '新密码'}
        rules={[{ required: true, min: 12, max: 1024, whitespace: true, message: '请输入 12 至 1024 个字符' }]}>
        <Input.Password autoComplete="new-password" placeholder="至少 12 个字符" />
      </Form.Item>
      <Form.Item name="confirm" label="确认密码" dependencies={['password']} rules={[
        { required: true, message: '请再次输入密码' },
        ({ getFieldValue }) => ({ validator: (_, value) => value === getFieldValue('password')
          ? Promise.resolve() : Promise.reject(new Error('两次输入的密码不一致')) }),
      ]}>
        <Input.Password autoComplete="new-password" onPressEnter={form.submit} />
      </Form.Item>
      {error && <Alert type="error" message={error} showIcon />}
    </Form>
  </Modal>
}

export function AdminPage({ owner, onSignedOut }: { owner: boolean; onSignedOut: () => void }) {
  const [members, setMembers] = useState<Member[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string>()
  const [dialog, setDialog] = useState<PasswordAction>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const current = members.find(m => m.account === selected)
  const filtered = members.filter(m => m.account.toLowerCase().includes(query.trim().toLowerCase()))
  const refresh = useCallback(async (mutation?: () => Promise<unknown>, message = '') => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (mutation) await mutation()
      setNotice(message)
      setMembers((await api<{ items: Member[] }>('/admin/accounts')).items)
    } catch (err) {
      if (err instanceof RequestError && (err.status === 401 || (!mutation && err.status === 403))) onSignedOut()
      else setError(errorMessage(err))
    } finally { setBusy(false) }
  }, [onSignedOut])
  useEffect(() => { void refresh() }, [refresh])
  const feedback = error ? <Alert className="selfhost-error" type="error" showIcon message={error} />
    : notice && <Alert className="selfhost-error" type="success" showIcon message={notice} closable onClose={() => setNotice('')} />
  return <>
    <header className="workspace-page-header">
      <div><Title level={2}>管理后台</Title>
        <Paragraph>{members.length} 个账号 · {members.filter(m => m.disabled).length} 个已停用 · {members.reduce((sum, m) => sum + online(m), 0)} 台设备在线</Paragraph>
      </div>
      <Space wrap>
        <Button href="/app/remote" icon={<ArrowLeftOutlined />}>我的设备</Button>
        <Button icon={<ReloadOutlined />} loading={busy} onClick={() => void refresh()}>刷新</Button>
        <Button type="primary" icon={<PlusOutlined />} disabled={busy} onClick={() => setDialog({ mode: 'create' })}>创建账号</Button>
      </Space>
    </header>
    {!current && feedback}
    <Card className="page-card" title="账号管理" extra={<Input prefix={<SearchOutlined />} aria-label="搜索账号"
      placeholder="搜索账号" allowClear value={query} onChange={e => setQuery(e.target.value)} />}>
      <Table<Member> className="admin-table" rowKey="account" dataSource={filtered} loading={busy} scroll={{ x: 'max-content' }}
        pagination={{ pageSize: 15, hideOnSinglePage: true, showSizeChanger: false }} columns={[
          { title: '账号', dataIndex: 'account', render: name => <Text strong className="admin-name">{name}</Text> },
          { title: '角色', render: (_, m) => m.isOwner ? <Tag color="purple">部署者</Tag> : m.isAdmin ? <Tag color="blue">管理员</Tag> : '普通用户' },
          { title: '状态', render: (_, m) => m.disabled ? <Tag>已停用</Tag> : <Tag color="green">正常</Tag> },
          { title: '在线 / 设备总数', render: (_, m) => <><span className="admin-online-label">在线 </span>{online(m)} / {m.devices.length}</> },
          { title: '操作', render: (_, m) => <Space size={4}>
            <Button size="small" type="link" onClick={() => { setNotice(''); setSelected(m.account) }}>查看设备</Button>
            {owner && !m.isOwner && !m.disabled && <Popconfirm
              title={(m.isAdmin ? '收回' : '授予') + m.account + ' 的管理员权限？'}
              description="对方需要重新登录。管理员可管理普通账号及设备，不会获得其他主机的连接权限。"
              okText="确认" cancelText="取消"
              onConfirm={() => refresh(() => confirmAction('/admin/roles', { email: m.account, admin: !m.isAdmin }, 'PATCH'),
                m.isAdmin ? '已收回管理员权限' : '已授予管理员权限')}>
              <Button size="small" type="link" disabled={busy}>{m.isAdmin ? '收回管理权限' : '设为管理员'}</Button>
            </Popconfirm>}
            {!m.isAdmin && <>
              <Button size="small" type="link" disabled={busy} onClick={() => setDialog({ mode: 'reset', account: m.account })}>重置密码</Button>
              <Popconfirm title={(m.disabled ? '启用 ' : '停用 ') + m.account + '？'}
                description={m.disabled ? '用户可重新登录，旧凭据仍然失效。' : '服务器将断开控制连接和个人中继，原凭据失效。'}
                okText={m.disabled ? '启用' : '停用'} okButtonProps={{ danger: !m.disabled }}
                onConfirm={() => refresh(() => confirmAction('/admin/accounts', { email: m.account, disabled: !m.disabled }, 'PATCH'),
                  m.disabled ? '账号已启用' : '账号已停用')}>
                <Button type="link" size="small" danger={!m.disabled} disabled={busy}>{m.disabled ? '启用' : '停用'}</Button>
              </Popconfirm>
            </>}
          </Space> },
        ]} />
    </Card>
    {dialog && <PasswordDialog {...dialog} onClose={() => setDialog(undefined)} onSuccess={() => {
      setDialog(undefined)
      void refresh(undefined, dialog.mode === 'create' ? '账号已创建' : '密码已重置')
    }} />}
    <Drawer open={!!current} title="账号设备" onClose={() => setSelected(undefined)} width={480}>
      <Paragraph strong className="selfhost-account">{current?.account}</Paragraph>
      {current && feedback}
      {!current?.devices.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无设备" />}
      {current?.devices.map(d => <div className="admin-device" key={d.deviceId}>
        <div>
          <Text strong>{d.name}</Text>
          <Paragraph type="secondary">{d.role === 'host' ? 'Host' : '客户端'} · {d.platform} · {d.online ? '在线' : '离线'}</Paragraph>
          <Text type="secondary">最近在线 {d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString('zh-CN') : '暂无记录'}</Text>
          <div><Text type="secondary" code>{d.deviceId}</Text></div>
        </div>
        {!current.isAdmin && <Popconfirm title="撤销设备？" description="该设备的凭据将永久失效，原设备 ID 无法再次登记。" okText="撤销" okButtonProps={{ danger: true }}
          onConfirm={() => refresh(() => confirmAction('/admin/devices/' + encodeURIComponent(d.deviceId), undefined, 'DELETE'), '设备已撤销')}>
          <Button danger size="small" disabled={busy}>撤销</Button>
        </Popconfirm>}
      </div>)}
    </Drawer>
  </>
}
