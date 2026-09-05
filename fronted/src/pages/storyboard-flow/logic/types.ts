// storyboard-flow 页面的公共类型定义。

export interface FlowNode {
  id: string
  title: string
  icon: string
  io: boolean
  x: number
  y: number
  model: string
  instructions: string // 本任务的指令(仅对本任务生效,任务之间只共享记忆池)
  instr: string // 本任务的提示词
  input: string
  inputMode?: 'auto' | 'override' // 旧数据无此字段时按 auto 处理
  reads: string[]
  writes: string[]
  attachments?: NodeAttachment[] // 附件:引用资产库文件,运行时由后端注入任务输入
  role?: NodeRole // 块类型;旧数据无此字段,按 io 推断
  video?: VideoParams // 视频生成参数(仅 role=video;此时 model 存视频模型引用)
}

// 视频生成参数;空值表示厂商默认,不支持的参数由后端 driver 忽略
export interface VideoParams {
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
  from: string
  to: string
}

export type NodeStatus = 'idle' | 'queued' | 'running' | 'done' | 'failed'

export interface NodeRun {
  status: string
  output: string
  outputAssetId?: string // 媒体产物(视频等)的资产库 id
  outputMime?: string
  tokens: number
  durationMs: number
  error?: string
}

export interface LogEntry {
  time: string
  level: string
  message: string
}

export interface MemoryEntry {
  key: string
  value: string
  by: string
  readBy: string[]
  updatedAt: string
}

export type RunStatus = 'idle' | 'running' | 'done' | 'failed' | 'stopped'

// 画布节点的展示数据(由主 hook 派生,组件只负责渲染)
export interface NodeView {
  id: string
  title: string
  icon: string
  io: boolean
  model: string
  instr: string
  preview: string // 卡片中的有效任务内容:IO 节点显示输入,AI 节点优先提示词并回落任务指令
  previewLabel: string // 卡片任务内容的实际来源:内容 / 提示词 / 指令
  instructionPreview: string // 已配置任务指令的紧凑预览
  inputSourceText: string // 当前输入来源:本任务输入或直接上游任务
  inputPreview: string // 当前任务实际输入预览(本任务附加输入 + 已有上游输出)
  inputContent: string // 编辑面板中展示的完整当前输入
  automaticInputContent: string // 恢复自动模式后的完整上游输入
  inputMode: 'auto' | 'override' // 当前输入是自动汇聚还是人工覆盖
  statusCls: 'stIdle' | 'stQueued' | 'stRunning' | 'stDone' | 'stFailed'
  statusText: string
  selected: boolean
  statText: string
  output: string
  outputUrl: string // 媒体产物(视频等)的预览地址;无产物为空串
  outputMime: string
  role?: NodeRole
  imageThumbs: { assetId: string; name: string; thumb: string }[] // 图片块卡片上的缩略图
  settingsOpen: boolean
  renaming: boolean // 是否正在画布上重命名(标题变为输入框)
  hasInstr: boolean // 本任务是否已配置任务指令(决定按钮文案「添加指令/编辑指令」)
  attachCount: number // 节点附件数(卡片上以 📎n 提示)
  roleText: string // 块类型徽标文案(输入/输出/万能;工作块不显示)
  canResume: boolean // 是否可「从此节点续跑」(有上次运行且当前未在运行)
  runDisabled: boolean // 卡片运行按钮是否禁用(工作流正在运行时)
  modelRef: string // model 字段是解析后的展示名,modelRef 是节点存储的引用值
  video: VideoParams // 视频生成参数(仅 role=video 有意义;无配置时为空对象)
  extraPromptPreview: string // 视频块的补充提示词预览(卡片次要区展示;非视频块为空串)
  readsText: string // 读取/写入记忆池的键(逗号分隔的展示文本)
  writesText: string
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
  d: string
  kind: '' | 'active' | 'done'
  selected: boolean
}

export type DrawerTab = 'mem' | 'log' | 'history'

// 画布右键菜单状态(x/y 为屏幕坐标,worldX/worldY 为画布世界坐标)
export interface CtxMenuState {
  x: number
  y: number
  kind: 'canvas' | 'node'
  nodeId?: string
  worldX: number
  worldY: number
}

// AI 提示框状态
export interface AiDialogState {
  mode: 'node' | 'polish'
  nodeId?: string
  worldX?: number
  worldY?: number
  loading: boolean
  result: { title?: string; instr: string } | null
}
