import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react'
export function useCanvasToolbarMenu() {
  const root = useRef<HTMLDetailsElement | null>(null)
  function setMenuEl(el: HTMLDetailsElement | null) { root.current = el }
  useEffect(() => {
    function outside(event: PointerEvent) { if (root.current && event.target instanceof Node && !root.current.contains(event.target)) root.current.open = false }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  function onKeyDown(event: KeyboardEvent) { if (event.key === 'Escape' && root.current?.open) { event.preventDefault(); event.stopPropagation(); root.current.open = false; root.current.querySelector('summary')?.focus() } }
  function onClick(event: MouseEvent) { const target = event.target as HTMLElement; if (target.closest('button') && !target.closest('[aria-label="删除工作流操作"]') && root.current) root.current.open = false }
  return { setMenuEl, onKeyDown, onClick }
}
