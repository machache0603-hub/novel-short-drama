import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'
import { recordEdit, travelEdit, type EditableGraph, type EditHistory, type EditStep } from './editHistory'
import type { FlowEdge, FlowGroup, FlowNode } from './types'
import { pruneGroups } from './workflowGroups'
import type { SavedCanvasViewport } from './canvasViewport'

// 同一事件中的节点/连线/分组修改合为一步；拖动只在松开时提交，不记录每帧。
export function useWorkflowGraph() {
  const [graph, publish] = useState<EditableGraph>({ nodes: [], edges: [], groups: [] })
  const [availability, setAvailability] = useState({ canUndo: false, canRedo: false })
  const current = useRef(graph)
  const history = useRef<EditHistory>({ past: [], future: [] })
  const pending = useRef<EditStep | null>(null)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const flush = useCallback(() => {
    if (!pending.current) return
    history.current = recordEdit(history.current, { ...pending.current, after: current.current })
    pending.current = null
    if (alive.current) setAvailability({ canUndo: !!history.current.past.length, canRedo: !!history.current.future.length })
  }, [])
  const change = useCallback((next: EditableGraph) => {
    if (!pending.current) { pending.current = { before: current.current, after: next }; queueMicrotask(flush) }
    current.current = next
    publish(next)
  }, [flush])
  const setNodes = useCallback((action: SetStateAction<FlowNode[]>) => {
    const previous = current.current
    const nodes = typeof action === 'function' ? action(previous.nodes) : action
    if (nodes === previous.nodes || (nodes.length === previous.nodes.length && nodes.every((node, index) => node === previous.nodes[index]))) return
    change({ ...previous, nodes, groups: pruneGroups(previous.groups, new Set(nodes.map(n => n.id))) })
  }, [change])
  const setEdges = useCallback((action: SetStateAction<FlowEdge[]>) => {
    const previous = current.current
    const edges = typeof action === 'function' ? action(previous.edges) : action
    if (edges !== previous.edges && (edges.length !== previous.edges.length || edges.some((edge, index) => edge !== previous.edges[index]))) change({ ...previous, edges })
  }, [change])
  const setGroups = useCallback((action: SetStateAction<FlowGroup[]>) => {
    const previous = current.current
    const groups = typeof action === 'function' ? action(previous.groups) : action
    if (groups !== previous.groups && (groups.length !== previous.groups.length || groups.some((group, index) => group !== previous.groups[index]))) change({ ...previous, groups })
  }, [change])
  const resetGraph = useCallback((next: EditableGraph) => {
    pending.current = null
    history.current = { past: [], future: [] }
    current.current = next
    publish(next)
    setAvailability({ canUndo: false, canRedo: false })
  }, [])
  const travel = useCallback((redo: boolean) => {
    flush()
    const result = travelEdit(history.current, redo)
    if (!result) return null
    history.current = result.history
    current.current = result.graph
    publish(result.graph)
    setAvailability({ canUndo: !!history.current.past.length, canRedo: !!history.current.future.length })
    return result
  }, [flush])
  const beginViewEdit = useCallback((view: SavedCanvasViewport) => {
    flush()
    pending.current = { before: current.current, after: current.current, beforeView: view }
    queueMicrotask(flush)
  }, [flush])
  const endViewEdit = useCallback((view: SavedCanvasViewport) => { if (pending.current) pending.current.afterView = view }, [])
  const readGraph = useCallback(() => current.current, [])
  return { ...graph, ...availability, setNodes, setEdges, setGroups, resetGraph, travel, flush, beginViewEdit, endViewEdit, readGraph }
}
