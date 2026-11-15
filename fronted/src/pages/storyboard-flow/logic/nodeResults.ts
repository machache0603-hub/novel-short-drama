import type { ApiRun, ApiImageVersion } from '../../../api/workflow'
import type { FlowNode, FlowEdge, NodeRun } from './types'
import { assetRawUrl } from '../../../api/asset'
import { imageVersions } from './imageTask'
import { imageNodeName } from './imageNaming'

export interface NodeResult {
 id: string; nodeId: string; runId?: string; createdAt: string; output: string
 assetId?: string; name?: string; state?: NodeRun; url?: string; mime?: string; prompt?: string; model?: string
 params?: Record<string, unknown>; references?: string[]; truncated?: boolean
 imageVersion?: ApiImageVersion
 sourceLabel?: '生成图片' | '上传图片' | '资产图片' | '素材副本'
}
export function imageVersionSourceLabel(version: ApiImageVersion): NodeResult['sourceLabel'] {
 if(version.source==='generated')return '生成图片'
 if(version.source==='upload')return '上传图片'
 return version.snapshotTruncated || version.prompt!==undefined || version.model || version.params || version.references?.length ? '素材副本' : '资产图片'
}
export function resultFromRun(nodeId: string, runId: string, createdAt: string, state: NodeRun): NodeResult {
 const snapshot = state.videoSnapshot ?? state.inputSnapshot
 return { id: state.generationId ?? state.outputAssetId ?? `${nodeId}:${state.output}:${JSON.stringify(snapshot)}`, nodeId, runId, createdAt, output: state.output,
  assetId: state.outputAssetId, state, url: state.outputAssetId ? assetRawUrl(state.outputAssetId) : undefined, mime: state.outputMime,
  prompt: state.snapshotTruncated ? undefined : snapshot?.prompt, model: snapshot?.model,
  params: state.videoSnapshot?.params as Record<string, unknown> | undefined, references: state.videoSnapshot?.references,
  truncated: state.outputTruncated || state.snapshotTruncated }
}
export function collectNodeResults(nodes: FlowNode[], edges: FlowEdge[], runs: ApiRun[], runId: string, states: Record<string, NodeRun>, nodeRunIds?: ReadonlyMap<string, string>) {
 const own = new Map<string, NodeResult[]>()
 for (const node of nodes) {
  if (node.mediaDisplayOnly) continue
  if (node.role === 'image') {
   own.set(node.id, imageVersions(node).map(v => ({id:v.id,nodeId:node.id,createdAt:v.createdAt,output:'',assetId:v.attachment.assetId,name:imageNodeName(node),url:assetRawUrl(v.attachment.assetId),mime:v.attachment.mime ?? 'image/png',prompt:v.snapshotTruncated?undefined:v.prompt,model:v.model,params:v.params,references:v.references?.map(ref=>ref.name),imageVersion:v,truncated:v.snapshotTruncated,sourceLabel:imageVersionSourceLabel(v)})))
   continue
  }
  if (node.imageDisplayOnly) continue
  const values: NodeResult[] = (node.resultHistory ?? []).map(v=>resultFromRun(node.id,v.runId,v.createdAt,v.state))
  // Older runs first; retained outputs are deduplicated by generation ID / asset ID.
  for (const run of [...runs].reverse()) {
   const state = run.states[node.id]
   if (state?.status === 'done' && (state.output || state.outputAssetId) && (state.generationId || state.outputAssetId || !values.some(v=>v.output===state.output))) values.push(resultFromRun(node.id,run.id,run.startedAt,state))
  }
  const current = states[node.id]
  if (current?.status === 'done' && (current.output || current.outputAssetId) && (current.generationId || current.outputAssetId || !values.some(v=>v.output===current.output))) values.push(resultFromRun(node.id,nodeRunIds?.get(node.id) ?? runId,'',current))
  const unique = new Map<string,NodeResult>()
  const storedIds = new Set(node.resultHistory?.map(result=>result.id))
  for(const value of values) { const previous=unique.get(value.id); unique.set(value.id,previous && (storedIds.has(value.id) || !previous.truncated) ? previous : {...value,createdAt:previous?.createdAt || value.createdAt}) }
  own.set(node.id,[...unique.values()])
 }
 // 每个视频版本连通分量只遍历和排序一次，不为每个节点反复扫描全部连线。
 const result = new Map(own)
 const adjacent = new Map<string, Set<string>>()
 for (const edge of edges) if (edge.kind === 'version') {
  for (const [from,to] of [[edge.from,edge.to],[edge.to,edge.from]]) {
   const next = adjacent.get(from) ?? new Set<string>(); next.add(to); adjacent.set(from,next)
  }
 }
 const visited = new Set<string>()
 const videoIds = new Set(nodes.filter(n=>n.role==='video').map(n=>n.id))
 for (const node of nodes.filter(n=>n.role==='video')) {
  if (visited.has(node.id)) continue
  const family = new Set([node.id]), pending = [node.id]
  while (pending.length) {
   const id = pending.pop()!; visited.add(id)
   for (const next of adjacent.get(id) ?? []) if (!family.has(next)) { family.add(next);pending.push(next) }
  }
  const versions = [...family].flatMap(id=>own.get(id) ?? []).sort((a,b)=>(a.createdAt || '\uffff').localeCompare(b.createdAt || '\uffff'))
  const shared = [...new Map(versions.map(v=>[v.id,v])).values()]
  for (const id of family) if (videoIds.has(id)) result.set(id,shared)
 }
 return result
}
