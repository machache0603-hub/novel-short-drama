import { NODE_H, NODE_W, nodeBounds, type NodeBox, type Point } from './graph'
import type { FlowEdge } from './types'

interface LayoutNode extends NodeBox { id: string }
interface Entry {
  node: LayoutNode
  parents: string[]
  children: string[]
  rank: number
  center: number
  above: number
  below: number
  left: number
  right: number
}
const ROW_GAP = 80
const COLUMN_GAP = 140
const GROUP_GAP = 120
const MARGIN = 80

function midpoint(ids: string[], entries: Map<string, Entry>, fallback: number) {
  if (!ids.length) return fallback
  let first = Infinity
  let last = -Infinity
  for (const id of ids) {
    const center = entries.get(id)!.center
    first = Math.min(first, center)
    last = Math.max(last, center)
  }
  return (first + last) / 2
}

// 将期望中心投影到有间距的有序列上。合并相邻冲突组后一起平移，
// 两个同级子任务会对称分布在父任务两侧，而不是只向下挤开。
function placeColumn(column: Entry[], desired: number[]) {
  const offsets: number[] = []
  const groups: { start: number; end: number; sum: number; count: number }[] = []
  for (let i = 0; i < column.length; i++) {
    offsets[i] = i ? offsets[i - 1] + column[i - 1].below + ROW_GAP + column[i].above : 0
    groups.push({ start: i, end: i, sum: desired[i] - offsets[i], count: 1 })
    while (groups.length > 1) {
      const right = groups[groups.length - 1]
      const left = groups[groups.length - 2]
      if (left.sum / left.count <= right.sum / right.count) break
      left.end = right.end
      left.sum += right.sum
      left.count += right.count
      groups.pop()
    }
  }
  for (const group of groups) {
    const center = group.sum / group.count
    for (let i = group.start; i <= group.end; i++) column[i].center = center + offsets[i]
  }
}

// 仅计算位置：连线方向用于视觉层级，版本连线也参与排布，不改写执行依赖。
// 无递归遍历；重复接口连线去重，悬空连线忽略，环图原样保留并交给调用方提示。
export function layoutWorkflow(nodes: readonly LayoutNode[], edges: readonly FlowEdge[]): { positions: Map<string, Point>; cycle: boolean } {
  const entries = new Map<string, Entry>()
  for (const node of nodes) {
    const bounds = nodeBounds({ ...node, x: 0, y: 0 })
    const halfHeight = (node.height ?? NODE_H) / 2
    entries.set(node.id, {
      node, parents: [], children: [], rank: 0, center: 0,
      above: halfHeight - bounds.top,
      below: bounds.bottom - halfHeight,
      left: -bounds.left, right: bounds.right,
    })
  }
  const seen = new Map<string, Set<string>>()
  for (const edge of edges) {
    const from = entries.get(edge.from)
    const to = entries.get(edge.to)
    if (!from || !to) continue
    const targets = seen.get(edge.from) ?? new Set<string>()
    if (targets.has(edge.to)) continue
    targets.add(edge.to)
    seen.set(edge.from, targets)
    from.children.push(edge.to)
    to.parents.push(edge.from)
  }
  const remaining = new Map(Array.from(entries, ([id, entry]) => [id, entry.parents.length]))
  const roots = Array.from(entries.values()).filter((entry) => !entry.parents.length)
  const queue = roots.slice()
  for (let i = 0; i < queue.length; i++) {
    const entry = queue[i]
    for (const id of entry.children) {
      const child = entries.get(id)!
      child.rank = Math.max(child.rank, entry.rank + 1)
      const count = remaining.get(id)! - 1
      remaining.set(id, count)
      if (!count) queue.push(child)
    }
  }
  if (queue.length !== entries.size) return { positions: new Map(), cycle: true }

  // 每个节点选取最近层级的主父节点，建立稳定的分支顺序；共享下游仍只出现一次。
  const primaryChildren = new Map<string, Entry[]>()
  for (const entry of queue) {
    let primary: Entry | undefined
    for (const id of entry.parents) {
      const parent = entries.get(id)!
      if (!primary || parent.rank > primary.rank) primary = parent
    }
    if (primary) {
      const children = primaryChildren.get(primary.node.id) ?? []
      children.push(entry)
      primaryChildren.set(primary.node.id, children)
    }
  }
  const order = new Map<string, number>()
  const stack = roots.slice().reverse()
  while (stack.length) {
    const entry = stack.pop()!
    order.set(entry.node.id, order.size)
    const children = primaryChildren.get(entry.node.id) ?? []
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i])
  }

  // 全图共享列宽，使独立任务组的同级任务也处于同一列，预留实际接口占用空间。
  const columns: { left: number; right: number; x: number }[] = []
  for (const entry of entries.values()) {
    const column = columns[entry.rank] ?? { left: 0, right: 0, x: 0 }
    column.left = Math.max(column.left, entry.left)
    column.right = Math.max(column.right, entry.right, entry.node.width ?? NODE_W)
    columns[entry.rank] = column
  }
  for (let i = 0; i < columns.length; i++) {
    const previous = columns[i - 1]
    columns[i].x = (previous ? previous.x + previous.right + COLUMN_GAP : MARGIN) + columns[i].left
  }

  const positions = new Map<string, Point>()
  const visited = new Set<string>()
  let groupTop = MARGIN
  for (const start of entries.values()) {
    if (visited.has(start.node.id)) continue
    const component = [start]
    visited.add(start.node.id)
    for (let i = 0; i < component.length; i++) {
      for (const id of [...component[i].parents, ...component[i].children]) {
        if (visited.has(id)) continue
        visited.add(id)
        component.push(entries.get(id)!)
      }
    }
    const layers: Entry[][] = []
    for (const entry of component) (layers[entry.rank] ??= []).push(entry)
    for (const layer of layers) {
      layer.sort((a, b) => order.get(a.node.id)! - order.get(b.node.id)!)
      placeColumn(layer, layer.map(() => 0))
    }
    // 往返放置兼顾分支与汇合；最后一次从右向左使父任务居中于其子任务。
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 1; i < layers.length; i++) {
        placeColumn(layers[i], layers[i].map((entry) => midpoint(entry.parents, entries, entry.center)))
      }
      for (let i = layers.length - 2; i >= 0; i--) {
        placeColumn(layers[i], layers[i].map((entry) => midpoint(entry.children, entries, entry.center)))
      }
    }
    let top = Infinity
    let bottom = -Infinity
    for (const entry of component) {
      top = Math.min(top, entry.center - entry.above)
      bottom = Math.max(bottom, entry.center + entry.below)
    }
    for (const entry of component) {
      positions.set(entry.node.id, {
        x: Math.round(columns[entry.rank].x * 1000) / 1000,
        y: Math.round((groupTop + entry.center - top - (entry.node.height ?? NODE_H) / 2) * 1000) / 1000,
      })
    }
    groupTop += bottom - top + GROUP_GAP
  }
  return { positions, cycle: false }
}

export function applyNodePositions<T extends { id: string; x: number; y: number }>(nodes: T[], positions: ReadonlyMap<string, Point>): T[] {
  let changed = false
  const placed = nodes.map((node) => {
    const position = positions.get(node.id)
    if (!position || (node.x === position.x && node.y === position.y)) return node
    changed = true
    return { ...node, ...position }
  })
  return changed ? placed : nodes
}
