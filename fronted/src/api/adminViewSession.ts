// Exchange a one-use, read-only grant before mounting any user content. The
// admin session never crosses origins; reloads reuse the scoped HttpOnly cookie.
export async function prepareAdminViewSession(): Promise<void> {
  if (!window.location.hash.startsWith('#viewGrant=')) return
  const token = new URLSearchParams(window.location.hash.slice(1)).get('viewGrant') ?? ''
  const session = new URLSearchParams(window.location.search).get('viewSession') ?? ''
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/workbench`)
  if (!/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(session)) return
  const response = await fetch(`/api/user-view/${session}/session`, {
    method: 'POST', credentials: 'include', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
  })
  if (!response.ok) throw new Error('查看会话已失效，请在后台重新打开')
}
