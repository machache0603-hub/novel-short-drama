import { nodeBounds, type NodeBox } from './graph'
import type { FlowGroup } from './types'

export interface GroupView extends FlowGroup { x: number; y: number; width: number; height: number; count: number }
export function pruneGroups(groups: FlowGroup[], nodeIds: ReadonlySet<string>): FlowGroup[] {
  let changed = false
  const used = new Set<string>()
  const result = groups.flatMap(group => {
    const ids = group.nodeIds.filter(id => { if (!nodeIds.has(id) || used.has(id)) return false; used.add(id); return true })
    if (!ids.length) { changed = true; return [] }
    if (ids.length === group.nodeIds.length) return [group]
    changed = true
    return [{ ...group, nodeIds: ids }]
  })
  return changed ? result : groups
}
export function groupViews(groups: FlowGroup[], nodes: (NodeBox & { id: string })[]): GroupView[] {
  const byId = new Map(nodes.map(node => [node.id, node]))
  return groups.flatMap(group => {
    const boxes = group.nodeIds.flatMap(id => { const n = byId.get(id); return n ? [nodeBounds(n)] : [] })
    if (!boxes.length) return []
    const x = Math.min(...boxes.map(b => b.left)) - 24, y = Math.min(...boxes.map(b => b.top)) - 54
    return [{ ...group, x, y, width: group.collapsed ? 240 : Math.max(280, Math.max(...boxes.map(b => b.right)) - x + 24), height: group.collapsed ? 100 : Math.max(...boxes.map(b => b.bottom)) - y + 24, count: boxes.length }]
  })
}
export function collapsedGroupIndex(groups: GroupView[]) {
  return new Map(groups.filter(group => group.collapsed).flatMap(group => group.nodeIds.map(id => [id, group] as const)))
}
