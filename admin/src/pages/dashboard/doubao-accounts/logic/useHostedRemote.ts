import { useCallback, useEffect, useRef, useState } from 'react'
import type RFB from '@novnc/novnc'
import { hostedAccountAction, hostedDesktopURL } from '../../../../api/browserHost'
import { containRemoteCursor } from './remoteCursor'

export function useHostedRemote(id: string, sessionId: string, onClose: () => void) {
  const [message, setMessage] = useState('正在连接云端浏览器…')
  const [busy, setBusy] = useState(false)
  const connection = useRef<RFB | null>(null), epoch = useRef(0)
  const mountedSession = useRef<string | null>(null)
  const setScreenEl = useCallback((el: HTMLDivElement | null) => {
    const generation = ++epoch.current
    connection.current?.disconnect(); connection.current = null
    if (!el) return
    void import('@novnc/novnc').then(({ default: RFB }) => {
      if (generation !== epoch.current) return
      const rfb = new RFB(el, hostedDesktopURL(id), { shared: true, wsProtocols: ['binary', `mojian.${sessionId}`] })
      connection.current = rfb
      containRemoteCursor(rfb, el)
      rfb.scaleViewport = true; rfb.resizeSession = false; rfb.showDotCursor = true
      rfb.qualityLevel = 6; rfb.compressionLevel = 2
      rfb.addEventListener('connect', () => { if (generation === epoch.current) setMessage('已连接。请在下方豆包网页完成登录，完成后关闭此窗口并启用账号。') })
      rfb.addEventListener('disconnect', () => {
        if (connection.current === rfb) connection.current = null
        if (generation === epoch.current) setMessage('远程连接已断开，请关闭此窗口后重新打开。登录状态会保留。')
      })
      rfb.addEventListener('securityfailure', () => { if (generation === epoch.current) setMessage('远程连接未通过验证，请重新打开窗口。') })
    }).catch(() => { if (generation === epoch.current) setMessage('远程窗口加载失败，请关闭后重试。') })
  }, [id, sessionId])
  useEffect(() => {
    mountedSession.current = sessionId
    let active = true, inFlight = false
    const timer = window.setInterval(() => {
      if (inFlight) return
      inFlight = true
      void hostedAccountAction(id, 'keepalive', sessionId).catch(() => { if (active) { connection.current?.disconnect(); setMessage('管理会话已失效，请关闭后重新打开。') } }).finally(() => { inFlight = false })
    }, 30000)
    return () => { active = false; mountedSession.current = null; window.clearInterval(timer); connection.current?.disconnect(); queueMicrotask(() => { if (mountedSession.current !== sessionId) void hostedAccountAction(id, 'close', sessionId).catch(() => {}) }) }
  }, [id, sessionId])
  const navigate = async (kind: 'doubao' | 'extension') => {
    if (busy) return
    setBusy(true)
    try { await hostedAccountAction(id, kind, sessionId) }
    catch (e) { setMessage(e instanceof Error ? e.message : '页面打开失败') }
    finally { setBusy(false) }
  }
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }, [])
  return { message, busy, setScreenEl, setDialogEl, openDoubao: () => navigate('doubao'), openExtension: () => navigate('extension'), onCancel: (e: React.SyntheticEvent) => { e.preventDefault(); onClose() } }
}
