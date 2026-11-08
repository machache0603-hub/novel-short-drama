import { useEffect, useRef, useState } from 'react'
import { createHostedAccount, fetchBrowserHost, hostedAccountAction } from '../../../../../api/browserHost'
import type { BrowserHostStatus, HostAction } from '../../../../../api/browserHost'

const explain = (e: unknown) => e instanceof Error ? e.message : '云端账号操作失败，请重试'
export function useHostedPool(onChanged: () => void) {
  const [status, setStatus] = useState<BrowserHostStatus | null>(null)
  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [remote, setRemote] = useState<{ id: string; name: string; sessionId: string } | null>(null)
  const alive = useRef(true), pending = useRef(false), createID = useRef('')
  useEffect(() => {
    alive.current = true
    const controller = new AbortController()
    let loading = false
    const refresh = async () => {
      if (loading || document.hidden) return
      loading = true
      try { const value = await fetchBrowserHost(controller.signal); if (alive.current) setStatus(value) }
      catch { if (alive.current && !controller.signal.aborted) setStatus(null) }
      finally { loading = false }
    }
    void refresh()
    const timer = window.setInterval(refresh, 10000)
    return () => { alive.current = false; controller.abort(); window.clearInterval(timer) }
  }, [])
  async function run(fn: () => Promise<void>) {
    if (pending.current) return
    pending.current = true; setBusy(true); setError('')
    try { await fn(); if (alive.current) { const value = await fetchBrowserHost(); if (alive.current) { setStatus(value); onChanged() } } }
    catch (e) { if (alive.current) { setError(explain(e)); onChanged() } }
    finally { pending.current = false; if (alive.current) setBusy(false) }
  }
  const open = (id: string, title: string) => run(async () => {
    const value = await hostedAccountAction(id, 'open')
    if (!value.sessionId) throw new Error('管理窗口初始化失败，请重新打开。')
    if (alive.current) setRemote({ id, name: title, sessionId: value.sessionId })
    else await hostedAccountAction(id, 'close', value.sessionId).catch(() => {})
  })
  const create = () => run(async () => {
    if (!createID.current) createID.current = crypto.randomUUID()
    const account = await createHostedAccount(name.trim(), createID.current)
    createID.current = ''
    if (alive.current) { setAdding(false); setName('') }
    const value = await hostedAccountAction(account.id, 'open')
    if (!value.sessionId) throw new Error('管理窗口初始化失败，请重新打开。')
    if (alive.current) setRemote({ id: account.id, name: name.trim(), sessionId: value.sessionId })
    else await hostedAccountAction(account.id, 'close', value.sessionId).catch(() => {})
  })
  const action = (id: string, kind: HostAction) => run(async () => { await hostedAccountAction(id, kind) })
  return {
    status, adding, name, busy, error, remote, open, create, action,
    serviceLabel: !status ? '正在检查云端浏览器服务…' : !status.enabled ? '服务器托管尚未配置；个人账号连接仍可独立使用。' : !status.ready ? '云端浏览器服务暂时离线；个人账号连接不受影响。' : '云端浏览器服务已就绪 · 同时运行 1 个浏览器，账号按队列轮换',
    accountStates: Object.fromEntries((status?.profiles ?? []).map(p => [p.id, p.error ? '浏览器启动异常，可重新打开登录窗口检查' : p.state === 'running' ? '浏览器运行中' : p.state === 'starting' ? '浏览器启动中' : '浏览器休眠，任务到来时自动启动'])),
    beginAdd: () => { createID.current = ''; setName('云端豆包账号'); setAdding(true); setError('') },
    cancelAdd: () => setAdding(false), changeName: (value: string) => setName(value),
    closeRemote: () => { setRemote(null); onChanged() },
  }
}
