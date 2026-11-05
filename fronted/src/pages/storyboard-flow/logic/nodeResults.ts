import type { ApiRun } from '../../../api/workflow'
import type { FlowNode, FlowEdge, NodeRun } from './types'
import { assetRawUrl } from '../../../api/asset'

export interface NodeResult {
 id: string; nodeId: string; runId?: string; createdAt: string; output: string
 assetId?: string; name?: string; state?: NodeRun; url?: string; mime?: string; prompt?: string; model?: string
 params?: Record<string, unknown>; references?: string[]; truncated?: boolean
}
export function resultFromRun(nodeId: string, runId: string, createdAt: string, state: NodeRun): NodeResult {
 const snapshot = state.videoSnapshot ?? state.inputSnapshot
 return { id: state.generationId ?? state.outputAssetId ?? `${nodeId}:${state.output}:${JSON.stringify(snapshot)}`, nodeId, runId, createdAt, output: state.output,
  assetId: state.outputAssetId, state, url: state.outputAssetId ? assetRawUrl(state.outputAssetId) : undefined, mime: state.outputMime,
  prompt: state.snapshotTruncated ? undefined : snapshot?.prompt, model: snapshot?.model,
  params: state.videoSnapshot?.params as Record<string, unknown> | undefined, references: state.videoSnapshot?.references,
  truncated: state.outputTruncated || state.snapshotTruncated }
}
export function collectNodeResults(nodes: FlowNode[], edges: FlowEdge[], runs: ApiRun[], runId: string, states: Record<string, NodeRun>) {
 const own = new Map<string, NodeResult[]>()
 for (const node of nodes) {
  if (node.imageDisplayOnly || node.mediaDisplayOnly) continue
  if (node.role === 'image') {
   own.set(node.id, (node.imageHistory ?? []).filter(v => v.source === 'generated').map(v => ({id:v.id,nodeId:node.id,createdAt:v.createdAt,output:'',assetId:v.attachment.assetId,name:v.attachment.name,url:assetRawUrl(v.attachment.assetId),mime:v.attachment.mime ?? 'image/png',prompt:v.prompt,model:v.model,params:v.params,references:v.references?.map(ref=>ref.name)})))
   continue
  }
  const values: NodeResult[] = (node.resultHistory ?? []).map(v=>resultFromRun(node.id,v.runId,v.createdAt,v.state))
  // Older runs first; retained outputs are deduplicated by generation ID / asset ID.
  for (const run of [...runs].reverse()) {
   const state = run.states[node.id]
   if (state?.status === 'done' && (state.output || state.outputAssetId) && (state.generationId || state.outputAssetId || !values.some(v=>v.output===state.output))) values.push(resultFromRun(node.id,run.id,run.startedAt,state))
  }
  const current = states[node.id]
  if (current?.status === 'done' && (current.output || current.outputAssetId) && (current.generationId || current.outputAssetId || !values.some(v=>v.output===current.output))) values.push(resultFromRun(node.id,runId,'',current))
  const unique = new Map<string,NodeResult>()
  for(const value of values) { const previous=unique.get(value.id); unique.set(value.id,previous && (node.resultHistory?.some(result=>result.id===value.id) || !previous.truncated) ? previous : {...value,createdAt:previous?.createdAt || value.createdAt}) }
  own.set(node.id,[...unique.values()])
 }
 // Video version connections are provenance, never data dependencies.
 const result = new Map(own)
 for (const node of nodes.filter(n=>n.role==='video')) {
  const family = new Set([node.id]); let changed = true
  while(changed) { changed=false; for(const edge of edges) if(edge.kind==='version' && (family.has(edge.from)||family.has(edge.to))) {for(const id of [edge.from,edge.to]) if(!family.has(id)){family.add(id);changed=true}} }
  const versions = [...family].flatMap(id=>own.get(id) ?? []).sort((a,b)=>(a.createdAt || '\uffff').localeCompare(b.createdAt || '\uffff'))
  result.set(node.id,[...new Map(versions.map(v=>[v.id,v])).values()])
 }
 return result
}
