import { portAnchor, sideAnchor, type NodeBox, type PortAnchor } from './graph'
import { smoothEdgeCurve, type CurveBounds } from './edgeCurve'
import type { FlowEdge } from './types'

interface Link { start: PortAnchor; end: PortAnchor; key: string; parallel: number }
interface Rail { axis: 'x' | 'y'; offset: number }
interface Interval { link: Link; low: number; high: number }
export interface RoutedEdge { d: string; bounds?: CurveBounds }

const ARROW_GAP = 9
const anchorKey = (point: PortAnchor) => `${point.x}:${point.y}:${point.nx}:${point.ny}`

// Separation fades over nearby rows instead of abruptly switching routing mode
// at perfect alignment. Intermediate cards are deliberately not obstacles.
function sharedRails(links: readonly (Link | undefined)[]) {
  const groups = new Map<'x' | 'y', Interval[]>()
  for (const link of links) {
    if (!link) continue
    const { start, end } = link
    const axis = start.nx && start.nx === -end.nx && start.nx * (end.x - start.x) > 0 ? 'x'
      : start.ny && start.ny === -end.ny && start.ny * (end.y - start.y) > 0 ? 'y' : undefined
    if (!axis) continue
    const group = groups.get(axis) ?? []
    group.push({ link, low: Math.min(start[axis], end[axis]), high: Math.max(start[axis], end[axis]) }); groups.set(axis, group)
  }
  const rails = new Map<Link, Rail>()
  for (const [axis, group] of groups) {
    const across = axis === 'x' ? 'y' : 'x'
    const at = (link: Link, position: number) => link.start[across] + (link.end[across] - link.start[across]) * (position - link.start[axis]) / (link.end[axis] - link.start[axis])
    const proximity = (a: Interval, b: Interval) => {
      const low = Math.max(a.low, b.low), high = Math.min(a.high, b.high)
      if (high <= low) return 0
      const gap = Math.max(Math.abs(at(a.link, low) - at(b.link, low)), Math.abs(at(a.link, high) - at(b.link, high)))
      return Math.max(0, 1 - (gap / 64) ** 2) ** 2
    }
    group.sort((a, b) => a.low - b.low || a.high - b.high || a.link.key.localeCompare(b.link.key))
    // Reserve the direct route for local connections before assigning branch
    // lanes. A long edge encountered first must not bow the next short link.
    const direct = new Set<Link>(), separation = new Map<Link, number>()
    let active: Interval[] = []
    for (const item of group) {
      active = active.filter(other => other.high > item.low)
      const conflicts = active.filter(other => proximity(item, other) > 0)
      if (conflicts.every(other => other.high - other.low > item.high - item.low)) {
        for (const other of conflicts) {
          direct.delete(other.link)
          separation.set(other.link, proximity(item, other))
        }
        active = active.filter(other => !conflicts.includes(other))
        direct.add(item.link); active.push(item)
      } else {
        separation.set(item.link, Math.max(...conflicts.map(other => proximity(item, other))))
      }
    }
    const tracks: Interval[][] = []
    for (const item of group) {
      if (direct.has(item.link)) { rails.set(item.link, { axis, offset: 0 }); continue }
      let strength = separation.get(item.link) ?? 0, track = 1
      for (; track < tracks.length; track++) {
        tracks[track] = tracks[track].filter(other => other.high > item.low)
        const conflict = tracks[track].reduce((maximum, other) => Math.max(maximum, proximity(item, other)), 0)
        if (!conflict) break
        strength = Math.max(strength, conflict)
      }
      const entries = tracks[track] ?? []; entries.push(item); tracks[track] = entries
      const offset = Math.ceil(track / 2) * 24 * (track % 2 ? 1 : -1) * strength * Math.min(1, (item.high - item.low) / 48)
      rails.set(item.link, { axis, offset })
    }
  }
  return rails
}

// Returned indexes match business edges; only display geometry is derived.
export function routeWorkflowEdges(edges: readonly FlowEdge[], boxes: ReadonlyMap<string, NodeBox>): RoutedEdge[] {
  const parallels = new Map<string, Link[]>()
  const links = edges.map((edge, index): Link | undefined => {
    const from = boxes.get(edge.from), to = boxes.get(edge.to)
    if (!from || !to || from === to) return undefined
    const start = edge.fromSide ? sideAnchor(from, edge.fromSide) : portAnchor(from, 'output', edge.fromPort)
    const target = edge.toSide ? sideAnchor(to, edge.toSide) : portAnchor(to, 'input', edge.toPort)
    if (!start || !target) return undefined
    const end = { ...target, x: target.x + target.nx * ARROW_GAP, y: target.y + target.ny * ARROW_GAP }
    const link = { start, end, key: `${edge.from}:${edge.to}:${edge.fromPort ?? ''}:${edge.toPort ?? ''}:${index}`, parallel: 0 }
    const key = `${anchorKey(start)}>${anchorKey(end)}`, pair = parallels.get(key) ?? []
    pair.push(link); parallels.set(key, pair)
    return link
  })
  for (const group of parallels.values()) if (group.length > 1) {
    group.sort((a, b) => a.key.localeCompare(b.key))
    group.forEach((link, i) => { link.parallel = (i - (group.length - 1) / 2) * 32 })
  }
  const rails = sharedRails(links)
  return links.map(link => {
    if (!link) return { d: '' }
    const rail = rails.get(link)
    const distance = Math.hypot(link.end.x - link.start.x, link.end.y - link.start.y)
    const offset = rail ? { x: rail.axis === 'y' ? rail.offset : 0, y: rail.axis === 'x' ? rail.offset : 0 }
      : { x: distance ? -(link.end.y - link.start.y) / distance * link.parallel : 0, y: distance ? (link.end.x - link.start.x) / distance * link.parallel : link.parallel }
    return smoothEdgeCurve(link.start, link.end, offset)
  })
}
