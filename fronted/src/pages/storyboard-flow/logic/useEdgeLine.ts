import { useCallback, type KeyboardEvent, type MouseEvent } from 'react'
import type { EdgeView } from './types'

export type EdgeActionEvent = MouseEvent<SVGGElement> | KeyboardEvent<SVGGElement>
export type EdgeActionHandler = (event: EdgeActionEvent, index: number) => void

export interface EdgeLineProps {
  edge: EdgeView
  index: number
  register: (index: number) => (el: SVGGElement | null) => void
  onSelect: EdgeActionHandler
  onContextMenu: EdgeActionHandler
}
export function useEdgeLine({ index, register, onSelect, onContextMenu }: EdgeLineProps) {
  const setEdgeEl = useCallback((el: SVGGElement | null) => register(index)(el), [register, index])
  const onMouseDown = useCallback((event: MouseEvent<SVGGElement>) => event.stopPropagation(), [])
  const onClick = useCallback((event: MouseEvent<SVGGElement>) => onSelect(event, index), [onSelect, index])
  const openMenu = useCallback((event: MouseEvent<SVGGElement>) => onContextMenu(event, index), [onContextMenu, index])
  const onKeyDown = useCallback((event: KeyboardEvent<SVGGElement>) => {
    if (event.key === 'Enter' || event.key === ' ') onSelect(event, index)
    else if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') onContextMenu(event, index)
  }, [onSelect, onContextMenu, index])
  return { setEdgeEl, onMouseDown, onClick, openMenu, onKeyDown }
}
export function equalEdgeLine(a: EdgeLineProps, b: EdgeLineProps) {
  return a.index === b.index && a.register === b.register && a.onSelect === b.onSelect && a.onContextMenu === b.onContextMenu && a.edge.d === b.edge.d && a.edge.kind === b.edge.kind && a.edge.version === b.edge.version && a.edge.selected === b.edge.selected && a.edge.inputHighlighted === b.edge.inputHighlighted
}
