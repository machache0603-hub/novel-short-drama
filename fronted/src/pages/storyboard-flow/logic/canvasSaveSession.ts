import type { FlowEdge, FlowGroup, FlowNode } from './types'

export interface CanvasSaveSnapshot { name: string; nodes: FlowNode[]; edges: FlowEdge[]; groups: FlowGroup[] }

export function sameCanvasSaveSnapshot(a: CanvasSaveSnapshot | null, b: CanvasSaveSnapshot) {
  return a !== null && a.name === b.name && a.nodes === b.nodes && a.edges === b.edges && a.groups === b.groups
}

// 画布采用不可变更新，只保留最近一次 60023 的四个快照字段，不遍历/序列化节点。
export function createCanvasSaveSession(workflowId: string) {
  let rejectedSnapshot: CanvasSaveSnapshot | null = null
  return {
    workflowId,
    canSubmit(snapshot: CanvasSaveSnapshot, explicit: boolean) { return explicit || !sameCanvasSaveSnapshot(rejectedSnapshot, snapshot) },
    rejected(snapshot: CanvasSaveSnapshot, code?: number) { rejectedSnapshot = code === 60023 ? { ...snapshot } : null },
    succeeded() { rejectedSnapshot = null },
  }
}
