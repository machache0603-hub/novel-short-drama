// workflow 模块接口封装,对应后端 /api/workflows/*。
import { request } from './http'
import type { PriceDescription, PriceVersion } from '../types/billing'
import { normalizeWorkflowDetail } from '../utils/workflowDetail'
import type { Usage } from './wallet'

// 图片所属主体与形象（如 张三 / 冬装），只用于参考图匹配；关键词与默认标记帮助选择形象。
export interface ApiImageSubject { name: string; look?: string; keywords?: string[]; default?: boolean }

export interface ApiWfNode {
  taskRevision?: string // 服务端内容版本；布局和标题变化不使生成草稿过期。
  imagePreset?: { id: string; name: string }
  imageCategory?: 'character' | 'scene' | 'prop' | 'other'
  imageSubject?: ApiImageSubject
  canvasActionFor?: string
  autoOutputFor?: string
  resultCurrentId?: string
  resultHistory?: { id: string; runId: string; createdAt: string; state: ApiNodeRun }[]
  imageGeneration?: ApiImageGeneration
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
  titleSource?: 'auto' | 'user'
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

export interface ApiQueueStatus { position: number; total: number }
export interface ApiImageGeneration {
  model?: string
  errorCode?: string
  noticeCode?: string
  queue?: ApiQueueStatus
  id: string
  status: string
  paused?: boolean
  canPause?: boolean
  phase?: string
  progress?: number
  progressKind?: 'stage'
  resultAssetId?: string
  notice?: string
  error?: string
  usage?: Usage
}

export type ApiImageQuality = 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'standard' | 'hd'
export interface ApiImageConfig {
  prompt?: string | null // 缺省跟随上游；空字符串表示主动清空
  references?: ApiWfAttachment[] // 生图参考资料，与当前输出隔离
  aspectRatio?: string
  resolution?: string
  quality?: ApiImageQuality
}
export interface ApiImageVersion {
  snapshotTruncated?: boolean
  id: string
  attachment: ApiWfAttachment
  createdAt: string
  source: 'upload' | 'asset' | 'generated'
  prompt?: string
  model?: string
  params?: { aspectRatio?: string; resolution?: string; quality?: ApiImageQuality }
  references?: ApiWfAttachment[]
}
// Site prices in CNY, with the actual billing unit. Token/unknown rates are omitted.
export interface ApiModelRequestPrice { min: string; max: string }
export type ApiModelPrice = (ApiModelRequestPrice & { mode: 'per_request' | 'per_second' })
  | { mode: 'per_token'; input: ApiModelRequestPrice; output: ApiModelRequestPrice }
export interface ApiImageReferenceLimits { maxReferences: number; maxImageBytes: number; maxTotalBytes: number }
export interface ApiImageCapabilities {
  referenceLimits?: ApiImageReferenceLimits
  // Missing entries inherit aspectRatios; an explicit [] allows no combination.
  aspectRatiosByResolution?: Record<string, string[]>
  resolutions: string[]
  aspectRatios: string[]
  qualities: string[]
  maxReferences: number
  defaultResolution: string
  defaultQuality?: string
  note?: string
}
export interface ApiImageModel { icon?: string; ref: string; name: string; ready: boolean; price?: ApiModelPrice; priceDescription?: PriceDescription; requestPrice?: ApiModelRequestPrice; capabilities?: ApiImageCapabilities }
export function listImageModels(signal?: AbortSignal) {
  return request<{ list: ApiImageModel[]; message: string }>('/api/workflows/image-models', { signal })
}
// 提交异步生图；服务端下载保存资产后，查询接口返回可展示的结果。
export function generateNodeImage(workflowId: string, nodeId: string) {
  return request<void>(`/api/workflows/${encodeURIComponent(workflowId)}/nodes/${encodeURIComponent(nodeId)}/generate-image`, { method: 'POST' })
}

// 视频生成参数;空值表示厂商默认,不支持的参数由后端 driver 忽略
export interface ApiVideoParams {
	generateAudio?: boolean | null
	cameraMovement?: string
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
  previewKind?: string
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
  errorCode?: string
	videoFailureCode?: string
	videoRetryRunId?: string
  queue?: ApiQueueStatus
  videoProgress?: { phase: string; progress: number; kind: string; label?: string; generationStartedAt?: string; generationElapsedMs?: number; generationAverageMs?: number }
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


export interface ApiRun {
	videoNodeId?: string
  id: string
  status: string
  startedAt: string
  finishedAt?: string
  states: Record<string, ApiNodeRun>
}

export interface ApiRunUpdate {
  id: string
  version: number
  reset: boolean
  status: string
  states: Record<string, ApiNodeRun>
}

export function fetchRunUpdates(id: string, runId: string, since: number, signal?: AbortSignal) {
  return request<ApiRunUpdate>(`/api/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/updates?since=${since}`, { signal })
}

export interface ApiWorkflowDetail {
  historyIndexed?: boolean
  workflow: ApiWorkflow
  lastRun?: ApiRun
  videoRuns?: ApiRun[]
}

export function fetchVideoRuns(id: string, signal?: AbortSignal, nodeIds?: readonly string[]) {
  if (nodeIds && !nodeIds.length) return Promise.resolve<ApiRun[]>([])
  const timeout = AbortSignal.timeout(10000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  const path = `/api/workflows/${encodeURIComponent(id)}/video-runs`
  if (!nodeIds) return request<ApiRun[]>(path, { cache: 'no-store', signal: requestSignal })
  const paths: string[] = [], prefix = `${path}?nodes=`
  let chunk: string[] = [], length = prefix.length
  for (const nodeId of new Set(nodeIds)) {
    const encoded = encodeURIComponent(nodeId)
    if (prefix.length + encoded.length > 6000) return Promise.reject(new Error('任务查询范围无效，请重新打开画布。'))
    if (chunk.length && (chunk.length === 256 || length + 3 + encoded.length > 6000)) {
      paths.push(prefix + chunk.join('%2C')); chunk = []; length = prefix.length
    }
    length += (chunk.length ? 3 : 0) + encoded.length; chunk.push(encoded)
  }
  if (chunk.length) paths.push(prefix + chunk.join('%2C'))
  const results: ApiRun[][] = new Array(paths.length)
  let next = 0, failed = false
  return Promise.all(Array.from({ length: Math.min(4, paths.length) }, async () => {
    while (!failed && next < paths.length) {
      requestSignal.throwIfAborted()
      const index = next++
      try { results[index] = await request<ApiRun[]>(paths[index], { cache: 'no-store', signal: requestSignal }) }
      catch (error) { failed = true; throw error }
    }
  })).then(() => results.flat())
}

export function listWorkflows() {
  return request<ApiWfListItem[]>('/api/workflows')
}

export type ApiTrashedWorkflow = ApiWfListItem & { trashedAt: string }
export function listTrashedWorkflows() { return request<ApiTrashedWorkflow[]>('/api/workflows/trash', { cache: 'no-store' }) }
export function trashWorkflow(id: string) { return request<void>(`/api/workflows/${encodeURIComponent(id)}/trash`, { method: 'POST' }) }
export function restoreWorkflow(id: string) { return request<ApiWfListItem>(`/api/workflows/${encodeURIComponent(id)}/restore`, { method: 'POST' }) }

export function createWorkflow(name: string) {
  return request<ApiWorkflowDetail>('/api/workflows', {
    method: 'POST',
    body: JSON.stringify({ name }),
  }).then(normalizeWorkflowDetail)
}

export function getWorkflow(id: string, full = false, signal?: AbortSignal) {
  return request<ApiWorkflowDetail>(`/api/workflows/${encodeURIComponent(id)}${full ? '' : '?preview=1'}`, { cache: 'no-store', signal }).then(normalizeWorkflowDetail)
}

export function fetchNodeResult(id: string, nodeId: string, resultId: string, signal?: AbortSignal) {
  return request<ApiWfNode>(`/api/workflows/${encodeURIComponent(id)}/nodes/${encodeURIComponent(nodeId)}/results/${encodeURIComponent(resultId)}`, { signal, cache: 'no-store' })
}

export interface ApiImageSelectionRepair { nodeId: string; imageCurrentId: string; imageHistory: ApiImageVersion[]; attachments: ApiWfAttachment[] }
export interface ApiCanvasSaveResult { imageRepairs?: ApiImageSelectionRepair[]; revisions?: Record<string, string> }

export interface ApiImageMerge {
  sourceNodeId: string
  targetNodeId: string
  sourceCurrentId: string
  targetCurrentId: string
  sourceTitle: string
  targetTitle: string
  versions: { sourceVersionId: string; targetVersionId: string }[]
}
export function saveWorkflow(
  id: string,
  body: { name: string; nodes: ApiWfNode[]; edges: ApiWfEdge[]; groups?: ApiWfGroup[]; nodeVersions?: Record<string, string>; deletedNodeIds?: string[]; imageMerges?: ApiImageMerge[]; resultEdits?: { nodeId: string; resultId: string; before: string; output: string }[] },
  signal?: AbortSignal,
) {
  return request<ApiCanvasSaveResult | null>(`/api/workflows/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
    signal,
  })
}

export interface ApiVideoSubmissionRequest {
  submissionId: string
  node: ApiWfNode
  baseRevision?: string
  inputs?: { node: ApiWfNode; baseRevision?: string; incoming?: ApiWfEdge[] }[]
  edges?: ApiWfEdge[]
}
export interface ApiVideoSubmission {
  submissionId: string
  status: 'accepted' | 'pending' | 'failed' | 'unknown'
  runId?: string
  nodeRevision?: string
  revisions?: Record<string, string>
  message?: string
}
export interface ApiVideoSubmissionResolution {
  closed: boolean
  submission: ApiVideoSubmission
}
function videoSubmissionPath(workflowId: string, nodeId: string) {
  return `/api/workflows/${encodeURIComponent(workflowId)}/nodes/${encodeURIComponent(nodeId)}/video-submissions`
}
export function submitNodeVideo(workflowId: string, nodeId: string, body: ApiVideoSubmissionRequest, signal?: AbortSignal) {
  return request<ApiVideoSubmission>(videoSubmissionPath(workflowId, nodeId), { method: 'POST', body: JSON.stringify(body), signal })
}
export function getNodeVideoSubmission(workflowId: string, nodeId: string, submissionId: string, signal?: AbortSignal) {
  return request<ApiVideoSubmission>(`${videoSubmissionPath(workflowId, nodeId)}/${encodeURIComponent(submissionId)}`, { cache: 'no-store', signal })
}
export function resolveNodeVideoSubmission(workflowId: string, nodeId: string, submissionId: string, signal?: AbortSignal) {
  return request<ApiVideoSubmissionResolution>(`${videoSubmissionPath(workflowId, nodeId)}/${encodeURIComponent(submissionId)}/resolve`, { method: 'POST', cache: 'no-store', signal })
}
export function fetchVideoNodeResult(workflowId: string, nodeId: string, runId: string, signal?: AbortSignal) {
  return request<ApiWfNode>(`/api/workflows/${encodeURIComponent(workflowId)}/nodes/${encodeURIComponent(nodeId)}/video-result?runId=${encodeURIComponent(runId)}`, { cache: 'no-store', signal })
}

// 必须指定起始任务，仅运行当前任务或当前及下游。
export function runWorkflow(id: string, from: string, mode: 'downstream' | 'single' = 'downstream', signal?: AbortSignal) {
  if (!from.trim()) return Promise.reject(new Error('请先选择要运行的任务'))
  return request<{ runId: string }>(`/api/workflows/${encodeURIComponent(id)}/run`, {
    method: 'POST',
    body: JSON.stringify({ from, mode }),
    signal,
  })
}

export function retryBrowserVideo(id: string, runId: string, signal?: AbortSignal) {
  return request<{ runId: string }>(`/api/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/retry-video`, { method: 'POST', signal })
}

export function fetchRunHistory(id: string) {
  return request<ApiRunSummary[]>(`/api/workflows/${encodeURIComponent(id)}/history?summary=1`)
}

export interface ApiRunSummary { id: string; status: string; startedAt: string; nodeCount: number }
export function fetchHistoryRun(id: string, runId: string) {
  return request<ApiRun>(`/api/workflows/${encodeURIComponent(id)}/history/${encodeURIComponent(runId)}`)
}
export function fetchRunOutputs(id: string, runId: string, nodes: string[], signal?: AbortSignal) {
  return request<Record<string, ApiNodeRun>>(`/api/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/outputs`, { method: 'POST', body: JSON.stringify({ nodes }), signal })
}

export function fetchRun(id: string, runId: string, signal?: AbortSignal) {
  return request<ApiRun>(`/api/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`, { signal: signal && AbortSignal.any([signal, AbortSignal.timeout(10000)]), cache: 'no-store' })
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
  priceDescription?: PriceDescription
  referencePrice?: PriceVersion | null
  price?: ApiModelPrice
  requestPrice?: ApiModelRequestPrice
  id?: string
  ref: string
  name: string
  source: 'builtin' | 'platform' | 'user'
  base?: string
  model?: string
  keyMasked?: string
  /** 仅本人自建模型：所属连接（同一地址与 Key 下的多个模型）、连接名称与系列/协议/能力配置。 */
  connectionId?: string
  connectionName?: string
  settings?: TextModelSettings
}

/** 文本模型的系列、实际接口协议、网关预设、能力覆盖与思考参数；空值表示沿用默认。 */
export interface TextModelSettings {
  family?: '' | 'generic' | 'deepseek' | 'openai' | 'anthropic'
  protocol?: '' | 'chat_completions' | 'responses' | 'messages'
  gateway?: '' | 'standard' | 'newapi' | 'sub2api'
  tools?: boolean
  vision?: boolean
  effort?: string
  thinking?: string
  thinkingBudget?: number
}

/** key 留空表示保持原值（加入已有连接时沿用该连接的 Key）；Key 只提交给服务器，不在浏览器保存。 */
export interface ModelReq {
  referencePrice?: PriceVersion | null
  name: string
  base: string
  model: string
  key: string
  connectionId?: string
  connectionName?: string
  settings?: TextModelSettings
}

export function listModels(signal?: AbortSignal) {
  return request<ApiModel[]>('/api/workflows/models', { signal })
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

/** 我的模型：由服务器用本人 Key 读取上游模型目录（只读，不保存、不返回 Key）。Key 留空时沿用本人同连接、同地址已保存的 Key。 */
export interface MyModelCatalogReq { connectionId?: string; base: string; key?: string; protocol: string; gateway?: string }
export interface MyModelCatalog { models: { id: string; name?: string }[]; truncated: boolean; notice?: string }
export function discoverMyModels(body: MyModelCatalogReq) {
  return request<MyModelCatalog>('/api/workflows/models/catalog', { method: 'POST', body: JSON.stringify(body) })
}

export interface ApiVideoModel {
  priceDescription?: PriceDescription
  executionKind?: string
  runtime?: 'electron' | 'chrome'
  connectionName?: string
  price?: ApiModelPrice
  requestPrice?: ApiModelRequestPrice
 icon?: string
 referenceReady?: boolean
	modes?: ApiVideoMode[]
	defaultMode?: string
	ready?: boolean
	configError?: string
  id?: string
  ref: string
  name: string
  source: 'builtin' | 'platform' | 'user' | 'personal'
  protocol: string
  base?: string
  model?: string
  keyMasked?: string
}

export interface ApiVideoMode {
 durationOptions?: number[]
 durationDefault?: number
 generateAudio?: boolean
 cameraMovements?: string[]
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

export function listVideoModels(signal?: AbortSignal) {
  return request<{ list: ApiVideoModel[]; protocols: string[] }>('/api/workflows/video-models', { signal })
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

// 普通单图片的独立提交：只携带当前图片块及其直接参考来源；生成状态、历史与费用由服务端决定。
export interface ApiImageSubmissionRequest {
  submissionId: string
  node: ApiWfNode
  baseRevision?: string
  inputs?: { node: ApiWfNode; baseRevision?: string }[]
  edges?: ApiWfEdge[]
}
// accepted 只表示本站已受理并固定原 img_ 任务；pending／unknown 不能当作明确失败。
export interface ApiImageSubmission {
  submissionId: string
  status: 'accepted' | 'pending' | 'failed' | 'unknown'
  generationId?: string
  nodeRevision?: string
  revisions?: Record<string, string>
  message?: string
}
export interface ApiImageState { nodeId: string; missing?: boolean; taskRevision?: string; imageCurrentId?: string; imageGeneration?: ApiImageGeneration }
export interface ApiImageResult { nodeId: string; taskRevision?: string; imageCurrentId?: string; attachments?: ApiWfAttachment[]; imageGeneration?: ApiImageGeneration; version?: ApiImageVersion }
function imageSubmissionPath(workflowId: string, nodeId: string) {
  return `/api/workflows/${encodeURIComponent(workflowId)}/nodes/${encodeURIComponent(nodeId)}/image-submissions`
}
export function submitNodeImage(workflowId: string, nodeId: string, body: ApiImageSubmissionRequest, signal?: AbortSignal) {
  return request<ApiImageSubmission>(imageSubmissionPath(workflowId, nodeId), { method: 'POST', body: JSON.stringify(body), signal })
}
export function getNodeImageSubmission(workflowId: string, nodeId: string, submissionId: string, signal?: AbortSignal) {
  return request<ApiImageSubmission>(`${imageSubmissionPath(workflowId, nodeId)}/${encodeURIComponent(submissionId)}`, { cache: 'no-store', signal })
}
export function fetchImageResult(workflowId: string, nodeId: string, generationId: string, signal?: AbortSignal) {
  return request<ApiImageResult>(`/api/workflows/${encodeURIComponent(workflowId)}/nodes/${encodeURIComponent(nodeId)}/image-result?generationId=${encodeURIComponent(generationId)}`, { cache: 'no-store', signal })
}
// 只查询明确的图片块：去重后每批最多 256 个、完整编码 URL 不超过 6000 字节，最多四路；空集合不请求、不回退整图。
export function fetchImageStates(workflowId: string, nodeIds: readonly string[], signal?: AbortSignal): Promise<ApiImageState[]> {
  if (!nodeIds.length) return Promise.resolve([])
  const timeout = AbortSignal.timeout(10000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  const prefix = `/api/workflows/${encodeURIComponent(workflowId)}/image-generations?nodes=`
  const paths: string[] = []
  let chunk: string[] = [], length = prefix.length
  for (const nodeId of new Set(nodeIds)) {
    const encoded = encodeURIComponent(nodeId)
    if (prefix.length + encoded.length > 6000) return Promise.reject(new Error('任务查询范围无效，请重新打开画布。'))
    if (chunk.length && (chunk.length === 256 || length + 3 + encoded.length > 6000)) {
      paths.push(prefix + chunk.join('%2C')); chunk = []; length = prefix.length
    }
    length += (chunk.length ? 3 : 0) + encoded.length; chunk.push(encoded)
  }
  if (chunk.length) paths.push(prefix + chunk.join('%2C'))
  const results: ApiImageState[][] = new Array(paths.length)
  let next = 0, failed = false
  return Promise.all(Array.from({ length: Math.min(4, paths.length) }, async () => {
    while (!failed && next < paths.length) {
      requestSignal.throwIfAborted()
      const index = next++
      try { results[index] = await request<ApiImageState[]>(paths[index], { cache: 'no-store', signal: requestSignal }) }
      catch (error) { failed = true; throw error }
    }
  })).then(() => results.flat())
}

export function getImageGeneration(workflowId: string, nodeId: string) { return request<ApiWfNode>(`/api/workflows/${encodeURIComponent(workflowId)}/nodes/${encodeURIComponent(nodeId)}/image-generation`) }
export function controlImageGeneration(workflowId: string, nodeId: string, generationId: string, action: 'pause' | 'resume') {
  return request<ApiWfNode>(`/api/workflows/${encodeURIComponent(workflowId)}/nodes/${encodeURIComponent(nodeId)}/image-generation/${action}`, { method: 'POST', body: JSON.stringify({ generationId }) })
}
