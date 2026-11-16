import { useCallback, useRef, useState, type SetStateAction } from 'react'
import type { EditableGraph, FlowEdge, FlowGroup, FlowNode } from './types'
import { pruneGroups } from './workflowGroups'
import { recordEdit, travelEdit, type EditHistory, type EditStep, type EditSelection } from './editHistory'
import type { SavedCanvasViewport } from './canvasViewport'

// 同步引用确保同一事件中的节点、连线和分组修改读取最新状态。
export function useWorkflowGraph() {
  const [graph, publish] = useState<EditableGraph>({ nodes: [], edges: [], groups: [] })
  const current = useRef(graph)
  const history = useRef<EditHistory>({ past: [], future: [] })
  const pending = useRef<EditStep | null>(null)
  const transactionDepth = useRef(0)
  const transactionSequence = useRef(0)
  const flush = useCallback(() => {
    if (transactionDepth.current) return
    if (!pending.current) return
    history.current = recordEdit(history.current, { ...pending.current, after: current.current })
    pending.current = null
  }, [])
  const change = useCallback((next: EditableGraph, record = true) => {
    if (record && !pending.current) {
      pending.current = { before: current.current, after: next }
      queueMicrotask(flush)
    } else if (!record) flush()
    current.current = next
    publish(next)
  }, [flush])
  const updateNodes = useCallback((action: SetStateAction<FlowNode[]>, record: boolean) => {
    const previous = current.current
    const nodes = typeof action === 'function' ? action(previous.nodes) : action
    if (nodes === previous.nodes || (nodes.length === previous.nodes.length && nodes.every((node, index) => node === previous.nodes[index]))) return
    change({ ...previous, nodes, groups: pruneGroups(previous.groups, new Set(nodes.map(n => n.id))) }, record)
  }, [change])
  const setNodes = useCallback((action: SetStateAction<FlowNode[]>) => updateNodes(action, true), [updateNodes])
  const syncNodes = useCallback((action: SetStateAction<FlowNode[]>) => updateNodes(action, false), [updateNodes])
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
  const readGraph = useCallback(() => current.current, [])
  const resetGraph = useCallback((next: EditableGraph) => {
    pending.current = null
    history.current = { past: [], future: [] }
    change(next, false)
  }, [change])
  const travel = useCallback((redo: boolean, expectedId?: string) => {
    flush()
    if (expectedId && history.current.past.at(-1)?.id !== expectedId) return { conflict: true as const }
    const result = travelEdit(history.current, current.current, redo)
    if (result && !result.conflict) {
      history.current = result.history
      change(result.graph, false)
    }
    return result
  }, [change, flush])
  const beginViewEdit = useCallback((view: SavedCanvasViewport) => {
    flush()
    if (transactionDepth.current && pending.current) { pending.current.beforeView ??= view; return }
    pending.current = { before: current.current, after: current.current, beforeView: view }
    queueMicrotask(flush)
  }, [flush])
  const endViewEdit = useCallback((view: SavedCanvasViewport) => { if (pending.current) pending.current.afterView = view }, [])
  const transact = useCallback((apply: () => void, ui?: { viewport: () => SavedCanvasViewport; selection: () => EditSelection }) => {
    if (transactionDepth.current) throw new Error('不能嵌套画布事务')
    flush()
    const before = current.current, id = `agent-edit-${++transactionSequence.current}`
    pending.current = { id, before, after: before, ...(ui ? { beforeView: ui.viewport(), beforeSelection: ui.selection() } : {}) }; transactionDepth.current++
    try { apply(); if(ui && pending.current){pending.current.afterView=ui.viewport();pending.current.afterSelection=ui.selection()} } catch (error) { pending.current = null; current.current = before; publish(before); throw error }
    finally { transactionDepth.current--; flush() }
    return history.current.past.at(-1)?.id === id ? id : ''
  }, [flush])
  return { ...graph, setNodes, syncNodes, setEdges, setGroups, resetGraph, readGraph, travel, flush, beginViewEdit, endViewEdit, transact }
}
