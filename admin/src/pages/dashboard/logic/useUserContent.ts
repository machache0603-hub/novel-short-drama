import { useEffect, useRef, useState } from 'react'
import { createUserView, revokeUserView, type AdminUser } from '../../../api/admin'

export type UserContentController = ReturnType<typeof useUserContent>

export function useUserContent() {
  const [user, setUser] = useState<AdminUser | null>(null)
  const requestID = useRef(0)
  const activeSession = useRef('')
  const [previewURL, setPreviewURL] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [frameReady, setFrameReady] = useState(false)
  const [frameKey, setFrameKey] = useState(0)

  useEffect(() => () => {
    requestID.current += 1
    if (activeSession.current) void revokeUserView(activeSession.current).catch(() => {})
  }, [])

  async function open(nextUser: AdminUser) {
    const version = ++requestID.current
    if (activeSession.current) void revokeUserView(activeSession.current).catch(() => {})
    activeSession.current = ''
    setPreviewURL('')
    setFrameReady(false)
    setError('')
    setLoading(true)
    setUser(nextUser)
    try {
      const next = await createUserView(nextUser.id)
      if (requestID.current !== version) { void revokeUserView(next.id).catch(() => {}); return }
      activeSession.current = next.id
      setPreviewURL(next.url)
    } catch (cause) {
      if (requestID.current === version) setError(cause instanceof Error ? cause.message : '查看会话创建失败')
    } finally { if (requestID.current === version) setLoading(false) }
  }

  function close() {
    requestID.current += 1
    if (activeSession.current) void revokeUserView(activeSession.current).catch(() => {})
    activeSession.current = ''
    setPreviewURL('')
    setFrameReady(false)
    setUser(null)
  }

  function frameLoaded() { setFrameReady(true) }
  function navigateView(route: 'workbench' | 'storyboard-flow') {
    if (!previewURL || !frameReady) return
    const url = new URL(previewURL)
    url.hash = `/${route}`
    setPreviewURL(url.href)
    // 内嵌页面可能自行导航；即使快捷入口与上次相同也重新挂载，复用只读会话。
    setFrameKey(value => value + 1)
    setFrameReady(false)
  }

  return { user, loading, error, previewURL, frameReady, frameKey, frameLoaded, navigateView, open, close }
}
