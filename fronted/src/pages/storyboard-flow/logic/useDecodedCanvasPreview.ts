import { useContext, useEffect, useRef, useState } from 'react'
import { usePreviewSource } from '../../../hooks/usePreviewSource'
import { fetchAssetPreview } from '../../../api/asset'
import { whenPreviewIdle, type QueuePreview } from '../../../hooks/useAdaptivePreview'
import { useStableEvent } from './useStableEvent'
import { CanvasPreviewMemoryContext } from './useCanvasPreviewMemory'
import type { RetainedCanvasPreview } from './canvasPreviewMemory'

interface DecodedPreview { resource: string; source: string; smallest: string }

// 下载和解码共用生命周期，成功/失败均释放并发槽；新图就绪前保留旧图。
export function useDecodedCanvasPreview(url: string | undefined, enabled: boolean, onFailure: () => void, onSettled: (url: string) => void, queue?: QueuePreview) {
  const memory = useContext(CanvasPreviewMemoryContext)
  const managed = /^\/api\/(?:admin\/users\/\d+\/view\/)?assets\/[^/]+\/preview(?:\?|$)/.test(url ?? '')
  const ordinary = usePreviewSource(enabled && managed ? undefined : url, onFailure)
  const resource = `${memory?.scope ?? ''}:${url?.split('?')[0] ?? ''}`
  const cached = enabled && managed ? memory?.get(resource) : undefined
  const [decoded, setDecoded] = useState<DecodedPreview>()
  const current = useRef<DecodedPreview | undefined>(undefined), urls = useRef<string[]>([])
  const held = useRef<{ key: string; item: RetainedCanvasPreview }[]>([])
  const failed = useStableEvent(onFailure), settled = useStableEvent(onSettled)
  useEffect(() => {
    const retained = urls.current, retainedCache = held.current
    return () => {
      retained.splice(0).forEach(value => URL.revokeObjectURL(value))
      retainedCache.splice(0).forEach(({ key, item }) => memory?.release(key, item))
    }
  }, [memory])
  useEffect(() => {
    if (!enabled || !managed || !url) return
    const controller = new AbortController()
    const saved = memory?.get(resource)
    if (saved && !held.current.some(value => value.item === saved)) {
      memory?.retain(resource, saved); held.current.push({ key: resource, item: saved })
    }
    let pending: string | undefined
    const load = async () => {
      try {
        if (saved && new URLSearchParams(url.split('?')[1]).get('size') === '256') return
        await whenPreviewIdle(controller.signal)
        const blob = await fetchAssetPreview(url, controller.signal)
        const source = URL.createObjectURL(blob)
        pending = source
        if (controller.signal.aborted) return
        const image = new Image()
        image.src = source
        await image.decode()
        await whenPreviewIdle(controller.signal)
        if (controller.signal.aborted) return
        const previous = current.current?.resource === resource ? current.current : undefined
        const kept = memory?.keep(resource, source, blob.size + image.naturalWidth * image.naturalHeight * 4)
        if (kept) { held.current.push({ key: resource, item: kept }); pending = undefined }
        if (pending) {
          if (!previous) urls.current.splice(0).forEach(value => URL.revokeObjectURL(value))
          urls.current.push(pending); pending = undefined
          // 最小已加载档用于概览；另外保留当前和前一张，切换期间不撤销显示中的地址。
          while (urls.current.length > (memory ? 2 : 3)) URL.revokeObjectURL(urls.current.splice(memory ? 0 : 1, 1)[0])
        }
        const value = { resource, source, smallest: memory?.get(resource)?.source ?? previous?.smallest ?? source }
        current.current = value; setDecoded(value)
      } catch (reason) {
        if (controller.signal.aborted) return
        if (reason instanceof Error && 'status' in reason && [401, 403, 404].includes(Number(reason.status))) {
          memory?.forget(resource)
          current.current = undefined; setDecoded(undefined)
          urls.current.splice(0).forEach(value => URL.revokeObjectURL(value)); failed()
        } else if (current.current?.resource !== resource && !memory?.get(resource)) failed()
      } finally {
        if (pending) URL.revokeObjectURL(pending)
        if (!controller.signal.aborted) settled(url)
      }
    }
    void (queue ? queue(controller.signal, load) : load()).catch(() => { /* 卸载后取消原队列项。 */ })
    return () => { controller.abort() }
  }, [enabled, managed, url, resource, failed, settled, memory, queue])
  // 已挂载图片不因概览切换 src；浏览器重新装载旧 Blob 也可能空白一帧。
  return !enabled || !managed ? ordinary : decoded?.resource === resource ? decoded.source : cached?.source
}
