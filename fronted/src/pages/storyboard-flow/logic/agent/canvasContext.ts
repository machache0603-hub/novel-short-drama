import type { EditableGraph, NodeRun } from '../types'

export interface CanvasAgentSnapshot { name: string; graph: EditableGraph; states: Record<string, NodeRun>; selected: string[]; visible: string[] }
export function canvasNodeSummary(snapshot: CanvasAgentSnapshot, id: string) {
  const node = snapshot.graph.nodes.find(item => item.id === id)
  if (!node) throw new Error('任务已不存在，请重新读取画布')
  return { id, title: node.title, type: node.role ?? (node.io ? 'input' : 'work'), model: node.model, status: snapshot.states[id]?.status ?? node.imageGeneration?.status ?? 'idle' }
}
export function summarizeCanvas(snapshot: CanvasAgentSnapshot) {
  const counts: Record<string, number> = {}
  for (const node of snapshot.graph.nodes) { const type = node.role ?? (node.io ? 'input' : 'work'); counts[type] = (counts[type] ?? 0) + 1 }
  const summary = { name: snapshot.name, total: snapshot.graph.nodes.length, counts, selectedCount: snapshot.selected.length,truncated:false,
    selected: snapshot.selected.slice(0, 50).map(id => canvasNodeSummary(snapshot, id)), visible: snapshot.visible.slice(0, 50).map(id => canvasNodeSummary(snapshot, id)) }
  while(new TextEncoder().encode(JSON.stringify(summary)).byteLength>15000&&(summary.visible.length||summary.selected.length)){summary.truncated=true;if(summary.visible.length)summary.visible.pop();else summary.selected.pop()}
  return summary
}
