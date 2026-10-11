import { NODE_H, NODE_W, type NodeBox, type Point } from './graph'

export interface AlignmentGuide { axis: 'x' | 'y'; position: number; start: number; end: number }
interface Match { position: number; delta: number; rank: number }
const SNAP_PX = 6
const EPSILON = 0.00001

function anchors(box: NodeBox, axis: 'x' | 'y') {
  const size = axis === 'x' ? box.width ?? NODE_W : box.height ?? NODE_H
  return [box[axis] + size / 2, box[axis], box[axis] + size]
}

function closestAlignment(box: NodeBox, targets: readonly NodeBox[], axis: 'x' | 'y', tolerance: number): Match | null {
  const moving = anchors(box, axis)
  let best: Match | null = null
  for (const target of targets) {
    const fixed = anchors(target, axis)
    for (let i = 0; i < moving.length; i++) {
      for (let j = 0; j < fixed.length; j++) {
        const delta = fixed[j] - moving[i]
        const rank = i + j // 距离相同优先中心线，同尺寸卡片不会同时出现三条平行线。
        if (Math.abs(delta) > tolerance) continue
        if (!best || Math.abs(delta) < Math.abs(best.delta) - EPSILON || (Math.abs(Math.abs(delta) - Math.abs(best.delta)) < EPSILON && rank < best.rank)) {
          best = { position: fixed[j], delta, rank }
        }
      }
    }
  }
  return best
}

// 使用真实卡片尺寸与世界坐标；吸附范围固定为屏幕 6px，不随缩放忽大忽小。
export function alignNode(box: NodeBox, targets: readonly NodeBox[], zoom: number): { position: Point; guides: AlignmentGuide[] } {
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
  const x = closestAlignment(box, targets, 'x', SNAP_PX / scale)
  const y = closestAlignment(box, targets, 'y', SNAP_PX / scale)
  const position = { x: box.x + (x?.delta ?? 0), y: box.y + (y?.delta ?? 0) }
  const aligned = { ...box, ...position }
  const guides: AlignmentGuide[] = []
  for (const axis of ['x', 'y'] as const) {
    const match = axis === 'x' ? x : y
    if (!match) continue
    const cross = axis === 'x' ? 'y' : 'x'
    const span = anchors(aligned, cross)
    let start = span[1]
    let end = span[2]
    for (const target of targets) {
      if (!anchors(target, axis).some((value) => Math.abs(value - match.position) < EPSILON)) continue
      const extent = anchors(target, cross)
      start = Math.min(start, extent[1])
      end = Math.max(end, extent[2])
    }
    guides.push({ axis, position: match.position, start: start - 16 / scale, end: end + 16 / scale })
  }
  return { position, guides }
}

export function alignmentGuidePath(guide: AlignmentGuide) {
  return guide.axis === 'x'
    ? `M${guide.position} ${guide.start} V${guide.end}`
    : `M${guide.start} ${guide.position} H${guide.end}`
}
