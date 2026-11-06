import { nodeBounds, type Point } from './graph'
import type { FlowGroup, FlowNode } from './types'
import type { LayoutNode, LayoutResult } from './workflowLayoutGroups'
import { workflowNodeCategory, type LayoutCategory } from './workflowCategories'

interface Unit {
  category: LayoutCategory
  width: number
  height: number
  members: { id: string; x: number; y: number }[]
}
const MARGIN = 80, GAP_X = 100, GAP_Y = 70, CATEGORY_GAP = 200, TITLE_SPACE = 30
const REGION_WIDTH = 1200, REGION_COLUMNS = 3

// 类别区域从左向右并排，同类最多三列向下延伸；创建顺序不受连线或现有坐标影响。
function pack(units: Unit[]) {
  const buckets = new Map<string, { category: LayoutCategory; units: Unit[] }>()
  for (const unit of units) {
    const bucket = buckets.get(unit.category.key) ?? { category: unit.category, units: [] }
    bucket.units.push(unit)
    buckets.set(unit.category.key, bucket)
  }
  const sections = [...buckets.values()].sort((a, b) => a.category.order - b.category.order)
  const positions = new Map<string, Point>()
  let left = 0, height = 0
  for (const section of sections) {
    let x = 0, y = 0, rowHeight = 0, columns = 0, width = 0
    for (const unit of section.units) {
      if (columns && (columns >= REGION_COLUMNS || x + unit.width > REGION_WIDTH)) {
        y += rowHeight + GAP_Y; x = 0; rowHeight = 0; columns = 0
      }
      for (const member of unit.members) positions.set(member.id, { x: left + x + member.x, y: y + member.y })
      width = Math.max(width, x + unit.width)
      x += unit.width + GAP_X
      rowHeight = Math.max(rowHeight, unit.height)
      columns++
    }
    left += width + CATEGORY_GAP
    height = Math.max(height, y + rowHeight)
  }
  return { positions, width: Math.max(0, left - CATEGORY_GAP), height }
}

export function layoutWorkflowByCategory(nodes: readonly FlowNode[], geometry: readonly LayoutNode[], groups: readonly FlowGroup[] = []): LayoutResult {
  const boxes = new Map(geometry.map(box => [box.id, box]))
  const owner = new Map<string, FlowGroup>()
  for (const group of groups) for (const id of group.nodeIds) if (boxes.has(id) && !owner.has(id)) owner.set(id, group)
  const singles = new Map<string, Unit>(), groupMembers = new Map<FlowGroup, Unit[]>()
  for (const node of nodes) {
    const box = boxes.get(node.id)
    if (!box) continue
    const b = nodeBounds({ ...box, x: 0, y: 0 })
    const unit: Unit = { category: workflowNodeCategory(node), width: b.right - b.left, height: b.bottom - b.top + TITLE_SPACE, members: [{ id: node.id, x: -b.left, y: TITLE_SPACE - b.top }] }
    singles.set(node.id, unit)
    const group = owner.get(node.id)
    if (group) {
      const members = groupMembers.get(group) ?? []
      members.push(unit)
      groupMembers.set(group, members)
    }
  }
  const units: Unit[] = [], seen = new Set<FlowGroup>()
  for (const node of nodes) {
    const group = owner.get(node.id)
    if (!group) { const unit = singles.get(node.id); if (unit) units.push(unit); continue }
    if (seen.has(group)) continue
    seen.add(group)
    const members = groupMembers.get(group)!
    const inner = pack(members)
    const category = members.every(member => member.category.key === members[0].category.key) ? members[0].category : { key: 'manual-groups', order: 10 }
    // 保留完整组框，折叠状态也预留展开后的空间，不改变手动成员关系。
    units.push({ category, width: Math.max(280, inner.width + 48), height: Math.max(100, inner.height + 78), members: [...inner.positions].map(([id, pos]) => ({ id, x: pos.x + 24, y: pos.y + 54 })) })
  }
  const packed = pack(units)
  return { cycle: false, positions: new Map([...packed.positions].map(([id, pos]) => [id, { x: Math.round((pos.x + MARGIN) * 1000) / 1000, y: Math.round((pos.y + MARGIN) * 1000) / 1000 }])) }
}
