import { nodeBounds, type NodeBox } from './graph'
import type { FlowGroup } from './types'

// 组框留白：顶部为组名栏（40px + 上下间距）再加任务块上方标题（24px），
// 避免组名栏和批次按钮压住第一行任务的名称。布局预留与此保持一致。
export const GROUP_INSET_X = 24, GROUP_INSET_TOP = 80, GROUP_INSET_BOTTOM = 24, GROUP_MIN_WIDTH = 280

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
    const x = Math.min(...boxes.map(b => b.left)) - GROUP_INSET_X, y = Math.min(...boxes.map(b => b.top)) - GROUP_INSET_TOP
    return [{ ...group, x, y, width: group.collapsed ? 240 : Math.max(GROUP_MIN_WIDTH, Math.max(...boxes.map(b => b.right)) - x + GROUP_INSET_X), height: group.collapsed ? 100 : Math.max(...boxes.map(b => b.bottom)) - y + GROUP_INSET_BOTTOM, count: boxes.length }]
  })
}
export function collapsedGroupIndex(groups: GroupView[]) {
  return new Map(groups.filter(group => group.collapsed).flatMap(group => group.nodeIds.map(id => [id, group] as const)))
}
