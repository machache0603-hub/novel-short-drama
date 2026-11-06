import type { Point, PortAnchor } from './graph'

interface Cubic { start: Point; first: Point; last: Point; end: Point }
export interface CurveBounds { left: number; top: number; right: number; bottom: number }
export interface EdgeCurve { d: string; bounds: CurveBounds }

const text = (point: Point) => `${Math.round(point.x * 1000) / 1000} ${Math.round(point.y * 1000) / 1000}`
const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const move = (a: Point, offset: Point): Point => ({ x: a.x + offset.x, y: a.y + offset.y })

function split(curve: Cubic, t: number): [Cubic, Cubic] {
  const a = mix(curve.start, curve.first, t), b = mix(curve.first, curve.last, t), c = mix(curve.last, curve.end, t)
  const d = mix(a, b, t), e = mix(b, c, t), middle = mix(d, e, t)
  return [{ start: curve.start, first: a, last: d, end: middle }, { start: middle, first: e, last: c, end: curve.end }]
}

function render(curves: Cubic[]): EdgeCurve {
  const points = curves.flatMap(curve => [curve.start, curve.first, curve.last, curve.end])
  return {
    d: `M${text(curves[0].start)} ${curves.map(curve => `C${text(curve.first)} ${text(curve.last)} ${text(curve.end)}`).join(' ')}`,
    bounds: { left: Math.min(...points.map(p => p.x)), top: Math.min(...points.map(p => p.y)), right: Math.max(...points.map(p => p.x)), bottom: Math.max(...points.map(p => p.y)) },
  }
}

// Preview, saved connections and culling share this geometry. The first/last
// handles always follow the port normal, including fan-out and reverse links.
export function smoothEdgeCurve(start: PortAnchor, end: PortAnchor, offset: Point = { x: 0, y: 0 }): EdgeCurve {
  const dx = end.x - start.x, dy = end.y - start.y, distance = Math.hypot(dx, dy)
  const sourceAlong = dx * start.nx + dy * start.ny, targetAlong = -dx * end.nx - dy * end.ny
  const across = Math.abs(dx * start.ny - dy * start.nx)
  function handle(along: number, cross: number) {
    const length = Math.min(360, Math.max(Math.min(28, distance / 2), Math.max(0, along) * .45 + Math.sqrt(Math.max(0, -along)) * 12 + Math.min(120, cross * .25)))
    // Facing ports should flow toward each other even with a large row gap.
    // Crossing their handles creates a vertical rail with elbow-like turns.
    return sourceAlong > 0 && targetAlong > 0 ? Math.min(length, along * .45) : length
  }
  // A long horizontal lead-in would keep fanning branches visually stacked.
  // Shorten it gradually as separation grows, without introducing a corner.
  const separation = Math.min(1, Math.hypot(offset.x, offset.y) / 16)
  const laneHandle = (length: number) => length + (Math.min(48, length) - length) * separation
  const sourceHandle = laneHandle(handle(sourceAlong, across)), targetHandle = laneHandle(handle(targetAlong, Math.abs(dx * end.ny - dy * end.nx)))
  const curve = { start, end, first: { x: start.x + start.nx * sourceHandle, y: start.y + start.ny * sourceHandle }, last: { x: end.x + end.nx * targetHandle, y: end.y + end.ny * targetHandle } }
  const backwards = Math.max(0, -sourceAlong, -targetAlong)
  // Bow collinear backward links away from the chord to avoid doubling back.
  const bow = Math.min(180, backwards * .55) * Math.exp(-((across / 160) ** 2))
  // Keep different long branches distinguishable while spreading their bend
  // across the whole span, instead of adding right-angle routing shoulders.
  const spread = 1 + distance / 1000
  const shift = { x: offset.x * spread + start.ny * bow, y: offset.y * spread - start.nx * bow }
  if (Math.abs(shift.x) + Math.abs(shift.y) < .001) return render([curve])
  // Spread separation over the entire curve rather than two short turns and
  // a flat displaced rail. Both halves retain the same tangent and curvature
  // at the midpoint, while the outer handles preserve port directions.
  const [first, last] = split(curve, .5)
  first.last = move(first.last, shift); first.end = move(first.end, shift)
  last.start = first.end; last.first = move(last.first, shift)
  return render([first, last])
}
