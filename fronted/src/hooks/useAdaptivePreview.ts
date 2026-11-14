import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

export type PreviewSize = 256 | 512 | 1024 | 2048
export interface PreviewBox { x: number; y: number; width: number; height: number; resource: string; suspended?: boolean }
interface View { x: number; y: number; width: number; height: number; zoom: number }
interface Candidate { size: PreviewSize; distance: number }
interface Entry { measure: () => Candidate | undefined; start: (size: PreviewSize) => Promise<void>; active: boolean }
interface PreviewWork { measure: () => Candidate | undefined; run: () => Promise<unknown>; resolve: (value: unknown) => void; reject: (reason: unknown) => void; signal: AbortSignal; abort: () => void }
export type QueuePreview = <T>(signal: AbortSignal, run: () => Promise<T>) => Promise<T>
export const PREVIEW_IDLE_MS = 550
export const PREVIEW_UPGRADE_CONCURRENCY = 4
const entries = new Set<Entry>(), readers = new Set<() => void>()
const work = new Set<PreviewWork>()
const views = new WeakMap<HTMLElement, View>()
let timer: ReturnType<typeof setTimeout> | undefined, idleUntil = 0, active = 0, listeningForView = false
let loading = 0

export function previewSizeForPixels(pixels: number): PreviewSize { return pixels <= 256 ? 256 : pixels <= 512 ? 512 : pixels <= 1024 ? 1024 : 2048 }
export function previewCandidate(box: PreviewBox, view: View, ratio: number): Candidate | undefined {
  if (box.suspended) return
  if (box.x + box.width <= view.x || box.y + box.height <= view.y || box.x >= view.x + view.width || box.y >= view.y + view.height) return
  return { size: previewSizeForPixels(Math.max(box.width, box.height) * view.zoom * ratio), distance: Math.hypot(box.x + box.width / 2 - view.x - view.width / 2, box.y + box.height / 2 - view.y - view.height / 2) }
}
function schedule(delay = Math.max(0, idleUntil - Date.now())) { clearTimeout(timer); timer = setTimeout(pump, delay) }
function settled() { idleUntil = Date.now() + PREVIEW_IDLE_MS; schedule() }
// 新挂载图片也等视角停稳再读取，避免滚轮刚挂载就取消请求、下一档又重新读取。
export function whenPreviewIdle(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let pending: ReturnType<typeof setTimeout> | undefined
    const aborted = () => { clearTimeout(pending); signal.removeEventListener('abort', aborted); reject(signal.reason) }
    const check = () => {
      if (signal.aborted) { aborted(); return }
      const delay = idleUntil - Date.now()
      if (delay > 0) pending = setTimeout(check, delay)
      else { signal.removeEventListener('abort', aborted); resolve() }
    }
    signal.addEventListener('abort', aborted, { once: true }); check()
  })
}
function onView(event: Event) {
  const { detail, target } = event as CustomEvent<View>
  if (target instanceof HTMLElement && detail && Number.isFinite(detail.zoom)) views.set(target, detail)
  if (entries.size + readers.size + work.size) settled()
}
function pump() {
  if (Date.now() < idleUntil) { schedule(); return }
  readers.forEach(read => read())
  // 首次缩略图、视频封面和高清升档共用实际下载/解码名额。
  const waiting = [...work].flatMap(item => { const candidate = item.measure(); return candidate ? [{ item, ...candidate }] : [] }).sort((a, b) => a.size - b.size || a.distance - b.distance)
  for (const { item } of waiting) {
    if (loading >= PREVIEW_UPGRADE_CONCURRENCY) break
    work.delete(item); loading++
    void item.run().then(item.resolve, item.reject).finally(() => { item.signal.removeEventListener('abort', item.abort); loading--; schedule() })
  }
  const candidates = [...entries].flatMap(entry => { const candidate = !entry.active && entry.measure(); return candidate ? [{ entry, ...candidate }] : [] }).sort((a, b) => a.distance - b.distance)
  for (const { entry, size } of candidates) {
    if (active >= PREVIEW_UPGRADE_CONCURRENCY) break
    entry.active = true; active++
    void entry.start(size).finally(() => { entry.active = false; active--; schedule() })
  }
}
function subscribe() {
  // 即使当前视口暂时只有文字块，也继续记录真实视角；WeakMap 不保留已离开的画布。
  if (!listeningForView) { document.addEventListener('flowviewport', onView, true); listeningForView = true }
  if (entries.size + readers.size === 1) {
    window.addEventListener('wheel', settled, { passive: true }); window.addEventListener('pointerup', settled)
    window.addEventListener('resize', settled)
  }
  schedule(PREVIEW_IDLE_MS)
  return () => {
    if (entries.size + readers.size) return
    clearTimeout(timer); window.removeEventListener('wheel', settled); window.removeEventListener('pointerup', settled)
    window.removeEventListener('resize', settled)
  }
}
function viewFor(element: HTMLElement) {
  const wrap = element.closest<HTMLElement>('[data-canvas-connecting]')
  if (!wrap) return
  let view = views.get(wrap)
  if (!view) {
    // 首次订阅可能晚于初始视角事件；每个画布仅补读一次容器尺寸，不读取图片布局。
    const transform = wrap.querySelector<HTMLElement>('[data-canvas-grid]')?.nextElementSibling as HTMLElement | null
    const match = transform?.style.transform.match(/translate\(([^p]+)px,\s*([^p]+)px\) scale\(([^)]+)\)/)
    if (!match) return
    const zoom = Number(match[3])
    view = { x: -Number(match[1]) / zoom, y: -Number(match[2]) / zoom, width: wrap.clientWidth / zoom, height: wrap.clientHeight / zoom, zoom }
    views.set(wrap, view)
  }
  return view
}

export function useAdaptivePreview(enabled: boolean, fitContainer = false, box?: PreviewBox) {
  const resource = box?.resource ?? ''
  const [size, setSize] = useState<PreviewSize>(() => enabled ? 256 : 1024)
  const image = useRef<HTMLImageElement | HTMLVideoElement | null>(null), observer = useRef<ResizeObserver | null>(null)
  const ready = useRef(false)
  const current = useRef(size), done = useRef<{ size: PreviewSize; resolve: () => void } | undefined>(undefined)
  const geometry = useRef(box)
  useLayoutEffect(() => { current.current = size }, [size])
  useLayoutEffect(() => { geometry.current = box }, [box])
  const onPreviewReady = useCallback((loadedSize?: number) => {
    ready.current = true
    // 旧图的 DOM load 只能触发重新评估，不能释放正在下载的新档位名额。
    if (done.current && done.current.size === loadedSize) { done.current.resolve(); done.current = undefined }
    schedule()
  }, [])
  const read = useCallback(() => {
    const element = image.current
    if (!element || !enabled) return
    const rect = element.getBoundingClientRect()
    let width = rect.width, height = rect.height
    if (fitContainer && element.parentElement) {
      const parent = element.parentElement, bounds = parent.getBoundingClientRect(), css = getComputedStyle(parent)
      width = Math.max(0, bounds.width - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight))
      height = Math.max(0, bounds.height - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom))
      if (element instanceof HTMLImageElement && element.naturalWidth && element.naturalHeight) {
        const scale = Math.min(width / element.naturalWidth, height / element.naturalHeight)
        width = element.naturalWidth * scale; height = element.naturalHeight * scale
      }
    }
    setSize(previous => Math.max(previous, previewSizeForPixels(Math.max(width, height) * (window.devicePixelRatio || 1))) as PreviewSize)
  }, [enabled, fitContainer])
  useEffect(() => {
    if (!enabled) return
    const canvas = !!resource
    const entry: Entry = {
      active: false,
      measure: () => {
        const element = image.current, bounds = geometry.current
        if (!canvas || !bounds || bounds.resource !== resource || !element || !ready.current) return
        const view = viewFor(element)
        if (!view) return
        const candidate = previewCandidate(bounds, view, window.devicePixelRatio || 1)
        return candidate && candidate.size > current.current ? candidate : undefined
      },
      start: next => new Promise(resolve => { done.current = { size: next, resolve }; setSize(next) }),
    }
    if (canvas) entries.add(entry)
    else { readers.add(read); observer.current = new ResizeObserver(settled); if (image.current) observer.current.observe(image.current) }
    const off = subscribe()
    return () => { entries.delete(entry); readers.delete(read); done.current?.resolve(); done.current = undefined; observer.current?.disconnect(); observer.current = null; off() }
  }, [enabled, resource, read])
  const queuePreview = useCallback<QueuePreview>((signal, run) => new Promise((resolve, reject) => {
    const item: PreviewWork = { signal, run, resolve: value => resolve(value as Awaited<ReturnType<typeof run>>), reject,
      measure: () => {
        const element = image.current, bounds = geometry.current
        if (!element || !bounds) return
        const view = viewFor(element)
        if (!view) return
        const candidate = previewCandidate({ ...bounds, suspended: false }, view, window.devicePixelRatio || 1)
        return candidate ? { ...candidate, size: current.current } : undefined
      },
      abort: () => { work.delete(item); reject(signal.reason); schedule() },
    }
    if (signal.aborted) { reject(signal.reason); return }
    work.add(item); signal.addEventListener('abort', item.abort, { once: true }); schedule()
  }), [])
  const setPreviewEl = useCallback((element: HTMLImageElement | HTMLVideoElement | null) => { observer.current?.disconnect(); image.current = element; if (element) { observer.current?.observe(element); schedule(PREVIEW_IDLE_MS) } }, [])
  return { size, setPreviewEl, onPreviewReady, queuePreview }
}
