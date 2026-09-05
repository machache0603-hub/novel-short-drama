// 面板拖拽调宽:hook 内部持有面板 DOM 引用,对外只暴露回调式 setter 与 mousedown 处理
// (符合 React Compiler 约束:不外泄 ref 对象)。宽度直接写在元素 style 上,不经 React
// 状态,保证拖拽跟手;松手后记进 localStorage,下次进入页面恢复。
import type { MouseEvent as ReactMouseEvent } from 'react'
import { useRef } from 'react'

interface PanelResizeOptions {
  storageKey: string
  defaultWidth: number
  minWidth: number
  maxWidth: number
}

function readStoredWidth(key: string, def: number, min: number, max: number): number {
  try {
    const v = Number(localStorage.getItem(key))
    if (Number.isFinite(v) && v >= min && v <= max) return v
  } catch {
    // 忽略,回落默认宽度
  }
  return def
}

export function usePanelResize({ storageKey, defaultWidth, minWidth, maxWidth }: PanelResizeOptions) {
  const elRef = useRef<HTMLElement | null>(null)
  const widthRef = useRef(readStoredWidth(storageKey, defaultWidth, minWidth, maxWidth))

  function setPanelEl(el: HTMLElement | null) {
    elRef.current = el
    if (el) el.style.width = `${widthRef.current}px`
  }

  function onResizeStart(e: ReactMouseEvent) {
    e.preventDefault()
    const el = elRef.current
    if (!el) return
    const sx = e.clientX
    const w0 = el.getBoundingClientRect().width
    const mv = (ev: MouseEvent) => {
      const w = Math.min(maxWidth, Math.max(minWidth, Math.round(w0 + (ev.clientX - sx))))
      widthRef.current = w
      el.style.width = `${w}px`
    }
    const up = () => {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      try {
        localStorage.setItem(storageKey, String(widthRef.current))
      } catch {
        // 忽略
      }
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  return { setPanelEl, onResizeStart }
}
