import { useCallback, useEffect, useRef, useState } from 'react'
type Size = 256 | 512 | 1024 | 2048
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined
function settled() { clearTimeout(timer);timer = setTimeout(() => listeners.forEach(read => read()), 240) }
function subscribe(read: () => void) {
  if (!listeners.size) { window.addEventListener('wheel', settled, {passive:true});window.addEventListener('pointerup', settled);window.addEventListener('resize', settled) }
  listeners.add(read)
  return () => { listeners.delete(read);if(!listeners.size){clearTimeout(timer);window.removeEventListener('wheel', settled);window.removeEventListener('pointerup', settled);window.removeEventListener('resize', settled)} }
}
export function useAdaptivePreview(enabled: boolean) {
  const [size, setSize] = useState<Size>(enabled ? 256 : 1024)
  const image = useRef<HTMLImageElement | null>(null)
  const read = useCallback(() => {
    const rect = image.current?.getBoundingClientRect()
    if (!rect || !enabled) return
    const pixels = Math.max(rect.width, rect.height) * Math.min(window.devicePixelRatio || 1, 2)
    setSize(pixels <= 256 ? 256 : pixels <= 512 ? 512 : pixels <= 1024 ? 1024 : 2048)
  }, [enabled])
  const setPreviewEl = useCallback((el: HTMLImageElement | null) => { image.current = el;if(el) settled() }, [])
  useEffect(() => {
    const observer = new ResizeObserver(settled)
    if(image.current) observer.observe(image.current)
    const off = subscribe(read);settled()
    return () => { off();observer.disconnect() }
  }, [read])
  return { size, setPreviewEl }
}
