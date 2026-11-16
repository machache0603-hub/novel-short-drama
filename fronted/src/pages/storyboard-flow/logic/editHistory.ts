import type { EditableGraph, FlowEdge } from './types'
import type { SavedCanvasViewport } from './canvasViewport'

export interface EditSelection { node: string | null; edge: FlowEdge | null; nodes: string[] }
export interface EditStep { id?: string; before: EditableGraph; after: EditableGraph; beforeView?: SavedCanvasViewport; afterView?: SavedCanvasViewport; beforeSelection?: EditSelection; afterSelection?: EditSelection }
export interface EditHistory { past: EditStep[]; future: EditStep[] }
export const EDIT_HISTORY_LIMIT = 100

export function recordEdit(history: EditHistory, step: EditStep): EditHistory {
  const before = step.beforeView, after = step.afterView, a = step.beforeSelection, b = step.afterSelection
  const viewChanged = before?.zoom !== after?.zoom || before?.center.x !== after?.center.x || before?.center.y !== after?.center.y
  const selectionChanged = a?.node !== b?.node || a?.edge !== b?.edge || a?.nodes.length !== b?.nodes.length || !!a?.nodes.some((id, index) => id !== b?.nodes[index])
  if (step.before.nodes === step.after.nodes && step.before.edges === step.after.edges && step.before.groups === step.after.groups && !(step.id && (viewChanged || selectionChanged))) return history
  return { past: [...history.past.slice(1 - EDIT_HISTORY_LIMIT), step], future: [] }
}

function fieldsEqual<T extends object>(a: T, b: T) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => Object.is(a[key as keyof T], b[key as keyof T]))
}

// 只回退该步实际修改的字段，保留之后收到的生成状态、结果和完整历史正文。
// 同一字段已有外部修改时整步拒绝，不部分改图或覆盖较新的数据。
function applyItems<T extends { id: string }>(from: T[], to: T[], current: T[]): T[] | null {
  if (from === to) return current
  const source = new Map(from.map(item => [item.id, item]))
  const target = new Map(to.map(item => [item.id, item]))
  const result = new Map(current.map(item => [item.id, item]))
  for (const before of from) {
    const after = target.get(before.id), live = result.get(before.id)
    if (before === after) continue
    if (!live) return null
    if (!after) {
      if (!fieldsEqual(before, live)) return null
      result.delete(before.id)
      continue
    }
    const patch = { ...live }
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof T>) {
      if (Object.is(before[key], after[key])) continue
      if (!Object.is(live[key], before[key])) return null
      if (Object.hasOwn(after, key)) patch[key] = after[key]
      else delete patch[key]
    }
    result.set(before.id, patch)
  }
  const order = current.filter(item => result.has(item.id)).map(item => item.id)
  for (let index = 0; index < to.length; index++) {
    const item = to[index]
    if (source.has(item.id)) continue
    if (result.has(item.id)) return null
    result.set(item.id, item)
    const next = to.slice(index + 1).find(candidate => order.includes(candidate.id))
    order.splice(next ? order.indexOf(next.id) : order.length, 0, item.id)
  }
  return order.map(id => result.get(id)!)
}

function sameEdges(a: FlowEdge[], b: FlowEdge[]) {
  return a === b || (a.length === b.length && a.every((edge, index) => fieldsEqual(edge, b[index])))
}

export function travelEdit(history: EditHistory, current: EditableGraph, redo: boolean) {
  const step = (redo ? history.future : history.past).at(-1)
  if (!step) return null
  const from = redo ? step.before : step.after, to = redo ? step.after : step.before
  const nodes = applyItems(from.nodes, to.nodes, current.nodes)
  const groups = applyItems(from.groups, to.groups, current.groups)
  const edges = from.edges === to.edges ? current.edges : sameEdges(from.edges, current.edges) ? to.edges : null
  if (!nodes || !groups || !edges) return { conflict: true as const }
  const ids = new Set(nodes.map(node => node.id))
  if (edges.some(edge => !ids.has(edge.from) || !ids.has(edge.to)) || groups.some(group => group.nodeIds.some(id => !ids.has(id)))) return { conflict: true as const }
  return { conflict: false as const, graph: { nodes, edges, groups }, viewport: redo ? step.afterView : step.beforeView, selection: redo ? step.afterSelection : step.beforeSelection,
    history: redo ? { past: [...history.past, step], future: history.future.slice(0, -1) }
      : { past: history.past.slice(0, -1), future: [...history.future, step] } }
}

export function canvasHistoryShortcut(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'defaultPrevented'>) {
  if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return null
  const key = event.key.toLowerCase()
  if (key === 'z' || event.code === 'KeyZ') return event.shiftKey ? 'redo' : 'undo'
  if ((key === 'y' || event.code === 'KeyY') && !event.shiftKey) return 'redo'
  return null
}
