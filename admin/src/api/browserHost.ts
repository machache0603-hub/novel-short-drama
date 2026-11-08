import { request } from './http'

export interface HostedSession { revision: number; source: string; status: string; cookieCount: number; updatedAt: number; checkedAt: number; expiresAt: number; checkRequested: boolean; nextCheckAt: number }
export interface HostedProfile { id: string; state: 'stopped' | 'starting' | 'running'; error?: string; controlUntil?: number; session?: HostedSession }
export interface BrowserHostStatus { enabled: boolean; ready: boolean; maxActive: number; profiles: HostedProfile[] }
export type HostAction = 'open' | 'close' | 'keepalive' | 'stop' | 'initialize' | 'doubao' | 'extension' | 'check'
export interface HostedControl { sessionId?: string }
const base = '/api/admin/browser-video-pool/host'
export interface CookieImport { id?: string; name: string; cookies: unknown; revision: number; requestId: string }
export interface CookieImportResult { index: number; id?: string; name: string; error?: string; session: HostedSession }
export const importHostedCookies = (accounts: CookieImport[], signal?: AbortSignal) => request<CookieImportResult[]>(`${base}/cookies/import`, { method: 'POST', body: JSON.stringify({ accounts }), signal })
export const readHostedCookies = (id: string, signal?: AbortSignal) => request<HostedSession & { cookies: unknown[] }>(`${base}/accounts/${encodeURIComponent(id)}/cookies`, { signal, cache: 'no-store' })
export const fetchBrowserHost = (signal?: AbortSignal) => request<BrowserHostStatus>(base, { signal, cache: 'no-store' })
export const createHostedAccount = (name: string, requestId: string, signal?: AbortSignal) => request<{ id: string }>(`${base}/accounts`, { method: 'POST', body: JSON.stringify({ name, requestId }), signal })
export const hostedAccountAction = (id: string, action: HostAction, sessionId?: string, signal?: AbortSignal) => request<HostedControl>(`${base}/accounts/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: JSON.stringify({ sessionId }), signal, ...(action === 'close' ? { keepalive: true } : {}) })
export function hostedDesktopURL(id: string) {
  const url = new URL(`${base}/accounts/${encodeURIComponent(id)}/desktop`, window.location.origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.href
}
