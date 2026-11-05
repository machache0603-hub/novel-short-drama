import { NODE_H, NODE_W, nodeBounds, type Point } from './graph'
import type { FlowEdge, FlowGroup } from './types'
import { layoutGroupedWorkflow, type LayoutNode, type LayoutResult } from './workflowLayoutGroups'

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

interface OrderVertex {
  entry?: Entry
  rank: number
  order: number
  parents: OrderVertex[]
  children: OrderVertex[]
}

// 长边只在排序时拆为相邻层的虚拟点，不创建画布任务或更改真实连线。
// 限制辅助点总量，避免密集大图因跨层边膨胀；超额边仍参与邻居重排。
function orderLayers(layers: Entry[][], initial: ReadonlyMap<string, number>) {
  const byId = new Map<string, OrderVertex>()
  const ordered: OrderVertex[][] = layers.map(layer => layer.map(entry => {
    const vertex: OrderVertex = { entry, rank: entry.rank, order: initial.get(entry.node.id)!, parents: [], children: [] }
    byId.set(entry.node.id, vertex)
    return vertex
  }))
  let virtualCount = 0
  for (const entry of layers.flat()) {
    const from = byId.get(entry.node.id)!
    for (const childId of entry.children) {
      const to = byId.get(childId)!
      let previous = from
      if (virtualCount + to.rank - from.rank - 1 <= 12000) {
        for (let rank = from.rank + 1; rank < to.rank; rank++) {
          const vertex: OrderVertex = { rank, order: from.order, parents: [previous], children: [] }
          ordered[rank].push(vertex)
          previous.children.push(vertex)
          previous = vertex
          virtualCount++
        }
      }
      previous.children.push(to)
      to.parents.push(previous)
    }
  }
  for (const layer of ordered) layer.sort((a, b) => a.order - b.order)
  function indexLayers() { for (const layer of ordered) layer.forEach((vertex, index) => { vertex.order = index }) }
  indexLayers()
  // 相邻层逆序计数，批量加入同一来源的边，共用端点不算交叉。
  function crossings() {
    let total = 0
    for (let rank = 0; rank < ordered.length - 1; rank++) {
      const tree = new Int32Array(ordered[rank + 1].length + 2)
      let count = 0
      for (const vertex of ordered[rank]) {
        const targets = vertex.children.filter(child => child.rank === rank + 1)
        for (const child of targets) {
          let before = 0
          for (let at = child.order + 1; at > 0; at -= at & -at) before += tree[at]
          total += count - before
        }
        for (const child of targets) {
          for (let at = child.order + 1; at < tree.length; at += at & -at) tree[at]++
          count++
        }
      }
    }
    return total
  }
  let best = ordered.map(layer => layer.slice())
  let bestScore = crossings()
  for (let pass = 0; pass < 8 && bestScore > 0; pass++) {
    for (const forward of [true, false]) {
      for (let step = 0; step < ordered.length; step++) {
        const rank = forward ? step : ordered.length - 1 - step
        const layer = ordered[rank]
        const desired = new Map(layer.map(vertex => {
          const neighbors = forward ? vertex.parents : vertex.children
          // 比较各层的相对位置，避免宽层的索引挤压窄层。
          const value = neighbors.length ? neighbors.reduce((sum, neighbor) => sum + (neighbor.order + 0.5) / ordered[neighbor.rank].length, 0) / neighbors.length : (vertex.order + 0.5) / layer.length
          return [vertex, value]
        }))
        layer.sort((a, b) => desired.get(a)! - desired.get(b)! || a.order - b.order)
        layer.forEach((vertex, index) => { vertex.order = index })
      }
      const score = crossings()
      if (score < bestScore) { bestScore = score; best = ordered.map(layer => layer.slice()) }
    }
  }
  for (let rank = 0; rank < layers.length; rank++) layers[rank] = best[rank].flatMap(vertex => vertex.entry ? [vertex.entry] : [])
}

interface ComponentLayout { positions: Map<string, Point>; width: number; height: number; count: number }

// 独立流程是完整的布局单元；素材和短流程按行打包，不再形成无限长的单列。
function packComponents(components: ComponentLayout[]) {
  const gap = GROUP_GAP
  let units = components.slice().sort((a, b) => Number(b.count > 1) - Number(a.count > 1))
  const orders = [units]
  if (units.length <= 256) orders.push(units.slice().sort((a, b) => Number(b.count > 1) - Number(a.count > 1) || b.width - a.width))
  const widest = Math.max(0, ...units.map(unit => unit.width))
  const area = units.reduce((sum, unit) => sum + (unit.width + gap) * (unit.height + gap), 0)
  const ideal = Math.sqrt(area * 1.6)
  let best: { units: ComponentLayout[]; offsets: Point[]; cost: number } | undefined
  function consider(offsets: Point[]) {
    let width = 0, height = 0
    units.forEach((unit, i) => {
      width = Math.max(width, offsets[i].x + unit.width)
      height = Math.max(height, offsets[i].y + unit.height)
    })
    const cost = Math.max(width / 1.6, height)
    if (!best || cost < best.cost) best = { units, offsets, cost }
  }
  for (const order of orders) {
    units = order
  for (const candidate of [widest, ideal * 0.8, ideal, ideal * 1.25]) {
    const limit = Math.max(widest, candidate)
    const offsets: Point[] = []
    let x = 0, y = 0, rowHeight = 0
    for (const unit of units) {
      if (x && x + unit.width > limit) { x = 0; y += rowHeight + gap; rowHeight = 0 }
      offsets.push({ x, y })
      x += unit.width + gap
      rowHeight = Math.max(rowHeight, unit.height)
    }
    consider(offsets)
    // 矮流程旁的空间继续放素材，避免同一行的最高流程撑出整片空白。
    // 每次从所有候选空白中扣除已放置盒，保留完整下方空间供宽组使用。
    // 大画布保留线性分行，空白碎片过多则放弃该候选，限制复杂度。
    if (units.length <= 256) {
      let free = [{ x: 0, y: 0, width: limit + gap, height: units.reduce((sum, unit) => sum + unit.height + gap, 0) }]
      const packed: Point[] = []
      for (const unit of units) {
        const width = unit.width + gap, height = unit.height + gap
        let index = -1
        for (let i = 0; i < free.length; i++) {
          const rect = free[i]
          if (rect.width + 0.001 < width || rect.height + 0.001 < height) continue
          if (index < 0 || rect.y < free[index].y || (rect.y === free[index].y && rect.x < free[index].x)) index = i
        }
        if (index < 0) break
        const spot = free[index]
        packed.push({ x: spot.x, y: spot.y })
        const right = spot.x + width, bottom = spot.y + height
        const split = free.flatMap(rect => {
          const farX = rect.x + rect.width, farY = rect.y + rect.height
          if (rect.x >= right || farX <= spot.x || rect.y >= bottom || farY <= spot.y) return [rect]
          const parts: typeof free = []
          if (rect.x < spot.x) parts.push({ ...rect, width: spot.x - rect.x })
          if (farX > right) parts.push({ ...rect, x: right, width: farX - right })
          if (rect.y < spot.y) parts.push({ ...rect, height: spot.y - rect.y })
          if (farY > bottom) parts.push({ ...rect, y: bottom, height: farY - bottom })
          return parts
        })
        if (split.length > 256) { packed.length = 0; break }
        free = split.filter((rect, i) => !split.some((outer, j) => i !== j &&
          outer.x <= rect.x && outer.y <= rect.y && outer.x + outer.width >= rect.x + rect.width && outer.y + outer.height >= rect.y + rect.height &&
          (j < i || outer.x < rect.x || outer.y < rect.y || outer.width > rect.width || outer.height > rect.height)))
      }
      if (packed.length === units.length) consider(packed)
    }
  }
  }
  const positions = new Map<string, Point>()
  best!.units.forEach((unit, i) => {
    const offset = best!.offsets[i]
    for (const [id, position] of unit.positions) positions.set(id, {
      x: Math.round((MARGIN + offset.x + position.x) * 1000) / 1000,
      y: Math.round((MARGIN + offset.y + position.y) * 1000) / 1000,
    })
  })
  return positions
}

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
function layoutUngroupedWorkflow(nodes: readonly LayoutNode[], edges: readonly FlowEdge[]): LayoutResult {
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

  const components: ComponentLayout[] = []
  const visited = new Set<string>()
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
    orderLayers(layers, order)
    const columns: { left: number; right: number; x: number }[] = []
    for (const entry of component) {
      const column = columns[entry.rank] ?? { left: 0, right: 0, x: 0 }
      column.left = Math.max(column.left, entry.left)
      column.right = Math.max(column.right, entry.right, entry.node.width ?? NODE_W)
      columns[entry.rank] = column
    }
    for (let i = 0; i < columns.length; i++) {
      const previous = columns[i - 1]
      columns[i].x = (previous ? previous.x + previous.right + COLUMN_GAP : 0) + columns[i].left
    }
    for (const layer of layers) placeColumn(layer, layer.map(() => 0))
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
    const positions = new Map(component.map(entry => [entry.node.id, {
      x: columns[entry.rank].x,
      y: entry.center - top - (entry.node.height ?? NODE_H) / 2 + 24,
    }]))
    const last = columns[columns.length - 1]
    components.push({ positions, width: last.x + last.right, height: bottom - top + 24, count: component.length })
  }
  return { positions: packComponents(components), cycle: false }
}

export function layoutWorkflow(nodes: readonly LayoutNode[], edges: readonly FlowEdge[], groups: readonly FlowGroup[] = []): LayoutResult {
  return groups.length ? layoutGroupedWorkflow(nodes, edges, groups, layoutUngroupedWorkflow) : layoutUngroupedWorkflow(nodes, edges)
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
