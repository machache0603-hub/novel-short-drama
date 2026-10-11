import { overlapsBox, type NodeBox } from './graph'

export interface SelectionRect {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Return the ids whose current geometry intersects a marquee rectangle.
 * The iterable controls the result order; missing geometry is ignored.
 */
export function selectNodesInRect(
  ids: Iterable<string>,
  getBox: (id: string) => NodeBox | undefined,
  rect: SelectionRect,
): Set<string> {
  const selected = new Set<string>()
  for (const id of ids) {
    const box = getBox(id)
    if (box && overlapsBox(box, rect)) selected.add(id)
  }
  return selected
}

/**
 * Apply a Ctrl/Cmd click to the multi-selection without mutating the input.
 * When a single node is currently selected, pass it as anchorId so the first
 * modified click keeps that node in the multi-selection as well.
 */
export function toggleCtrlSelection(
  current: ReadonlySet<string>,
  id: string,
  anchorId?: string | null,
): Set<string> {
  const next = new Set(current)
  if (anchorId) next.add(anchorId)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

export interface PositionedNode {
  id: string
  x: number
  y: number
}

/**
 * Move only the selected nodes by a world-space delta. The source array and
 * unselected node objects remain untouched and the original order is kept.
 */
export function translateSelectedNodes<T extends PositionedNode>(
  nodes: readonly T[],
  selectedIds: ReadonlySet<string>,
  dx: number,
  dy: number,
): T[] {
  let changed = false
  const next = nodes.map((node) => {
    if (!selectedIds.has(node.id) || (dx === 0 && dy === 0)) return node
    changed = true
    return { ...node, x: node.x + dx, y: node.y + dy }
  })
  return changed ? next : nodes.slice()
}
