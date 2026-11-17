// Administrator preview mode is deliberately URL-scoped. The normal user
// application keeps its full layout while API calls are routed to a server
// namespace that swaps in the selected user's context.
export function adminViewUserID(): number | null {
  if (typeof window === 'undefined') return null
  const value = Number(new URLSearchParams(window.location.search).get('adminView'))
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

export function isAdminView(): boolean {
  return adminViewUserID() !== null
}

export function adminViewAPIPath(input: string): string {
  const id = adminViewUserID()
  if (!id || !input.startsWith('/api/')) return input
  const session = new URLSearchParams(window.location.search).get('viewSession') ?? ''
  if (/^[a-f0-9]{64}$/.test(session)) return `/api/user-view/${session}/data/${input.slice('/api/'.length)}`
  return `/api/admin/users/${id}/view/${input.slice('/api/'.length)}`
}

export function isAllowedAdminViewMutation(path: string, method: string): boolean {
  if(path.startsWith('/api/agent/')){const verb=method.toUpperCase();return verb==='POST'&&(path==='/api/agent/threads'||/^\/api\/agent\/threads\/[a-f0-9]{32}\/(messages|tool-results|stop)$/.test(path))||(verb==='DELETE'||verb==='PATCH')&&/^\/api\/agent\/threads\/[a-f0-9]{32}$/.test(path)}
  return method.toUpperCase() === 'POST' && /^\/api\/workflows\/[^/]+\/runs\/[^/]+\/outputs(?:\?|$)/.test(path)
}
