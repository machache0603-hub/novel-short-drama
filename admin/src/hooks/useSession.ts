// 管理端会话:启动时校验本地令牌,并要求管理员角色。
import { useEffect, useState } from 'react'
import { fetchMe, logoutUser, type ApiAuthResp, type ApiUser } from '../api/user'
import { clearToken } from '../utils/auth'

export type SessionStatus = 'checking' | 'authed' | 'guest'

export interface SessionController {
  status: SessionStatus
  user: ApiUser | null
  onAuthed: (resp: ApiAuthResp) => void
  logout: () => void
}

export function useSession(): SessionController {
	const [status, setStatus] = useState<SessionStatus>('checking')
  const [user, setUser] = useState<ApiUser | null>(null)

	useEffect(() => {
		clearToken()
    let alive = true
    const expire = () => { setUser(null); setStatus('guest') }
    window.addEventListener('admin-session-expired', expire)
    fetchMe()
      .then((u) => {
        if (!alive) return
        if (u.role !== 'admin') {
		  void logoutUser().catch(() => {})
          clearToken()
          setStatus('guest')
          return
        }
        setUser(u)
        setStatus('authed')
      })
      .catch(() => {
        if (!alive) return
        clearToken()
        setStatus('guest')
      })
    return () => {
      alive = false
      window.removeEventListener('admin-session-expired', expire)
    }
  }, [])

  return {
    status,
    user,
		onAuthed: (resp) => {
			setUser(resp.user)
      setStatus('authed')
    },
    logout: () => {
      void logoutUser().catch(() => {})
      clearToken()
      setUser(null)
      setStatus('guest')
    },
  }
}
