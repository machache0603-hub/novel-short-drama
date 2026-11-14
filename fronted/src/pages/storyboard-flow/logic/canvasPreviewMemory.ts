export const CANVAS_PREVIEW_MEMORY_BYTES = 128 * 1024 * 1024
export interface RetainedCanvasPreview { source: string; bytes: number; users: number }

// 仅当前画布的最小已解码预览；缓存淘汰不能撤销仍显示中的 URL。
export function createCanvasPreviewMemory(scope: string, limit = CANVAS_PREVIEW_MEMORY_BYTES, revoke = (source: string) => URL.revokeObjectURL(source)) {
  const entries = new Map<string, RetainedCanvasPreview>()
  let bytes = 0
  function forget(key: string) {
    const item = entries.get(key)
    if (!item) return
    entries.delete(key); bytes -= item.bytes; revoke(item.source)
  }
  function trim() {
    for (const [key, item] of entries) {
      if (bytes <= limit) break
      if (!item.users) forget(key)
    }
  }
  return {
    scope,
    get: (key: string) => entries.get(key),
    keep(key: string, source: string, cost: number) {
      if (entries.has(key)) return undefined
      const item = { source, bytes: cost, users: 1 }
      entries.set(key, item); bytes += cost; trim()
      return item
    },
    retain(key: string, item: RetainedCanvasPreview) {
      if (entries.get(key) !== item) return
      item.users++; entries.delete(key); entries.set(key, item)
    },
    release(key: string, item: RetainedCanvasPreview) {
      if (entries.get(key) !== item) return
      item.users--; trim()
    },
    forget,
    clear() { for (const key of entries.keys()) forget(key) },
  }
}
