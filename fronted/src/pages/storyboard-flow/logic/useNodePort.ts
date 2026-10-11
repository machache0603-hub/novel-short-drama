import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { KeyboardEvent, MouseEvent, SyntheticEvent } from 'react'
import type { NodePortView, PortDirection } from './types'
import { portSide } from './nodePorts'

export type PortContextMenuHandler = (event: MouseEvent | KeyboardEvent, nodeId: string, direction: PortDirection, portId: string) => void

export function useNodePort(nodeId: string, port: NodePortView, direction: PortDirection, onStart: (event: MouseEvent, id: string, portId: string) => void, onOpenMenu: PortContextMenuHandler) {
  const dragging = useRef(false)
  const element = useRef<HTMLSpanElement | null>(null)
  const setPortEl = useCallback((el: HTMLSpanElement | null) => { element.current = el }, [])
  useLayoutEffect(() => {
    const el = element.current
    if (!el) return
    el.style.setProperty('--port-offset', `${port.offset}px`)
    const node = el.closest<HTMLElement>('[data-node-id]')
    const side = portSide(port, direction)
    const count = node?.querySelectorAll(`[data-port-side="${side}"]`).length ?? 1
    el.style.setProperty('--port-lane', `${(side === 'left' || side === 'right' ? node?.offsetHeight : node?.offsetWidth) ?? 160}px`)
    if (count > 1) el.style.setProperty('--port-lane', `${((side === 'left' || side === 'right' ? node?.offsetHeight : node?.offsetWidth) ?? 160) / count}px`)
  }, [port, direction])
  const side = portSide(port, direction)
  function resetFollow() {
    dragging.current = false
    const el = element.current
    if (!el) return
    el.style.setProperty('--follow-x', '0px'); el.style.setProperty('--follow-y', '0px')
  }
  useEffect(() => {
    window.addEventListener('mouseup', resetFollow, true)
    window.addEventListener('blur', resetFollow)
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') resetFollow() }
    window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('mouseup', resetFollow, true); window.removeEventListener('blur', resetFollow); window.removeEventListener('keydown', escape) }
  }, [])
  function onMouseMove(event: MouseEvent) {
    const el = element.current
    if (!el || dragging.current) return
    const rect = el.getBoundingClientRect(), scale = rect.width / el.offsetWidth
    const vertical = side === 'left' || side === 'right'
    const centerX = rect.left + rect.width / 2 + (vertical ? (side === 'left' ? -22 : 22) : 0)
    const centerY = rect.top + rect.height / 2 + (!vertical ? (side === 'top' ? -22 : 22) : 0)
    const x = Math.max(-20, Math.min(20, event.clientX - centerX)) * .18 / scale
    const y = Math.max(-40, Math.min(40, event.clientY - centerY)) * .18 / scale
    el.style.setProperty('--follow-x', `${x}px`); el.style.setProperty('--follow-y', `${y}px`)
  }
  function onMouseLeave(event: MouseEvent) { if (!event.buttons || !dragging.current) resetFollow() }
  function onMouseDown(event: MouseEvent) {
    event.stopPropagation()
    if (event.button === 0) { dragging.current = true; onStart(event, nodeId, port.id) }
  }
  function openMenu(event: MouseEvent | KeyboardEvent) {
    event.preventDefault()
    event.stopPropagation()
    // 取消菜单后焦点回到当前连接点，避免键盘操作落到整个任务块。
    element.current?.focus({ preventScroll: true })
    onOpenMenu(event, nodeId, direction, port.id)
  }
  function onKeyDown(event: KeyboardEvent) {
    if (['Enter', ' ', 'ContextMenu', 'Delete', 'Backspace'].includes(event.key) || (event.shiftKey && event.key === 'F10')) openMenu(event)
  }
  function stopEvent(event: SyntheticEvent) { event.stopPropagation() }
  return { setPortEl, onMouseMove, onMouseLeave, onMouseDown, onContextMenu: openMenu, onKeyDown, onDoubleClick: stopEvent, side, title: `${port.name}${port.connections.length ? '\n' + port.connections.join('\n') : '\n未连接'}\n拖向其他任务连接点，自动确定流向` }
}
