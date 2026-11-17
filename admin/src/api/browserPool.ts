import { request } from './http'
import type { PriceDescription } from '../types/billing'
import type { HostedSession } from './browserHost'

export type PoolModel = 'seedance-2.0' | 'seedance-2.0-fast'
export interface PoolSettings { prepareConcurrency?: number; enabled: boolean; concurrency: number; revision: number; prices: Partial<Record<PoolModel, string>> }
export interface PoolAccount {
	 removalPending?: boolean; deleteBlockedReason?: string
	 statistics?: { succeeded30Days: number; succeededToday: number; lastSucceededAt?: string }
	 hostSession?: HostedSession
	 hosted?: boolean; hostProvisioned?: boolean
  id: string; name: string; enabled: boolean; dailyLimit: number; priority: number; models: PoolModel[]
  lastSeen: string; online: boolean; status: string; submitted: number; reserved: number; remaining: number; quotaStatus?: 'unknown' | 'exhausted' | 'recheck'
  blockedReason?: string; blockedUntil?: string; canvasCache: { url: string; revision: number; updatedAt?: string }
}
export interface BrowserPool extends PoolSettings { priceDescriptions?: Partial<Record<PoolModel, PriceDescription>>; pricedModels?: PoolModel[]; timezone: string; nextReset: string; accounts: PoolAccount[]; queued: number; active: number; statisticsSince?: string; statisticsUntil?: string; statisticsError?: string; unattributedSuccesses?: number }
export interface PoolAccountUpdate { revision: number; name: string; enabled: boolean; priority: number; models: PoolModel[] }
export interface PoolPairing { code: string; expiresAt: string }
const path = '/api/admin/browser-video-pool'
export const fetchBrowserPool = (signal?: AbortSignal) => request<BrowserPool>(path, { signal, cache: 'no-store' })
export const saveBrowserPool = (value: PoolSettings, signal?: AbortSignal) => request<BrowserPool>(path, { method: 'PUT', body: JSON.stringify(value), signal })
export const createPoolPairing = (signal?: AbortSignal) => request<PoolPairing>(`${path}/pairing`, { method: 'POST', signal })
export const savePoolAccount = (id: string, value: PoolAccountUpdate, signal?: AbortSignal) => request<BrowserPool>(`${path}/accounts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(value), signal })
export const resumePoolAccount = (id: string, signal?: AbortSignal) => request<BrowserPool>(`${path}/accounts/${encodeURIComponent(id)}/resume`, { method: 'POST', signal })
export const removePoolAccount = (id: string, signal?: AbortSignal) => request<BrowserPool>(`${path}/accounts/${encodeURIComponent(id)}`, { method: 'DELETE', signal })
