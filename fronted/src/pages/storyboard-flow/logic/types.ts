import type { Usage } from '../../../api/wallet'
// storyboard-flow 页面的公共类型定义。

import type { ApiImageConfig, ApiImageGeneration, ApiImageVersion } from '../../../api/workflow'

export interface FlowNode {
  taskRevision?: string
  imagePreset?: { id: string; name: string } // 创建时的预设分类快照，仅用于整理
  imageCategory?: 'character' | 'scene' | 'prop' | 'other' // 手动分类优先，仅用于整理
  imageSubject?: import('../../../api/workflow').ApiImageSubject // 主体与形象标注，仅用于参考图匹配
  canvasActionFor?: string
  autoOutputFor?: string // 后端为文本任务自动创建的右侧只读输出展示块来源节点
  resultCurrentId?: string
  resultHistory?: { id: string; runId: string; createdAt: string; state: NodeRun; editBase?: string }[]
  imageGeneration?: ApiImageGeneration
  imageDisplayOnly?: boolean
  mediaDisplayOnly?: boolean
  image?: ApiImageConfig
  imageHistory?: ApiImageVersion[]
  imageCurrentId?: string
  videoPreferred?: boolean // 同一版本系列中最终采用的版本，仅用于编辑展示
  inputs?: NodePort[] | null
  outputs?: NodePort[] | null
  id: string
  title: string
  titleSource?: 'auto' | 'user'
  icon: string
  io: boolean
  x: number
  y: number
  model: string
  instructions: string // 隐藏的任务级 system/project 指令，不显示在正文输入框
  instr: string // 兼容旧正文字段；仅在 input 为空时作为正文回落
  input: string
  inputMode?: 'auto' | 'override' // 兼容旧数据；不控制连线输入
  videoInputOverride?: string | null // 视频块独立输入；缺省跟随上游，空字符串表示主动清空
  reads: string[]
  writes: string[]
  attachments?: NodeAttachment[] // 附件:引用资产库文件,运行时由后端注入任务输入
  role?: NodeRole // 块类型;旧数据无此字段,按 io 推断
  video?: VideoParams // 视频生成参数(仅 role=video;此时 model 存视频模型引用)
}

export interface FlowGroup { id: string; name: string; nodeIds: string[]; collapsed: boolean }

// 视频生成参数;空值表示厂商默认,不支持的参数由后端 driver 忽略
export interface VideoParams {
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

// 块类型:输入/输出为直通块,work 为 AI 任务,universal 万能块 = 输入 + AI + 输出全能力,
// image 图片块(挂图片供下游 @ 引用),video 视频生成块(提示词 + 参考图 + 参考音频 → 视频)
export type NodeRole = 'input' | 'output' | 'work' | 'universal' | 'image' | 'video'

// 节点附件:文本类全文注入本任务输入,图片类交给支持视觉的模型
export interface NodeAttachment {
  assetId: string
  name: string
  kind: string // 资产库口径:img / audio / video / doc
  mime?: string
  size?: number
}

export interface FlowEdge {
  kind?: 'version' // 视频版本关联，不消费原视频产物、不扩大执行范围
  from: string
  to: string
  fromPort?: string
  toPort?: string
  fromSide?: 'left' | 'right'
  toSide?: 'left' | 'right'
}

export type PortDirection = 'input' | 'output'
export type PortSide = 'left' | 'right' | 'top' | 'bottom'
export interface NodePort { id: string; name: string; side?: PortSide }
export interface NodePortView extends NodePort { side: PortSide; offset: number; connections: string[] }

export type NodeStatus = 'idle' | 'queued' | 'running' | 'done' | 'failed'

export interface NodeRun {
  errorCode?: string
  videoFailureCode?: string
  videoRetryRunId?: string
  queue?: import('../../../api/workflow').ApiQueueStatus
  videoProgress?: { phase: string; progress: number; kind: string; label?: string; generationStartedAt?: string; generationElapsedMs?: number; generationAverageMs?: number }
  canvasFailure?: { stage?: string; httpStatus?: number; businessCode?: number; assetStatus?: number; taskCode?: number; assetCode?: number }
  generationId?: string
  inputSnapshot?: { prompt: string; model: string }
 usage?: Usage
  videoSnapshot?: VideoSnapshot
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

export interface VideoSnapshot { prompt: string; model: string; params: VideoParams; references: string[] }


export type RunStatus = 'idle' | 'running' | 'done' | 'failed' | 'stopped'

export interface NodeMedia {
  assetId: string
  name: string
  mime?: string
  url: string
  kind: 'image' | 'video' | 'audio'
  source: 'attachment' | 'output'
}

// 画布节点的展示数据(由主 hook 派生,组件只负责渲染)
export interface NodeView {
  videoRunId?: string
  videoSubmitting?: boolean
  videoActivityHint?: string
  referenceUploading?: boolean
  statePreview?: boolean
  queuePosition?: number
  queueTotal?: number
  submissionFeedback?: import('./taskCardFeedback').TaskCardMessage
  videoProgress?: number
  videoProgressLabel?: string
  videoProgressKind?: import('./videoGenerationProgress').VideoProgressKind
  videoProgressCompact?: boolean
  generationEstimate?: import('../../../hooks/useGenerationEstimate').GenerationEstimate
  videoPaused?: boolean
  videoResumeRunId?: string
  videoStopLabel?: string
  videoReviewRejected?: boolean
  videoRetryRunId?: string
  autoOutputFor?: string
  resultCount?: number
 usage?: Usage
  imageError?: string
  imageFeedback?: import('./taskCardFeedback').TaskCardMessage
  imageProgress?: number
  imageProgressAssetId?: string
  imageProgressCompact?: boolean
  imagePaused?: boolean
  imageDisplayOnly?: boolean
  mediaDisplayOnly?: boolean
  imageHistoryCount?: number
  videoPreferred?: boolean
  subjectBadge?: string // 图片块左上角的主体/形象角标，如「张三 · 冬装 ★」
  canvasPorts: NodePortView[]
  inputPorts: NodePortView[]
  outputPorts: NodePortView[]
  width: number
  height: number
  inputLoading: boolean
  x: number
  y: number
  id: string
  title: string
  icon: string
  io: boolean
  model: string
  instr: string
  preview: string // 卡片中的有效任务内容:IO 节点显示输入,AI 节点优先提示词并回落任务指令
  previewLabel: string // 卡片任务内容的实际来源:内容 / 提示词 / 指令
  instructionPreview: string // 已配置任务指令的紧凑预览
  inputReadOnly: boolean // 输入/输出直通连线只读；普通/万能文字任务与视频保留本块编辑
  hasUpstreamInput: boolean
  inputOverridden: boolean
  inputPreview: string // 当前任务实际输入预览，不添加来源或分隔标题
  inputContent: string // 编辑面板中展示的完整当前输入
  automaticInputContent: string // 按连线汇聚的上游输入；无连线时为起始内容
  upstreamTextReferences?: UpstreamTextReference[] // 直接文字上游,在正文输入框上方以引用卡片展示
  inputMode: 'auto' | 'override' // auto 跟随上游；override 为本块输入
  statusCls: 'stIdle' | 'stQueued' | 'stRunning' | 'stDone' | 'stFailed'
  statusText: string
  selected: boolean
  multiSelected?: boolean
  statText: string
  output: string
  outputUrl: string // 媒体产物(视频等)的预览地址;无产物为空串
  outputMime: string
  error: string // 最近一次执行失败的原因，媒体编辑器可直接查看
  role?: NodeRole
  imageThumbs: { assetId: string; name: string; thumb: string }[] // 图片块卡片上的缩略图
  mediaItems: NodeMedia[] // 画布与查看窗口共用的媒体，视频生成结果排在上传文件前
  mediaEmptyText: string
  mediaNotice: string
  settingsOpen: boolean
  renaming: boolean // 是否正在画布上重命名(标题变为输入框)
  hasInstr: boolean // 本任务是否已配置任务指令(决定按钮文案「添加指令/编辑指令」)
  attachCount: number // 节点附件数(卡片上以 📎n 提示)
  attachments: NodeAttachment[]
  roleText: string // 块类型徽标文案(输入/输出/万能;工作块不显示)
  canResume: boolean // 是否可「从此节点续跑」(有上次运行且当前未在运行)
  runDisabled: boolean // 卡片运行按钮是否禁用(工作流正在运行时)
  modelRef: string // model 字段是解析后的展示名,modelRef 是节点存储的引用值
  video: VideoParams // 视频生成参数(仅 role=video 有意义;无配置时为空对象)
  extraPromptPreview: string // 视频块的补充提示词预览(卡片次要区展示;非视频块为空串)
}

export interface UpstreamTextReference {
  id: string
  title: string
  text: string
  status: string
  ready: boolean
  truncated: boolean
}

// 模型设置表单
export interface ModelForm {
  id: string
  name: string
  base: string
  model: string
  key: string
}

// 视频模型设置表单(protocol 为厂商协议,候选来自后端)
export interface VideoModelForm {
  id: string
  name: string
  protocol: string
  base: string
  model: string
  key: string
}

export interface EdgeView {
  hidden?: boolean
  version?: boolean
  bounds?: { left: number; right: number; top: number; bottom: number }
  d: string
  kind: '' | 'active' | 'done'
  inputHighlighted?: boolean
  selected: boolean
}


// 画布右键菜单状态(x/y 为屏幕坐标,worldX/worldY 为画布世界坐标)
export interface CtxMenuState {
  x: number
  y: number
  kind: 'canvas' | 'node' | 'template' | 'port' | 'edge' | 'selection'
  nodeIds?: string[]
  edge?: FlowEdge
  edgeAction?: 'cut' | 'menu'
  title: string
  nodeId?: string
  nodeRole?: NodeRole
  imageDisplayOnly?: boolean
  mediaDisplayOnly?: boolean
  port?: { id: string; direction: PortDirection; connectionCount: number }
  templateId?: string
  worldX: number
  worldY: number
}

// AI 提示框状态
export interface AiDialogState {
  mode: 'node' | 'create-nodes' | 'polish'
  model: string
  error?: string
  nodeId?: string
  worldX?: number
  worldY?: number
  loading: boolean
  result: { title?: string; instr: string; nodes?: { role: 'image' | 'video' | 'work' | 'universal'; title: string; prompt: string; instructions?: string }[] } | null
}

export interface EditableGraph { nodes: FlowNode[]; edges: FlowEdge[]; groups: FlowGroup[] }
