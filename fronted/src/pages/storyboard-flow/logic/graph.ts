// 画布几何与图计算(纯函数)。
import type { FlowEdge } from './types'

// 节点卡片为固定尺寸,连线锚点据此计算
export const NODE_W = 204
export const NODE_H = 160
const EDGE_ARROW_GAP = 9 // 箭头停在输入端口外侧,避免被端口圆点遮挡

export interface Point {
  x: number
  y: number
}

// edgePath 从 a 的右侧中点到 b 的左侧中点画三次贝塞尔曲线
export function edgePath(a: Point | undefined, b: Point | undefined): string {
  if (!a || !b) return ''
  const x1 = a.x + NODE_W
  const y1 = a.y + NODE_H / 2
  const x2 = b.x - EDGE_ARROW_GAP
  const y2 = b.y + NODE_H / 2
  const dx = Math.max(46, (x2 - x1) / 2)
  return `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`
}

// edgePathTo 从节点输出锚点到任意画布坐标(拖拽连线时的虚影引导线)
export function edgePathTo(a: Point, x2: number, y2: number): string {
  const x1 = a.x + NODE_W
  const y1 = a.y + NODE_H / 2
  const dx = Math.max(46, (x2 - x1) / 2)
  return `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`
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
