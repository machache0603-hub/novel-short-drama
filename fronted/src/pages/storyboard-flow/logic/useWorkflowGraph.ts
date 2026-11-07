import { useCallback, useRef, useState, type SetStateAction } from 'react'
import type { EditableGraph, FlowEdge, FlowGroup, FlowNode } from './types'
import { pruneGroups } from './workflowGroups'

// 同步引用确保同一事件中的节点、连线和分组修改读取最新状态。
export function useWorkflowGraph() {
  const [graph, publish] = useState<EditableGraph>({ nodes: [], edges: [], groups: [] })
  const current = useRef(graph)
  const change = useCallback((next: EditableGraph) => {
    current.current = next
    publish(next)
  }, [])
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
  const readGraph = useCallback(() => current.current, [])
  return { ...graph, setNodes, setEdges, setGroups, resetGraph: change, readGraph }
}
