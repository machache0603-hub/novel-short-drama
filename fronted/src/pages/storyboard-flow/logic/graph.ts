// 画布几何与图计算(纯函数)。
import type { FlowEdge, PortDirection, PortSide } from './types'
import { portSide } from './nodePorts'

// 普通节点的默认尺寸；图片节点加载后按图片比例派生高度。
export const NODE_W = 204
export const NODE_H = 160
export const IMAGE_BORDER_W = 1
const EDGE_ARROW_GAP = 9 // 箭头停在输入端口外侧,避免被端口圆点遮挡

export interface Point {
  x: number
  y: number
}

export interface Size { width: number; height: number }
export interface NodeBox extends Point {
  width?: number
  height?: number
  inputPorts?: { id: string; offset: number; side?: PortSide }[]
  outputPorts?: { id: string; offset: number; side?: PortSide }[]
}

export interface PortAnchor extends Point { nx: number; ny: number }

export function portAnchor(box: NodeBox, direction: PortDirection, id?: string): PortAnchor | undefined {
  const ports = direction === 'input' ? box.inputPorts : box.outputPorts
  const port = ports ? (id ? ports.find((item) => item.id === id) : ports[0]) : { offset: (box.height ?? NODE_H) / 2, side: undefined }
  if (!port) return undefined
  switch (portSide(port, direction)) {
    case 'left': return { x: box.x, y: box.y + port.offset, nx: -1, ny: 0 }
    case 'right': return { x: box.x + (box.width ?? NODE_W), y: box.y + port.offset, nx: 1, ny: 0 }
    case 'top': return { x: box.x + port.offset, y: box.y, nx: 0, ny: -1 }
    case 'bottom': return { x: box.x + port.offset, y: box.y + (box.height ?? NODE_H), nx: 0, ny: 1 }
  }
}

// 密集接口可能超出卡片边缘，四个方向的视口裁剪都必须包含连接点。
export function nodeBounds(box: NodeBox) {
  const bounds = { left: box.x, right: box.x + (box.width ?? NODE_W), top: box.y, bottom: box.y + (box.height ?? NODE_H) }
  for (const direction of ['input', 'output'] as const) {
    for (const port of (direction === 'input' ? box.inputPorts : box.outputPorts) ?? []) {
      const anchor = portAnchor(box, direction, port.id)
      if (!anchor) continue
      bounds.left = Math.min(bounds.left, anchor.x - 7)
      bounds.right = Math.max(bounds.right, anchor.x + 7)
      bounds.top = Math.min(bounds.top, anchor.y - 7)
      bounds.bottom = Math.max(bounds.bottom, anchor.y + 7)
    }
  }
  return bounds
}

export function imageNodeSize(natural?: Size): Size {
  if (!natural || !Number.isFinite(natural.width) || !Number.isFinite(natural.height) || natural.width <= 0 || natural.height <= 0) return { width: NODE_W, height: NODE_H }
  return { width: NODE_W, height: (NODE_W - IMAGE_BORDER_W * 2) * natural.height / natural.width + IMAGE_BORDER_W * 2 }
}

export function nodeCenter(box: NodeBox): Point {
  return { x: box.x + (box.width ?? NODE_W) / 2, y: box.y + (box.height ?? NODE_H) / 2 }
}

export function overlapsBox(node: NodeBox, box: { left: number; top: number; right: number; bottom: number }) {
  return node.x < box.right && node.x + (node.width ?? NODE_W) > box.left && node.y < box.bottom && node.y + (node.height ?? NODE_H) > box.top
}

function curvePoints(start: PortAnchor, end: PortAnchor): Point[] {
  const bend = Math.max(46, Math.min(180, Math.hypot(end.x - start.x, end.y - start.y) / 2))
  return [start, { x: start.x + start.nx * bend, y: start.y + start.ny * bend }, { x: end.x + end.nx * bend, y: end.y + end.ny * bend }, end]
}

function edgePoints(a: NodeBox, b: NodeBox, fromPort?: string, toPort?: string, fromSide?: PortSide, toSide?: PortSide) {
  const start = fromSide ? sideAnchor(a, fromSide) : portAnchor(a, 'output', fromPort)
  const target = toSide ? sideAnchor(b, toSide) : portAnchor(b, 'input', toPort)
  if (!start || !target) return undefined
  return curvePoints(start, { ...target, x: target.x + target.nx * EDGE_ARROW_GAP, y: target.y + target.ny * EDGE_ARROW_GAP })
}

function curvePath(points?: Point[]): string {
  if (!points) return ''
  const [start, first, last, end] = points
  return `M${start.x} ${start.y} C${first.x} ${first.y} ${last.x} ${last.y} ${end.x} ${end.y}`
}

// 控制点的包围盒包含整条贝塞尔曲线，避免向上/向下绕行的连线被提前卸载。
export function edgeBounds(a?: NodeBox, b?: NodeBox, fromPort?: string, toPort?: string, fromSide?: PortSide, toSide?: PortSide) {
  if (!a || !b) return undefined
  const points = edgePoints(a, b, fromPort, toPort, fromSide, toSide)
  if (!points) return undefined
  const first = nodeBounds(a); const second = nodeBounds(b)
  return {
    left: Math.min(first.left, second.left, ...points.map((point) => point.x)),
    right: Math.max(first.right, second.right, ...points.map((point) => point.x)),
    top: Math.min(first.top, second.top, ...points.map((point) => point.y)),
    bottom: Math.max(first.bottom, second.bottom, ...points.map((point) => point.y)),
  }
}

// 曲线从输出所在边向外出发，再沿输入所在边的法线进入；不再固定为从右到左。
export function edgePath(a: NodeBox | undefined, b: NodeBox | undefined, fromPort?: string, toPort?: string, fromSide?: PortSide, toSide?: PortSide): string {
  return a && b ? curvePath(edgePoints(a, b, fromPort, toPort, fromSide, toSide)) : ''
}

// edgePathTo 从节点输出锚点到任意画布坐标(拖拽连线时的虚影引导线)
export function edgePathTo(a: NodeBox, x2: number, y2: number, fromPort?: string, fromSide?: PortSide): string {
  const start = fromSide ? sideAnchor(a, fromSide) : portAnchor(a, 'output', fromPort)
  return start ? curvePath(curvePoints(start, { x: x2, y: y2, nx: -start.nx, ny: -start.ny })) : ''
}

// wouldCycle 判断新增 from→to 后是否成环:从 to 出发若能到达 from 则成环
export function wouldCycle(edges: FlowEdge[], from: string, to: string): boolean {
  if (from === to) return true
  const adj = new Map<string, string[]>()
  edges.forEach((e) => {
    const list = adj.get(e.from) ?? []
    list.push(e.to)
    adj.set(e.from, list)
  })
  const stack = [to]
  const seen = new Set<string>()
  while (stack.length) {
    const cur = stack.pop() as string
    if (cur === from) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    ;(adj.get(cur) ?? []).forEach((n) => stack.push(n))
  }
  return false
}

export function fmtTokens(n: number): string {
  if (n <= 0) return '—'
  if (n >= 1000) return `${Math.round(n / 100) / 10}k tok`
  return `${n} tok`
}

export function fmtDuration(ms: number): string {
  if (ms <= 0) return '—'
  const s = ms / 1000
  if (s >= 60) return `${Math.floor(s / 60)}分${Math.round(s % 60)}秒`
  return `${s.toFixed(1)}s`
}

export function sideAnchor(box: NodeBox, side: PortSide): PortAnchor {
  return { x: box.x + (side === 'right' ? (box.width ?? NODE_W) : 0), y: box.y + (box.height ?? NODE_H) / 2, nx: side === 'right' ? 1 : -1, ny: 0 }
}
