import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
export function useCanvasCreateMenu() {
  const delay = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(delay.current), [])
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement | null>(null), popup = useRef<HTMLDivElement | null>(null)
  function setTriggerEl(el: HTMLButtonElement | null) { trigger.current = el }
  function setPopupEl(el: HTMLDivElement | null) { popup.current = el }
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !popup.current?.contains(event.target)) setOpen(false)
    }
    function close() { setOpen(false) }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', close)
    return () => { document.removeEventListener('pointerdown', outside); window.removeEventListener('resize', close) }
  }, [open])
  useLayoutEffect(() => {
    if (!open || !trigger.current || !popup.current) return
    const a = trigger.current.getBoundingClientRect(), p = popup.current
    p.style.left = `${a.right + 4 + p.offsetWidth < innerWidth ? a.right + 4 : Math.max(8, a.left - p.offsetWidth - 4)}px`
    p.style.top = `${Math.max(8, Math.min(a.top - 4, innerHeight - p.offsetHeight - 8))}px`
  }, [open])
  function show() { clearTimeout(delay.current); setOpen(true) }
  function hide() { delay.current = setTimeout(() => setOpen(false), 160) }
  function close() { clearTimeout(delay.current); setOpen(false) }
  function toggle() { clearTimeout(delay.current); setOpen(value => !value) }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); setOpen(true); requestAnimationFrame(() => popup.current?.querySelector<HTMLButtonElement>('button')?.focus()) }
    if (open && (event.key === 'ArrowLeft' || event.key === 'Escape')) { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus() }
    if (popup.current?.contains(event.target as Node) && ['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation()
      const items = Array.from(popup.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(button => button.closest('[role=menu]') === popup.current)
      const current = items.indexOf(document.activeElement as HTMLButtonElement)
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
      items[index]?.focus()
    }
  }
  return { open, setTriggerEl, setPopupEl, show, hide, toggle, close, onKeyDown }
}
