// workflow 模块接口封装,对应后端 /api/workflows/*。
import { request } from './http'
import { normalizeWorkflowDetail } from '../utils/workflowDetail'
import type { Usage } from './wallet'

export interface ApiWfNode {
  canvasActionFor?: string
  autoOutputFor?: string
  resultCurrentId?: string
  resultHistory?: { id: string; runId: string; createdAt: string; state: ApiNodeRun }[]
  imageGeneration?: { id: string; status: string; error?: string; usage?: Usage }
  image?: ApiImageConfig
  imageDisplayOnly?: boolean
  mediaDisplayOnly?: boolean
  imageHistory?: ApiImageVersion[]
  imageCurrentId?: string
  videoPreferred?: boolean
  inputs?: ApiWfPort[] | null
  outputs?: ApiWfPort[] | null
  id: string
  title: string
  icon: string
  io: boolean
  x: number
  y: number
  model: string
  instructions: string // 本任务的指令(仅对本任务生效)
  instr: string // 本任务的提示词
  input: string
  inputMode?: 'auto' | 'override' // 兼容旧数据；不控制连线输入
  videoInputOverride?: string | null // 仅视频任务使用；缺省跟随上游，空字符串不回落
  reads: string[]
  writes: string[]
  attachments?: ApiWfAttachment[] // 节点附件:引用资产库文件
  role?: 'input' | 'output' | 'work' | 'universal' | 'image' | 'video' // 块类型(旧数据无此字段)
  video?: ApiVideoParams // 视频生成参数(仅 role=video;此时 model 存视频模型引用)
}

export interface ApiImageConfig {
  prompt?: string | null // 缺省跟随上游；空字符串表示主动清空
  references?: ApiWfAttachment[] // 生图参考资料，与当前输出隔离
  aspectRatio?: string
  resolution?: string
  quality?: 'standard' | 'hd'
}
export interface ApiImageVersion {
  id: string
  attachment: ApiWfAttachment
  createdAt: string
  source: 'upload' | 'asset' | 'generated'
  prompt?: string
  model?: string
  params?: { aspectRatio?: string; resolution?: string; quality?: 'standard' | 'hd' }
  references?: ApiWfAttachment[]
}
export interface ApiImageModel { icon?: string; ref: string; name: string; ready: boolean }
export function listImageModels() {
  return request<{ list: ApiImageModel[]; message: string }>('/api/workflows/image-models')
}
// 接口预留：当前没有驱动，服务端明确拒绝，不会返回模拟产物。
export function generateNodeImage(workflowId: string, nodeId: string) {
  return request<void>(`/api/workflows/${encodeURIComponent(workflowId)}/nodes/${encodeURIComponent(nodeId)}/generate-image`, { method: 'POST' })
}

// 视频生成参数;空值表示厂商默认,不支持的参数由后端 driver 忽略
export interface ApiVideoParams {
	mode?: 'text' | 'omni' | 'frames' | 'first'
	seed?: number | null
	firstFrameAssetId?: string
	lastFrameAssetId?: string
  durationSec?: number
  aspectRatio?: string
  resolution?: string
}

export interface ApiWfAttachment {
  assetId: string
  name: string
  kind: string
  mime?: string
  size?: number
}

export interface ApiWfEdge {
  kind?: 'version'
  from: string
  to: string
  fromPort?: string
  toPort?: string
  fromSide?: 'left' | 'right'
  toSide?: 'left' | 'right'
}

export interface ApiWfPort { id: string; name: string; side?: 'left' | 'right' | 'top' | 'bottom' }

export interface ApiWorkflow {
  groups?: ApiWfGroup[]
  id: string
  name: string
  nodes: ApiWfNode[]
  edges: ApiWfEdge[]
  updatedAt: string
}

export interface ApiWfGroup { id: string; name: string; nodeIds: string[]; collapsed: boolean }

export interface ApiWfListItem {
  id: string
  name: string
  nodeCount: number
  updatedAt: string
}

export interface ApiNodeRun {
  generationId?: string
  inputSnapshot?: { prompt: string; model: string }
  usage?: Usage
  videoSnapshot?: { prompt: string; model: string; params: ApiVideoParams; references: string[] }
  snapshotTruncated?: boolean
  outputTruncated?: boolean
  status: string
  output: string
  outputAssetId?: string // 媒体产物(视频等)的资产库 id
  outputMime?: string
  tokens: number
  durationMs: number
  error?: string
}

export interface ApiLogEntry {
  time: string
  level: string
  message: string
}

export interface ApiMemoryEntry {
  key: string
  value: string
  by: string
  readBy: string[]
  updatedAt: string
}

export interface ApiRun {
  id: string
  status: string
  startedAt: string
  finishedAt?: string
  states: Record<string, ApiNodeRun>
  logs: ApiLogEntry[]
  memory: ApiMemoryEntry[]
}

export interface ApiRunUpdate {
  id: string
  version: number
  reset: boolean
  status: string
  states: Record<string, ApiNodeRun>
  logs: ApiLogEntry[]
  logOffset: number
  memory?: ApiMemoryEntry[]
}

export function fetchRunUpdates(id: string, runId: string, since: number, offset: number, signal?: AbortSignal) {
  return request<ApiRunUpdate>(`/api/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/updates?since=${since}&offset=${offset}`, { signal })
}

export interface ApiWorkflowDetail {
  workflow: ApiWorkflow
  memory: ApiMemoryEntry[]
  lastRun?: ApiRun
}

export function listWorkflows() {
  return request<ApiWfListItem[]>('/api/workflows')
}

export function createWorkflow(name: string) {
  return request<ApiWorkflowDetail>('/api/workflows', {
    method: 'POST',
    body: JSON.stringify({ name }),
  }).then(normalizeWorkflowDetail)
}

export function getWorkflow(id: string, full = false) {
  return request<ApiWorkflowDetail>(`/api/workflows/${encodeURIComponent(id)}${full ? '' : '?preview=1'}`).then(normalizeWorkflowDetail)
}

export function saveWorkflow(
  id: string,
  body: { name: string; nodes: ApiWfNode[]; edges: ApiWfEdge[]; groups?: ApiWfGroup[]; deletedNodeIds?: string[]; resultEdits?: { nodeId: string; resultId: string; before: string; output: string }[] },
) {
  return request<null>(`/api/workflows/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

// runWorkflow 启动运行;from 非空时可选只重跑当前节点,或重跑当前及下游。
export function runWorkflow(id: string, from = '', mode: 'downstream' | 'single' = 'downstream') {
  return request<{ runId: string }>(`/api/workflows/${encodeURIComponent(id)}/run`, {
    method: 'POST',
    body: JSON.stringify(from ? { from, mode } : {}),
  })
}

export function deleteWorkflow(id: string) {
  return request<null>(`/api/workflows/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function fetchRunHistory(id: string) {
  return request<ApiRunSummary[]>(`/api/workflows/${encodeURIComponent(id)}/history?summary=1`)
}

export interface ApiRunSummary { id: string; status: string; startedAt: string; nodeCount: number }
export function fetchHistoryRun(id: string, runId: string) {
  return request<ApiRun>(`/api/workflows/${encodeURIComponent(id)}/history/${encodeURIComponent(runId)}`)
}
export function fetchRunOutputs(id: string, runId: string, nodes: string[]) {
  return request<Record<string, ApiNodeRun>>(`/api/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/outputs`, { method: 'POST', body: JSON.stringify({ nodes }) })
}

export function upsertWorkflowMemory(id: string, key: string, value: string) {
  return request<ApiMemoryEntry[]>(`/api/workflows/${encodeURIComponent(id)}/memory`, {
    method: 'POST',
    body: JSON.stringify({ key, value }),
  })
}

export function deleteWorkflowMemory(id: string, key: string) {
  return request<ApiMemoryEntry[]>(
    `/api/workflows/${encodeURIComponent(id)}/memory/${encodeURIComponent(key)}`,
    { method: 'DELETE' },
  )
}

export function fetchRun(id: string, runId: string) {
  return request<ApiRun>(`/api/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`)
}

export function stopRun(id: string, runId: string) {
  return request<null>(`/api/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/stop`, {
    method: 'POST',
  })
}

export interface ApiAssistResp {
  title?: string
  instr: string
  nodes?: { role: 'image' | 'video' | 'work' | 'universal'; title: string; prompt: string; instructions?: string }[]
  kinds?: ApiPresetKindResult[]
  model?: string
}

export interface ApiPresetKindCandidate {
  index: number
  name: string
  aliases: string
  description: string
}

export interface ApiPresetKindResult {
  index: number
  kind: 'character' | 'scene' | 'prop'
  reason: string
}

export interface ApiModel {
  id?: string
  ref: string
  name: string
  source: 'builtin' | 'platform' | 'user'
  base?: string
  model?: string
  keyMasked?: string
}

export interface ModelReq {
  name: string
  base: string
  model: string
  key: string
}

export function listModels() {
  return request<ApiModel[]>('/api/workflows/models')
}

export function createModel(body: ModelReq) {
  return request<ApiModel>('/api/workflows/models', { method: 'POST', body: JSON.stringify(body) })
}

export function updateModel(id: string, body: ModelReq) {
  return request<ApiModel>(`/api/workflows/models/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export function deleteModel(id: string) {
  return request<null>(`/api/workflows/models/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export interface ApiVideoModel {
 icon?: string
 referenceReady?: boolean
	modes?: ApiVideoMode[]
	defaultMode?: string
	ready?: boolean
	configError?: string
  id?: string
  ref: string
  name: string
  source: 'builtin' | 'platform' | 'user'
  protocol: string
  base?: string
  model?: string
  keyMasked?: string
}

export interface ApiVideoMode {
 durationMin?: number
 videoMax?: number
 audioMax?: number
 totalMediaMax?: number
 aspectRatios?: string[]
  id: 'text' | 'omni' | 'frames' | 'first'
  name: string
  workflow: string
  durationMax: number
  promptMax: number
  imageMin: number
  imageMax: number
  resolutions: string[]
  seed: boolean
}

export interface VideoModelReq {
  name: string
  protocol: string
  base: string
  model: string
  key: string
}

export function listVideoModels() {
  return request<{ list: ApiVideoModel[]; protocols: string[] }>('/api/workflows/video-models')
}

export function createVideoModel(body: VideoModelReq) {
  return request<ApiVideoModel>('/api/workflows/video-models', { method: 'POST', body: JSON.stringify(body) })
}

export function updateVideoModel(id: string, body: VideoModelReq) {
  return request<ApiVideoModel>(`/api/workflows/video-models/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export function deleteVideoModel(id: string) {
  return request<null>(`/api/workflows/video-models/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export interface ApiTemplate {
  id: string
  title: string
  icon: string
  model: string
  instructions: string
  instr: string
}

export function listTemplates() {
  return request<ApiTemplate[]>('/api/workflows/templates')
}

export function createTemplate(body: {
  title: string
  icon: string
  model: string
  instructions: string
  instr: string
}) {
  return request<ApiTemplate>('/api/workflows/templates', { method: 'POST', body: JSON.stringify(body) })
}

export function deleteTemplate(id: string) {
  return request<null>(`/api/workflows/templates/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function assistWorkflow(body: { mode: 'node' | 'create-nodes' | 'polish' | 'classify-preset-kind'; prompt: string; instr?: string; model?: string }) {
  return request<ApiAssistResp>('/api/workflows/assist', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

// 角色卡 JSON 导入前由默认 DeepSeek 模型检测每条资料的实际类型。
export function classifyPresetKinds(items: ApiPresetKindCandidate[]) {
  return assistWorkflow({ mode: 'classify-preset-kind', prompt: JSON.stringify(items) })
}

export function getImageGeneration(workflowId: string, nodeId: string) { return request<ApiWfNode>(`/api/workflows/${encodeURIComponent(workflowId)}/nodes/${encodeURIComponent(nodeId)}/image-generation`) }
