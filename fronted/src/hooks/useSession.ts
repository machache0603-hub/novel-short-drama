// 全局会话:启动时用本地令牌换取用户信息,登录/登出时更新状态。
import { useEffect, useRef, useState } from 'react'
import { fetchMe, logoutUser, type ApiAuthResp, type ApiUser } from '../api/user'
import { clearToken } from '../utils/auth'
import { isAdminView } from '../utils/adminView'
import { startMediaCache, endMediaCache, mediaCacheOwner, releaseMediaCacheOwner } from '../utils/mediaCache'
import { clearCanvasSnapshots } from '../utils/canvasSnapshotCache'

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
  const sessionVersion = useRef(0)

	// 启动时校验 HttpOnly Cookie 会话，并清理旧版本遗留的 localStorage 令牌。
	useEffect(() => {
		clearToken()
		let alive = true
    const version = sessionVersion.current
    fetchMe()
      .then((u) => {
        if (!alive || version !== sessionVersion.current) return
        // 本地缓存握手不应阻塞整个应用；就绪前媒体使用鉴权网络请求。
        void startMediaCache(u.id)
        setUser(u)
        setStatus('authed')
      })
      .catch(() => {
        if (!alive || version !== sessionVersion.current) return
        clearToken()
        setStatus('guest')
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const ended = (event: MessageEvent) => {
      const owner = mediaCacheOwner()
      if (owner && ((event.data?.type === 'media-session-ended' && event.data.owner === owner) || (event.data?.type === 'media-session-current' && event.data.owner !== owner))) {
        void clearCanvasSnapshots(owner)
        sessionVersion.current++;releaseMediaCacheOwner()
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
			sessionVersion.current++
			if (user && user.id !== resp.user.id) { endMediaCache(user.id);void clearCanvasSnapshots(user.id) }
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
      sessionVersion.current++
      if (user) { endMediaCache(user.id);void clearCanvasSnapshots(user.id) }
      clearToken()
      setUser(null)
      setStatus('guest')
    },
  }
}
