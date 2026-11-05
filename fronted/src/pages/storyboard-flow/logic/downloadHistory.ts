import { createContext } from 'react'
import { fetchAssetDownloadStates, markAssetDownloaded, type AssetDownloadState } from '../../../api/asset'

export interface DownloadRecord { status: 'saved' | 'browser' | 'none' | 'loading' | 'unknown'; at?: string; version?: string; unsynced?: boolean }
const LOADING: DownloadRecord = { status: 'loading' }, NONE: DownloadRecord = { status: 'none' }, UNKNOWN: DownloadRecord = { status: 'unknown' }

// One account-scoped store per mounted canvas, shared by all badges. No per-card
// requests and no full-canvas rerender when a single asset's status changes.
export function createDownloadHistory(readOnly = false) {
  let records = new Map<string, DownloadRecord>(), ready = false, failed = false, epoch = 0, refreshing = false
  const pending = new Map<string, { version: string; status: AssetDownloadState['status'] }>()
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach(listener => listener())
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  const get = (assetId: string) => records.get(assetId) ?? (ready ? NONE : failed ? UNKNOWN : LOADING)
  async function refresh(signal?: AbortSignal) {
    if (refreshing) return
    refreshing = true
    const started = epoch
    try {
      const list = await fetchAssetDownloadStates(signal)
      if (signal?.aborted || started !== epoch) return
      const next = new Map<string, DownloadRecord>()
      for (const row of list) {
        const old = records.get(row.assetId)
        next.set(row.assetId, old?.status === row.status && old.at === row.at && old.version === row.version && !old.unsynced ? old : { status: row.status, at: row.at, version: row.version })
      }
      for (const id of pending.keys()) { const old = records.get(id); if (old) next.set(id, old) }
      records = next; ready = true; failed = false; emit()
    } catch { if (!signal?.aborted) { failed = true; emit() } }
    finally { refreshing = false }
  }
  async function sync(assetId: string) {
    const request = pending.get(assetId)
    if (!request) return true
    try {
      const result = await markAssetDownloaded(assetId, request.version, request.status)
      if (pending.get(assetId) === request) {
        epoch++; pending.delete(assetId); records.set(assetId, { status: result.status, at: result.at, version: result.version }); emit()
      }
      return true
    } catch (error) {
      if (error instanceof Error && error.message.includes('文件版本') && pending.get(assetId) === request) {
        epoch++; pending.delete(assetId); records.delete(assetId); emit()
      }
      return false
    }
  }
  async function record(assetId: string, version: string, status: AssetDownloadState['status']) {
    if (readOnly) return true
    if (!version) return false
    const previous = records.get(assetId)
    if (previous?.status === 'saved' && previous.version === version && status === 'browser') return true
    epoch++; pending.set(assetId, { version, status })
    records.set(assetId, { status, version, at: new Date().toISOString(), unsynced: true }); emit()
    return sync(assetId)
  }
  async function reload(signal?: AbortSignal) {
    await Promise.all([...pending.keys()].map(sync))
    if (!signal?.aborted) await refresh(signal)
  }
  return { subscribe, get, record, reload }
}
export type DownloadHistory = ReturnType<typeof createDownloadHistory>
export const DownloadHistoryContext = createContext<DownloadHistory | null>(null)
