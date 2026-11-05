import { useCallback, useEffect, useRef } from 'react'

function focusableControls(dialog: HTMLElement) {
 return Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]')).filter(element => {
  if (element.tabIndex < 0 || !element.getClientRects().length) return false
  for (let parent = element.parentElement; parent && parent !== dialog; parent = parent.parentElement) {
   if (parent instanceof HTMLDetailsElement && !parent.open && element !== parent.querySelector(':scope > summary')) return false
  }
  return true
 })
}

export function useModelPricingDialog(open: boolean, close: () => void) {
 const dialog = useRef<HTMLElement | null>(null)
 const previousFocus = useRef<HTMLElement | null>(null)
 const setDialogEl = useCallback((element: HTMLElement | null) => {
  const previous = dialog.current
  dialog.current = element
  if (element && !previous) {
   previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
   element.querySelector<HTMLButtonElement>('[data-dialog-close]')?.focus({ preventScroll: true })
  } else if (!element && previous && previousFocus.current?.isConnected) previousFocus.current.focus({ preventScroll: true })
 }, [])
 useEffect(() => {
  if (!open) return
  const overflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  return () => { document.body.style.overflow = overflow }
 }, [open])
 useEffect(() => {
  if (!open) return
  const onKeyDown = (event: KeyboardEvent) => {
   const panel = dialog.current
   if (!panel) return
   if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
   if (event.key !== 'Tab') return
   const controls = focusableControls(panel)
   const first = controls[0], last = controls.at(-1)
   if (!controls.length) { event.preventDefault(); panel.focus(); return }
   if (!panel.contains(document.activeElement) || (event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
    event.preventDefault()
    ;(event.shiftKey ? last : first)?.focus()
   }
  }
  document.addEventListener('keydown', onKeyDown, true)
  return () => document.removeEventListener('keydown', onKeyDown, true)
 }, [open, close])
 return setDialogEl
}
