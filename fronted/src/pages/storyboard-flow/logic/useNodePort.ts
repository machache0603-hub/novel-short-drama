import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { KeyboardEvent, MouseEvent, SyntheticEvent } from 'react'
import type { NodePortView, PortDirection } from './types'
import { portSide } from './nodePorts'
import { CANVAS_PORT_OUTSET } from './canvasConnections'

export type PortContextMenuHandler = (event: MouseEvent | KeyboardEvent, nodeId: string, direction: PortDirection, portId: string) => void

export function useNodePort(nodeId: string, port: NodePortView, direction: PortDirection, onStart: (event: MouseEvent, id: string, portId: string) => void, onOpenMenu: PortContextMenuHandler, laneSize = 160) {
  const dragging = useRef(false)
  const element = useRef<HTMLSpanElement | null>(null)
  const follow = useRef({ x: 0, y: 0 })
  const cleanupReset = useRef<(() => void) | null>(null)
  const setPortEl = useCallback((el: HTMLSpanElement | null) => {
    element.current = el
    if (el) {
      const zoom = Number(el.closest<HTMLElement>('[data-canvas-connecting]')?.dataset.canvasZoom) || 1
      el.style.setProperty('--port-inverse', String(1 / zoom))
    }
  }, [])
  useLayoutEffect(() => {
    const el = element.current
    if (!el) return
    el.style.setProperty('--port-offset', `${port.offset}px`)
    // The canvas exposes one connector per side. Its geometry is already known,
    // so mounting many cards must not force layout once for every connector.
    el.style.setProperty('--port-lane', `${laneSize}px`)
  }, [port.offset, laneSize])
  const side = portSide(port, direction)
  const resetFollow = useCallback(() => {
    dragging.current = false
    cleanupReset.current?.()
    cleanupReset.current = null
    if (follow.current.x === 0 && follow.current.y === 0) return
    follow.current = { x: 0, y: 0 }
    const el = element.current
    if (!el) return
    el.style.setProperty('--follow-x', '0px'); el.style.setProperty('--follow-y', '0px')
  }, [])
  function listenForReset() {
    if (cleanupReset.current || typeof window === 'undefined') return
    // Only the hovered/dragged connector needs global gesture cleanup. Idle
    // cards install no listeners and do no work on every mouseup or keydown.
    window.addEventListener('mouseup', resetFollow, true)
    window.addEventListener('blur', resetFollow)
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') resetFollow() }
    window.addEventListener('keydown', escape)
    cleanupReset.current = () => { window.removeEventListener('mouseup', resetFollow, true); window.removeEventListener('blur', resetFollow); window.removeEventListener('keydown', escape) }
  }
  useEffect(() => () => cleanupReset.current?.(), [])
  function onMouseMove(event: MouseEvent) {
    const el = element.current
    if (!el || dragging.current || port.connections.length || el.closest('[data-canvas-connecting="true"]')) return
    const rect = el.getBoundingClientRect(), scale = rect.width / el.offsetWidth
    const vertical = side === 'left' || side === 'right'
    const centerX = rect.left + rect.width / 2 + (vertical ? (side === 'left' ? -CANVAS_PORT_OUTSET : CANVAS_PORT_OUTSET) : 0)
    const centerY = rect.top + rect.height / 2 + (!vertical ? (side === 'top' ? -CANVAS_PORT_OUTSET : CANVAS_PORT_OUTSET) : 0)
    const x = Math.max(-20, Math.min(20, event.clientX - centerX)) * .18 / scale
    const y = Math.max(-40, Math.min(40, event.clientY - centerY)) * .18 / scale
    if (x === follow.current.x && y === follow.current.y) return
    follow.current = { x, y }
    el.style.setProperty('--follow-x', `${x}px`); el.style.setProperty('--follow-y', `${y}px`)
    listenForReset()
  }
  function onMouseLeave(event: MouseEvent) { if (!event.buttons || !dragging.current) resetFollow() }
  function onMouseDown(event: MouseEvent) {
    event.stopPropagation()
    if (event.button === 0) { resetFollow(); dragging.current = true; listenForReset(); onStart(event, nodeId, port.id) }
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
  return { setPortEl, onMouseMove, onMouseLeave, onMouseDown, onContextMenu: openMenu, onKeyDown, onDoubleClick: stopEvent, side, title: `${port.name}${port.connections.length ? '\n' + port.connections.join('\n') : '\n未连接'}\n拖到其他任务，接入${side === 'right' ? '左' : '右'}侧连接点；当前任务作为上游` }
}
