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
export function useAdaptivePreview(enabled: boolean, fitContainer = false) {
  const [size, setSize] = useState<Size>(enabled ? 256 : 1024)
  const image = useRef<HTMLImageElement | null>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const read = useCallback(() => {
    const element = image.current, rect = element?.getBoundingClientRect()
    if (!rect || !enabled) return
    let width=rect.width, height=rect.height
    if(fitContainer && element?.parentElement) {
      const parent=element.parentElement, box=parent.getBoundingClientRect(), css=getComputedStyle(parent)
      width=Math.max(0,box.width-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight))
      height=Math.max(0,box.height-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom))
      if(element.naturalWidth && element.naturalHeight) {
        const scale=Math.min(width/element.naturalWidth,height/element.naturalHeight)
        width=element.naturalWidth*scale;height=element.naturalHeight*scale
      }
    }
    const pixels = Math.max(width, height) * Math.min(window.devicePixelRatio || 1, 2)
    setSize(pixels <= 256 ? 256 : pixels <= 512 ? 512 : pixels <= 1024 ? 1024 : 2048)
  }, [enabled, fitContainer])
  const setPreviewEl = useCallback((el: HTMLImageElement | null) => { observer.current?.disconnect();image.current = el;if(el){observer.current?.observe(el);settled()} }, [])
  useEffect(() => {
    const resizeObserver = new ResizeObserver(settled)
    observer.current = resizeObserver
    if(image.current) resizeObserver.observe(image.current)
    const off = subscribe(read);settled()
    return () => { off();resizeObserver.disconnect();observer.current=null }
  }, [read])
  return { size, setPreviewEl }
}
