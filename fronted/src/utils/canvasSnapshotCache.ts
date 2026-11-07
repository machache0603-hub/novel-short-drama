import type { ApiWorkflowDetail } from '../api/workflow'

const DB = 'mojian-canvas-snapshots-v1'
const LIMIT = 12 * 1024 * 1024
const MAX_ENTRY = 3 * 1024 * 1024
const TTL = 7 * 24 * 60 * 60_000
const epochs = new Map<number, number>()
export interface CanvasSnapshot { key: string; owner: number; id: string; etag: string; detail: ApiWorkflowDetail; bytes: number; at: number }
export function canvasCacheEpoch(owner: number) { return epochs.get(owner) ?? 0 }
const key = (owner: number, id: string) => `${owner}:${id}`

// 缓存异常/被禁用时快速回退网络，不阻塞画布。所有写入等待事务提交。
function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore, done: (value: T) => void) => void): Promise<T | undefined> {
  return new Promise(resolve => {
    try { if (typeof indexedDB === 'undefined') { resolve(undefined); return } }
    catch { resolve(undefined); return }
    let db: IDBDatabase | undefined, tx: IDBTransaction | undefined, finished = false, value: T | undefined
    const finish = (result?: T) => { if (finished) return;finished = true;clearTimeout(timer);db?.close();resolve(result) }
    const timer = setTimeout(() => { try { tx?.abort() } catch { /* 已结束 */ } finish() }, 300)
    try {
      const opening = indexedDB.open(DB, 1)
      opening.onupgradeneeded = () => opening.result.createObjectStore('snapshots', { keyPath: 'key' })
      opening.onerror = () => finish()
      opening.onblocked = () => finish()
      opening.onsuccess = () => {
        db = opening.result
        if (finished) { db.close();return }
        try {
          tx = db.transaction('snapshots', mode)
          tx.oncomplete = () => finish(value)
          tx.onerror = tx.onabort = () => finish()
          action(tx.objectStore('snapshots'), result => { value = result })
        } catch { finish() }
      }
    } catch { finish() }
  })
}

export async function readCanvasSnapshot(owner: number, id: string) {
  const record = await transaction<CanvasSnapshot>('readonly', (store, done) => {
    const read = store.get(key(owner, id));read.onsuccess = () => done(read.result)
  })
  if (!record || record.owner !== owner || record.id !== id || record.detail?.workflow?.id !== id || !Array.isArray(record.detail.workflow.nodes) || !Array.isArray(record.detail.workflow.edges) || !record.detail.historyIndexed || !/^"canvas-v1-[a-f0-9]{64}"$/.test(record.etag) || !Number.isFinite(record.at) || Date.now() - record.at > TTL) return undefined
  if (!Number.isFinite(record.bytes) || record.bytes <= 0 || record.bytes > MAX_ENTRY
    || record.detail.workflow.nodes.some(node => !node || typeof node.id !== 'string' || typeof node.title !== 'string')
    || record.detail.workflow.edges.some(edge => !edge || typeof edge.from !== 'string' || typeof edge.to !== 'string')) return undefined
  return record
}

export async function storeCanvasSnapshot(owner: number, id: string, etag: string, detail: ApiWorkflowDetail, epoch: number) {
  if (canvasCacheEpoch(owner) !== epoch || !detail.historyIndexed || !/^"canvas-v1-[a-f0-9]{64}"$/.test(etag)) return
  const bytes = new Blob([JSON.stringify(detail)]).size
  if (bytes > MAX_ENTRY) return
  await transaction('readwrite', (store, done) => {
    if (canvasCacheEpoch(owner) !== epoch) return
    const all = store.getAll()
    all.onsuccess = () => {
      if (canvasCacheEpoch(owner) !== epoch) return
      const records = (all.result as CanvasSnapshot[]).filter(record => record.key !== key(owner, id)).sort((a,b) => b.at - a.at)
      let used = bytes, count = 1
      for (const record of records) {
        if (!Number.isFinite(record.bytes) || !Number.isFinite(record.at) || record.bytes > MAX_ENTRY || used + record.bytes > LIMIT || count >= 12 || Date.now() - record.at > TTL) store.delete(record.key)
        else { used += record.bytes;count++ }
      }
      store.put({ key: key(owner,id), owner, id, etag, detail, bytes, at: Date.now() } satisfies CanvasSnapshot)
      done(true)
    }
  })
}

export async function deleteCanvasSnapshot(owner: number, id: string) {
  await transaction('readwrite', store => { store.delete(key(owner,id)) })
}
export async function clearCanvasSnapshots(owner: number) {
  epochs.set(owner, canvasCacheEpoch(owner) + 1)
  await transaction('readwrite', store => {
    const cursor = store.openCursor()
    cursor.onsuccess = () => { const item = cursor.result;if (!item) return;if(item.value.owner === owner) item.delete();item.continue() }
  })
}
