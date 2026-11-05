import { fetchAssetPreview } from '../../../api/asset'

type Result = { url: string; bytes: number }
type Job = { key: string; url: string; controller: AbortController; resolve: (url: string) => void; reject: (error: unknown) => void }

// Private, bounded, in-memory cache owned by one account's picker controller.
// A card leaving the visible band cancels its queued/in-flight download.
export function createAssetPickerPreview() {
  const cache = new Map<string, Result>(), queue: Job[] = [], active = new Set<Job>()
  let bytes = 0
  const abortError = () => new DOMException('Cancelled', 'AbortError')
  function pump() {
    while (active.size < 4 && queue.length) {
      const job = queue.shift()!
      if (job.controller.signal.aborted) { job.reject(abortError()); continue }
      active.add(job)
      void fetchAssetPreview(job.url, job.controller.signal).then(blob => {
        if (job.controller.signal.aborted) throw abortError()
        const result = { url: URL.createObjectURL(blob), bytes: blob.size }
        const old = cache.get(job.key)
        if (old) { bytes -= old.bytes; URL.revokeObjectURL(old.url); cache.delete(job.key) }
        cache.set(job.key, result); bytes += result.bytes
        // Keep at least the just-fetched preview even if a malformed image exceeds the normal budget.
        while (cache.size > 1 && (cache.size > 128 || bytes > 8 * 1024 * 1024)) {
          const key = cache.keys().next().value!, item = cache.get(key)!
          URL.revokeObjectURL(item.url); bytes -= item.bytes; cache.delete(key)
        }
        job.resolve(result.url)
      }).catch(job.reject).finally(() => { active.delete(job); pump() })
    }
  }
  function load(key: string, url: string, signal: AbortSignal): Promise<string> {
    if (signal.aborted) return Promise.reject(abortError())
    const hit = cache.get(key)
    if (hit) { cache.delete(key); cache.set(key, hit); return Promise.resolve(hit.url) }
    return new Promise((resolve, reject) => {
      const controller = new AbortController()
      const cancel = () => controller.abort()
      signal.addEventListener('abort', cancel, { once: true })
      const finish = () => signal.removeEventListener('abort', cancel)
      queue.push({ key, url, controller, resolve: value => { finish(); resolve(value) }, reject: error => { finish(); reject(error) } })
      pump()
    })
  }
  function clear() {
    for (const job of active) job.controller.abort()
    for (const job of queue.splice(0)) { job.controller.abort(); job.reject(abortError()) }
    for (const result of cache.values()) URL.revokeObjectURL(result.url)
    cache.clear(); bytes = 0
  }
  function remove(key: string) {
    const item = cache.get(key)
    if (item) { bytes -= item.bytes; URL.revokeObjectURL(item.url); cache.delete(key) }
  }
  return { load, clear, remove }
}
export type PickerPreviewCache = ReturnType<typeof createAssetPickerPreview>
