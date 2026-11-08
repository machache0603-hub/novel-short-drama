import { request } from './http'

export interface HostedProfile { id: string; state: 'stopped' | 'starting' | 'running'; error?: string; controlUntil?: number }
export interface BrowserHostStatus { enabled: boolean; ready: boolean; maxActive: number; profiles: HostedProfile[] }
export type HostAction = 'open' | 'close' | 'keepalive' | 'stop' | 'initialize' | 'doubao' | 'extension'
export interface HostedControl { sessionId?: string }
const base = '/api/admin/browser-video-pool/host'
export const fetchBrowserHost = (signal?: AbortSignal) => request<BrowserHostStatus>(base, { signal, cache: 'no-store' })
export const createHostedAccount = (name: string, requestId: string, signal?: AbortSignal) => request<{ id: string }>(`${base}/accounts`, { method: 'POST', body: JSON.stringify({ name, requestId }), signal })
export const hostedAccountAction = (id: string, action: HostAction, sessionId?: string, signal?: AbortSignal) => request<HostedControl>(`${base}/accounts/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: JSON.stringify({ sessionId }), signal, ...(action === 'close' ? { keepalive: true } : {}) })
export function hostedDesktopURL(id: string) {
  const url = new URL(`${base}/accounts/${encodeURIComponent(id)}/desktop`, window.location.origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.href
}
