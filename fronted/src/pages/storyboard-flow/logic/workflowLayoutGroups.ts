import { nodeBounds, type NodeBox, type Point } from './graph'
import type { FlowEdge, FlowGroup } from './types'
import { GROUP_INSET_BOTTOM, GROUP_INSET_TOP, GROUP_INSET_X, GROUP_MIN_WIDTH } from './workflowGroups'

export interface LayoutNode extends NodeBox { id: string }
export interface LayoutResult { positions: Map<string, Point>; cycle: boolean }
export type LayoutAlgorithm = (nodes: readonly LayoutNode[], edges: readonly FlowEdge[]) => LayoutResult

interface LayoutUnit {
  box: LayoutNode
  members: { id: string; offset: Point }[]
}

// Reserve each group's expanded frame, even while folded: unfolding must not cover
// another task. These insets match workflowGroups.groupViews.
function groupedUnit(id: string, members: LayoutNode[], positions: ReadonlyMap<string, Point>): LayoutUnit {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (const member of members) {
    const bounds = nodeBounds({ ...member, ...positions.get(member.id)! })
    left = Math.min(left, bounds.left)
    right = Math.max(right, bounds.right)
    top = Math.min(top, bounds.top)
    bottom = Math.max(bottom, bounds.bottom)
  }
  const origin = { x: left - GROUP_INSET_X, y: top - GROUP_INSET_TOP }
  return {
    box: { id, x: 0, y: 0, width: Math.max(GROUP_MIN_WIDTH, right - left + GROUP_INSET_X * 2), height: Math.max(100, bottom - top + GROUP_INSET_TOP + GROUP_INSET_BOTTOM) },
    members: members.map(member => ({ id: member.id, offset: {
      x: positions.get(member.id)!.x - origin.x,
      y: positions.get(member.id)!.y - origin.y,
    } })),
  }
}

// Groups are spatial containers rather than execution nodes. Arrange their members
// first, then place the containers beside the ungrouped nodes without touching IDs,
// group membership, folding state or the actual edges.
export function layoutGroupedWorkflow(nodes: readonly LayoutNode[], edges: readonly FlowEdge[], groups: readonly FlowGroup[], layout: LayoutAlgorithm): LayoutResult {
  const original = layout(nodes, edges)
  if (original.cycle || !groups.length || !nodes.length) return original

  const nodeIds = new Set(nodes.map(node => node.id))
  const owner = new Map<string, FlowGroup>()
  for (const group of groups) {
    for (const id of group.nodeIds) if (nodeIds.has(id) && !owner.has(id)) owner.set(id, group)
  }
  if (!owner.size) return original
  const members = new Map<FlowGroup, LayoutNode[]>()
  for (const node of nodes) {
    const group = owner.get(node.id)
    if (!group) continue
    const list = members.get(group) ?? []
    list.push(node)
    members.set(group, list)
  }
  const innerEdges = new Map<FlowGroup, FlowEdge[]>()
  for (const edge of edges) {
    const group = owner.get(edge.from)
    if (!group || group !== owner.get(edge.to)) continue
    const list = innerEdges.get(group) ?? []
    list.push(edge)
    innerEdges.set(group, list)
  }

  const units: LayoutUnit[] = [], byNode = new Map<string, string>()
  // Units follow the original node array, so repeated arrangement cannot reorder
  // them merely because coordinates or group names changed.
  for (const node of nodes) {
    if (byNode.has(node.id)) continue
    const unitId = `layout-unit:${units.length}`
    const group = owner.get(node.id)
    if (group) {
      const groupMembers = members.get(group)!
      const inside = layout(groupMembers, innerEdges.get(group) ?? [])
      if (inside.cycle) return original
      const unit = groupedUnit(unitId, groupMembers, inside.positions)
      for (const member of groupMembers) byNode.set(member.id, unitId)
      units.push(unit)
    } else {
      byNode.set(node.id, unitId)
      units.push({ box: { ...node, id: unitId, x: 0, y: 0 }, members: [{ id: node.id, offset: { x: 0, y: 0 } }] })
    }
  }
  const outerEdges: FlowEdge[] = []
  for (const edge of edges) {
    const from = byNode.get(edge.from), to = byNode.get(edge.to)
    if (from && to && from !== to) outerEdges.push({ from, to, kind: edge.kind })
  }
  const boxes = units.map(unit => unit.box)
  const outside = layout(boxes, outerEdges)
  // A valid DAG can become cyclic when a group straddles an outside task
  // (A1 -> B -> A2, with A1/A2 grouped). Pack the containers instead of reporting
  // a false execution cycle or scattering the group's members across the canvas.
  const placed = outside.cycle ? layout(boxes, []) : outside
  const positions = new Map<string, Point>()
  for (const unit of units) {
    const position = placed.positions.get(unit.box.id)!
    for (const member of unit.members) positions.set(member.id, {
      x: Math.round((position.x + member.offset.x) * 1000) / 1000,
      y: Math.round((position.y + member.offset.y) * 1000) / 1000,
    })
  }
  return { positions, cycle: false }
}
