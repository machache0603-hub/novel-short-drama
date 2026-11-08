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

  useEffect(() => () => {
    requestID.current += 1
    if (activeSession.current) void revokeUserView(activeSession.current).catch(() => {})
  }, [])

  async function open(nextUser: AdminUser) {
    const version = ++requestID.current
    if (activeSession.current) void revokeUserView(activeSession.current).catch(() => {})
    activeSession.current = ''
    setPreviewURL('')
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
    setUser(null)
  }

  return { user, loading, error, previewURL, open, close }
}
