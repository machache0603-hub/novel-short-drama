// 全局会话:启动时用本地令牌换取用户信息,登录/登出时更新状态。
import { useEffect, useState } from 'react'
import { fetchMe, logoutUser, type ApiAuthResp, type ApiUser } from '../api/user'
import { clearToken } from '../utils/auth'
import { isAdminView } from '../utils/adminView'
import { startMediaCache, endMediaCache, mediaCacheOwner } from '../utils/mediaCache'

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

	// 启动时校验 HttpOnly Cookie 会话，并清理旧版本遗留的 localStorage 令牌。
	useEffect(() => {
		clearToken()
		let alive = true
    fetchMe()
      .then(async (u) => {
        await startMediaCache(u.id)
        if (!alive) return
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
    }
  }, [])

  useEffect(() => {
    const ended = (event: MessageEvent) => {
      if (event.data?.type === 'media-session-ended' && event.data.owner === mediaCacheOwner()) {
        clearToken(); setUser(null); setStatus('guest')
      }
    }
    navigator.serviceWorker?.addEventListener('message', ended)
    return () => navigator.serviceWorker?.removeEventListener('message', ended)
  }, [])

  return {
    status,
    user,
		onAuthed: (resp) => {
			if (user && user.id !== resp.user.id) endMediaCache(user.id)
			void startMediaCache(resp.user.id)
			setUser(resp.user)
      setStatus('authed')
      // 从 #/auth 登录后回到工作台
      if (window.location.hash.startsWith('#/auth')) window.location.hash = '/workbench'
    },
    logout: () => {
			if (isAdminView()) {
				// The embedded preview must never sign out the administrator's cookie.
				window.location.hash = '/workbench'
				return
			}
      void logoutUser().catch(() => {}) // 后端删除会话失败不阻塞本地登出
      if (user) endMediaCache(user.id)
      clearToken()
      setUser(null)
      setStatus('guest')
    },
  }
}
