import { request } from './http'

export interface BrowserVideoDevice { id: string; name: string; lastSeen: string }
export interface BrowserVideoPairing { code: string; expiresAt: string }
export const listBrowserVideoDevices = () => request<BrowserVideoDevice[]>('/api/workflows/browser-video/devices')
export const createBrowserVideoPairing = () => request<BrowserVideoPairing>('/api/workflows/browser-video/pairing', { method: 'POST' })
export const revokeBrowserVideoDevice = (id: string) => request<void>(`/api/workflows/browser-video/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
