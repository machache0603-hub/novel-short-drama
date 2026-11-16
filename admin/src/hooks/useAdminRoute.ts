import { useEffect, useSyncExternalStore } from 'react'
import { resolveHash, routeHash, type PageId } from '../utils/adminRoutes'

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

function getHash() {
  return window.location.hash
}

export function navigate(page: PageId, tab?: string | null, query?: string) {
  window.location.hash = routeHash(page, tab, query).slice(1)
}

// 页面保存在 hash 地址中，刷新、浏览器前进后退和重新登录都会恢复所请求的页面；
// 旧地址和缺省子页立即按新地址渲染，并用 replaceState 改写地址栏，不新增历史记录。
export function useAdminRoute() {
  const hash = useSyncExternalStore(subscribe, getHash)
  const { route, canonical, redirect } = resolveHash(hash)
  useEffect(() => {
    if (!redirect) return
    window.history.replaceState(window.history.state, '', canonical)
    window.dispatchEvent(new Event('hashchange'))
  }, [redirect, canonical])
  return { route, navigate }
}
