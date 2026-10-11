import type { FlowEdge, FlowGroup, FlowNode } from './types'
import type { SavedCanvasViewport } from './canvasViewport'

export interface EditableGraph { nodes: FlowNode[]; edges: FlowEdge[]; groups: FlowGroup[] }
export interface EditStep { before: EditableGraph; after: EditableGraph; beforeView?: SavedCanvasViewport; afterView?: SavedCanvasViewport }
export interface EditHistory { past: EditStep[]; future: EditStep[] }
export const EDIT_HISTORY_LIMIT = 100
export function sameGraph(a: EditableGraph, b: EditableGraph) { return a.nodes === b.nodes && a.edges === b.edges && a.groups === b.groups }
export function recordEdit(history: EditHistory, step: EditStep): EditHistory {
  if (sameGraph(step.before, step.after)) return history
  return { past: [...history.past.slice(1 - EDIT_HISTORY_LIMIT), step], future: [] }
}
export function travelEdit(history: EditHistory, redo: boolean) {
  const step = (redo ? history.future : history.past).at(-1)
  if (!step) return null
  return { graph: redo ? step.after : step.before, viewport: redo ? step.afterView : step.beforeView,
    history: redo ? { past: [...history.past, step], future: history.future.slice(0, -1) }
      : { past: history.past.slice(0, -1), future: [...history.future, step] } }
}
