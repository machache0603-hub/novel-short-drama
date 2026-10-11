import { lastCanvas, rememberCanvas } from './canvasHistory'
import { currentResultStates, currentTextResult, editResultText, resultTextEdits } from './resultTextEditing'
import { formatTaskInput } from './formatTaskInput'
import { collectImageReferences } from './imageReferences'
import { IMAGE_ACTION_PROMPTS, IMAGE_ACTIONS, IMAGE_PRESETS } from './imageNodeActions'
import { resultAdoption } from './nodeResultSelection'
import type { NodeResult } from './nodeResults'
import { getImageGeneration } from '../../../api/workflow'
import { canvasImageNodes, canvasMediaError } from './canvasImages'
import type { DragEvent, ChangeEvent } from 'react'
import { canvasDropTarget, canvasSide, connectCanvasNodes, edgeTouchesSide } from './canvasConnections'
import { fillVideoDefaults, videoNodeDefaults } from './videoDefaults'
// storyboard-flow 页面主 hook:集中管理工作流定义、画布交互、运行轮询与弹层状态。
// 画布的几何写入(节点位移、世界变换、拖拽中的连线重绘)全部走回调式 ref + 命令式 DOM,
// 不经过 React 渲染,以满足本项目的 React Compiler lint 约束并保证拖拽流畅。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { adoptImage, appendImage, currentImage, imageFileError, imageReferenceSizeError } from './imageTask'
import { pollRun } from './runPolling'
import { useNodeResults } from './useNodeResults'
import { buildRunHistoryViews } from './runHistory'
import { assistModelNotice, preferredAssistModel } from './assistModels'
import { H3_PROTOCOL, patchVideoModelForm, selectableVideoModels, selectableVideoProtocols, videoModelDialogOptions, videoModelFormError } from './videoModels'
import { taskModelSelectOptions, workflowSelectOptions } from './flowSelect'
import { changeVideoMode, collectVideoReferences, currentVideoMode, referenceFileError, videoReferenceLimits, videoModes } from './videoModes'
import { inputSources, type InputSourceView } from './inputSources'
import { preferVideo, videoFamilies } from './videoComparison'
import { checkWorkflow, type RunCheck, type RunIntent } from './runPreflight'
import { initialRunStates } from './runScope'
import { createVideoVersion, shouldCreateVideoVersion } from './videoVersions'
import { fitCanvasViewport, MAX_CANVAS_ZOOM, MIN_CANVAS_ZOOM, readViewport, restoreViewport, snapshotViewport, writeViewport, type SavedCanvasViewport } from './canvasViewport'
import { useFrameQueue } from './useFrameQueue'
import { useStableEvent } from './useStableEvent'
import type { EdgeActionEvent } from './useEdgeLine'
import { buildNodeViews, assembleEffectiveInput } from './nodeViews'
import { canEditConnectedText, hasTextUpstream, editableInputPatch, hasVideoInputOverride, inputPatch, standaloneInput } from './taskInput'
import { usePointerDrag } from '../../../hooks/usePointerDrag'
import { alignNode } from './nodeAlignment'
import { useAlignmentGuides } from './useAlignmentGuides'
import { applyNodePositions, layoutWorkflow } from './workflowLayout'
import { selectNodesInRect, toggleCtrlSelection, translateSelectedNodes } from './canvasSelection'
import { useWorkflowGraph } from './useWorkflowGraph'
import { isAdminView } from '../../../utils/adminView'
import { collapsedGroupIndex, groupViews } from './workflowGroups'
import { contextMenuAnchor, keepTextContextMenu, stopContextMenu, useFlowContextMenu } from './useFlowContextMenu'
import { isMediaRole, nodeClickTarget, videoGenerationState } from './nodeMedia'
import { nodePorts, PORT_SIDES, upstreamNodeIndex, withoutPortEdges } from './nodePorts'
import type {
  ChangeEvent as ReactChangeEvent,
  FormEvent as ReactFormEvent,
  ClipboardEvent as ReactClipboardEvent,
	DragEvent as ReactDragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react'
import {
  caretRectIn,
  insertReferenceChip,
  mentionQueryInEditor,
  placeCaretAtEnd,
  refHtmlToText,
  refTextToHtml,
  selectMentionRange,
} from './refInput'
import { assetRawUrl, fetchAssetTree, listAssets, uploadAssets } from '../../../api/asset'
import { listCharacters } from '../../../api/preset'
import type { ApiCharacter } from '../../../api/preset'
import { createEntry, saveFile } from '../../../api/workspace'
import type { ApiAsset, ApiDirNode } from '../../../api/asset'
import {
  assistWorkflow,
  createModel,
  createTemplate,
  createVideoModel,
  createWorkflow,
  deleteModel,
  deleteTemplate,
  deleteVideoModel,
  deleteWorkflow as apiDeleteWorkflow,
  deleteWorkflowMemory,
  fetchRunHistory,
  fetchHistoryRun,
  fetchRunOutputs,
  getWorkflow,
  listModels,
  listTemplates,
  listVideoModels,
  listWorkflows,
  runWorkflow,
  saveWorkflow,
  stopRun,
  updateModel as apiUpdateModel,
  updateVideoModel as apiUpdateVideoModel,
  upsertWorkflowMemory,
} from '../../../api/workflow'
import type { ApiModel, ApiRunSummary, ApiTemplate, ApiVideoModel, ApiWfListItem, ApiWorkflowDetail } from '../../../api/workflow'
import { usePanelResize } from '../../../hooks/usePanelResize'
import { NODE_H, NODE_W, edgeBounds, edgePath, edgePathTo, imageNodeSize, nodeCenter, type Size } from './graph'
import { BLANK_SEED, DEFAULT_WORKFLOW_NAME, ROLE_SEEDS } from './library'
import type { NodeSeed } from './library'
import type {
  AiDialogState,
  DrawerTab,
  EdgeView,
  FlowEdge,
  FlowNode,
  NodeAttachment,
  NodeRole,
  LogEntry,
  MemoryEntry,
  ModelForm,
  NodeRun,
  RunStatus,
  VideoModelForm,
  VideoParams,
  PortDirection,
  PortSide,
} from './types'

const EMPTY_MODEL_FORM: ModelForm = { id: '', name: '', base: '', model: '', key: '' }
const EMPTY_VIDEO_MODEL_FORM: VideoModelForm = { id: '', name: '', protocol: '', base: '', model: '', key: '' }

// 节点附件上传的落盘目录(资产库内)
const ATTACH_DIR = '工作流附件'

// flattenDirs 把资产库目录树摊平成下拉选项,层级用全角空格缩进表示
function flattenDirs(nodes: ApiDirNode[], depth: number): { path: string; label: string }[] {
  const out: { path: string; label: string }[] = []
  for (const n of nodes) {
    out.push({ path: n.path, label: `${'　'.repeat(depth)}${n.name}` })
    out.push(...flattenDirs(n.children, depth + 1))
  }
  return out
}

function attachmentOf(a: ApiAsset): NodeAttachment {
  return { assetId: a.id, name: a.name, kind: a.kind, mime: a.mime, size: a.size }
}

function uniqueAttachments(assets: ApiAsset[]): NodeAttachment[] {
  return [...new Map(assets.map((asset) => [asset.id, attachmentOf(asset)])).values()]
}


const SIDEBAR_W_KEY = 'mojian-flow-sidebar-w'
const DRAWER_H_KEY = 'mojian-flow-drawer-h'
const AUTOSAVE_MS = 4000 // 自动保存的快照对比间隔

// 引用编辑器的目标字段:任务指令 / 提示词 / 输入
type RefTarget = 'instructions' | 'instr' | 'input'

// 文件名里不能出现的字符统一替换为 -(产出落盘用)
function sanitizeName(s: string): string {
  return s.replaceAll(/[\\/:*?"<>|]/g, '-').trim() || '未命名'
}

// 卡片只展示紧凑摘要,完整内容仍可在输入/输出区域查看。

function readStoredSize(key: string, def: number, min: number, max: number): number {
  try {
    const v = Number(localStorage.getItem(key))
    if (Number.isFinite(v) && v >= min && v <= max) return v
  } catch {
    // 忽略
  }
  return def
}

function storeSize(key: string, v: number) {
  try {
    localStorage.setItem(key, String(v))
  } catch {
    // 忽略
  }
}


let nodeIdSeq = 0

// newNodeId 生成节点 id(时间戳 + 自增序号,避免同一毫秒内创建多个节点时撞车)
function newNodeId(): string {
  nodeIdSeq += 1
  return `n${Date.now().toString(36)}${nodeIdSeq.toString(36)}`
}

const TOAST_MS = 2400

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return `${fallback}:${err.message}`
  return fallback
}


export type FlowController = ReturnType<typeof useStoryboardFlow>

export function useStoryboardFlow(initialWorkflowId = '', userId?: number) {
  const { trackDrag, cancelDrag } = usePointerDrag()
  const { setAlignmentEl, drawAlignmentGuides, clearAlignmentGuides } = useAlignmentGuides()
  const { enqueue: queueFrame, flush: flushFrame } = useFrameQueue()
  // ---------- 工作流定义 ----------
  const [wfId, setWfId] = useState('')
  const [wfName, setWfName] = useState('')
  const graphHistory = useWorkflowGraph()
  const { nodes, edges, groups, setNodes, setEdges, setGroups } = graphHistory
  const [inputSourceView, setInputSourceView] = useState<InputSourceView | null>(null)
  const [sourceRestoring, setSourceRestoring] = useState(false)
  const [comparisonNodeId, setComparisonNodeId] = useState('')
  const inspectionSequence = useRef(0)
  const runCheckRefreshSequence = useRef(0)
  const [runCheck, setRunCheck] = useState<RunCheck | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [canvasImageUploading, setCanvasImageUploading] = useState(false)
  const canvasUploadBusy = useRef(false)
  const canvasUploadTarget = useRef<{ workflowId: string; sequence: number; worldX: number; worldY: number } | null>(null)
  const [referenceUploading, setReferenceUploading] = useState(false)
  const referenceUploadRef = useRef(false)
  const taskImageUploadsRef = useRef(0)

  // ---------- 运行状态 ----------
  const [runId, setRunId] = useState('')
  const [runStatus, setRunStatus] = useState<RunStatus>('idle')
  const [runStates, setRunStates] = useState<Record<string, NodeRun>>({})
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [memory, setMemory] = useState<MemoryEntry[]>([])

  // ---------- 画布与界面 ----------
  const [zoomPct, setZoomPct] = useState(100)
  const [selected, setSelected] = useState<string | null>(null)
  const [mediaPreviewNodeId, setMediaPreviewNodeId] = useState<string | null>(null)
  // 按资产缓存原始尺寸，虚拟列表卸载/重挂载或复制节点时仍使用同一比例。
  const [imageSizes, setImageSizes] = useState<ReadonlyMap<string, Size>>(() => new Map())
  const onImageSize = useCallback((assetId: string, width: number, height: number) => {
    if (!assetId || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
    setImageSizes((previous) => {
      const size = previous.get(assetId)
      if (size?.width === width && size.height === height) return previous
      return new Map(previous).set(assetId, { width, height })
    })
  }, [])
  const [selectedEdge, setSelectedEdge] = useState<FlowEdge | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [imageHistoryOpen, setImageHistoryOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [outputExpanded, setOutputExpanded] = useState(false) // 设置面板中输出区是否展开全文
  const [instrNodeId, setInstrNodeId] = useState<string | null>(null) // 任务指令弹窗对应的节点

  // ---------- 多工作流 / 自动保存 / 撤销删除 ----------
  const [wfList, setWfList] = useState<ApiWfListItem[]>([])
  const [delArmed, setDelArmed] = useState(false) // 删除工作流的两段式确认态
  const delArmTimerRef = useRef(0)
  const cancelDeleteWorkflow = useCallback(() => {
    window.clearTimeout(delArmTimerRef.current)
    delArmTimerRef.current = 0
    setDelArmed(false)
  }, [])
  useEffect(() => () => window.clearTimeout(delArmTimerRef.current), [])
  const lastSavedRef = useRef<{ name: string; nodes: FlowNode[]; edges: FlowEdge[]; groups: import('./types').FlowGroup[] } | null>(null)
  const saveInFlightRef = useRef<Promise<boolean> | null>(null)
  const runStartPendingRef = useRef(false)
  const graphRef = useRef<{ nodes: FlowNode[]; edges: FlowEdge[] }>({ nodes: [], edges: [] })
  const lastModelRef = useRef('') // 最近一次手选的模型,新建节点默认继承
  const [history, setHistory] = useState<ApiRunSummary[]>([]) // 历史列表只取摘要，点击时加载
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [historyOpeningId, setHistoryOpeningId] = useState('')
  const historyRequestRef = useRef(0)
  const activeRunRef = useRef({ workflowId: '', runId: '' })
  const openingRef = useRef(0)
  const [memKey, setMemKey] = useState('') // 记忆池手动编辑表单
  const [memValue, setMemValue] = useState('')
  const [memoryFormOpen, setMemoryFormOpen] = useState(false)
  const [memoryEditing, setMemoryEditing] = useState(false)
  const [memoryBusy, setMemoryBusy] = useState(false)
  const [memoryError, setMemoryError] = useState('')
  const memoryRequestRef = useRef(0)
  const memoryPendingRef = useRef(false)

  // ---------- 资产库选择器(为任务指令弹窗中的节点挑附件) ----------
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerDirs, setPickerDirs] = useState<{ path: string; label: string }[]>([])
  const [pickerDir, setPickerDir] = useState('')
  const [pickerQ, setPickerQ] = useState('')
  const [pickerKind, setPickerKind] = useState<'' | 'img' | 'video' | 'audio'>('')
  const [pickerItems, setPickerItems] = useState<ApiAsset[]>([])
  const [pickerLoading, setPickerLoading] = useState(false)
  const [pickerSel, setPickerSel] = useState<Map<string, ApiAsset>>(new Map())

  // ---------- @ 提及附件与引用编辑器 ----------
  const [mention, setMention] = useState<{
    target: RefTarget
    filter: string
    active: number
    x: number // 提及菜单锚点(光标处的视口坐标)
    y: number
  } | null>(null)
  const instrEdRef = useRef<HTMLDivElement | null>(null) // 指令引用编辑器
  const promptEdRef = useRef<HTMLDivElement | null>(null) // 提示词引用编辑器(任务指令弹窗内)
  const inputEdRef = useRef<HTMLDivElement | null>(null) // 输入引用编辑器
  const editorDirtyRef = useRef(new Set<RefTarget>())
  const editorSourcesRef = useRef(new WeakMap<HTMLDivElement, { id: string; text: string }>())
  const refPreviewElRef = useRef<HTMLDivElement | null>(null) // 引用卡片的悬浮放大预览
  const [inputNodeId, setInputNodeId] = useState<string | null>(null) // 统一任务编辑器中的输入正文
  const [models, setModels] = useState<ApiModel[]>([])
  const [templates, setTemplates] = useState<ApiTemplate[]>([])
  const [characters, setCharacters] = useState<ApiCharacter[]>([]) // 锦囊角色卡:@ 提及候选

  // 角色卡随页面加载读取一次(切页面回来会重新挂载刷新);读取失败不影响工作流本身
  useEffect(() => {
    let alive = true
    listCharacters()
      .then((items) => {
        if (alive) setCharacters(items)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null) // 画布上正在重命名的任务块
  const [multiSelected, setMultiSelected] = useState<ReadonlySet<string>>(new Set()) // Ctrl+框选的多选任务块
  const [modelDlgOpen, setModelDlgOpen] = useState(false)
  const [modelForm, setModelForm] = useState<ModelForm>(EMPTY_MODEL_FORM)
  const [videoModels, setVideoModels] = useState<ApiVideoModel[]>([])
  const [videoProtocols, setVideoProtocols] = useState<string[]>([])
  const [videoModelForm, setVideoModelForm] = useState<VideoModelForm>(EMPTY_VIDEO_MODEL_FORM)
  const [videoModelTarget, setVideoModelTarget] = useState<{ workflowId: string; nodeId: string } | null>(null)
  const [videoModelBindingNodeId, setVideoModelBindingNodeId] = useState('')
  const [videoModelFormOpen, setVideoModelFormOpen] = useState(false)
  const [videoModelSaving, setVideoModelSaving] = useState(false)
  const videoModelSavingRef = useRef(false)
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('log')
  const [drawerOpen, setDrawerOpen] = useState(true)
  // 默认只显示画布；用户通过顶栏按钮手动展开侧栏和底部面板。
  const [drawerVisible, setDrawerVisible] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const sidebarResize = usePanelResize({
    storageKey: SIDEBAR_W_KEY,
    defaultWidth: 300,
    minWidth: 260,
    maxWidth: 440,
  })
  const drawerElRef = useRef<HTMLDivElement | null>(null)
  const drawerHRef = useRef(readStoredSize(DRAWER_H_KEY, 190, 120, 560))
  const [toast, setToast] = useState<string | null>(null)
  const { menu: ctxMenu, setMenu: setCtxMenu, setMenuEl: setCtxMenuEl, onMenuKeyDown } = useFlowContextMenu()
  const [aiDialog, setAiDialog] = useState<AiDialogState | null>(null)
  const [aiPrompt, setAiPrompt] = useState('')
  const [lastAssistModel, setLastAssistModel] = useState('')

  // ---------- refs(画布几何、轮询、计时器) ----------
  const wrapElRef = useRef<HTMLDivElement | null>(null)
  const worldElRef = useRef<HTMLDivElement | null>(null)
  const nodeEls = useRef(new Map<string, HTMLDivElement>())
  const edgeEls = useRef(new Map<number, SVGGElement>())
  const edgePaths = useRef(new Map<number, SVGPathElement[]>())
  const nodeRefs = useRef(new Map<string, (el: HTMLDivElement | null) => void>())
  const edgeRefs = useRef(new Map<number, (el: SVGGElement | null) => void>())
  const adjacentEdges = useRef(new Map<string, number[]>())
  const posRef = useRef(new Map<string, { x: number; y: number }>())
  const panRef = useRef({ x: 0, y: 0 })
  const zoomRef = useRef(1)
  const viewportRef = useRef<{ workflowId: string; ready: boolean; autoFit: boolean; size: Size; saved: SavedCanvasViewport | null; nodes: FlowNode[] }>({ workflowId: '', ready: false, autoFit: false, size: { width: 0, height: 0 }, saved: null, nodes: [] })
  const viewportSaveTimerRef = useRef(0)
  const edgesRef = useRef<FlowEdge[]>([])
  const ghostElRef = useRef<SVGPathElement | null>(null)
  const marqueeElRef = useRef<HTMLDivElement | null>(null) // Ctrl+框选的选框(世界坐标下的 div)
  const connectDragRef = useRef<{ from: string; fromPort: string } | null>(null)
  const overlayDownRef = useRef(false)
  const cancelPollRef = useRef<() => void>(() => {})
  const toastTimerRef = useRef(0)

  useEffect(() => {
    edgesRef.current = edges
    const index = new Map<string, number[]>()
    edges.forEach((e, i) => {
      for (const id of [e.from, e.to]) { const list = index.get(id) ?? []; list.push(i); index.set(id, list) }
    })
    adjacentEdges.current = index
    for (const index of edgeRefs.current.keys()) { if (index >= edges.length) edgeRefs.current.delete(index) }
  }, [edges])
  useEffect(() => {
    const ids = new Set(nodes.map((n) => n.id))
    for (const id of nodeRefs.current.keys()) { if (!ids.has(id)) nodeRefs.current.delete(id) }
  }, [nodes])

  const showToast = useCallback((message: string) => {
    setToast(message)
    window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), TOAST_MS)
  }, [])

  /* ---------- 画布几何(命令式) ---------- */

  const travelGraph = useStableEvent((redo: boolean) => {
    cancelDrag()
    flushFrame()
    clearAlignmentGuides()
    flushEditorDrafts()
    const result = graphHistory.travel(redo)
    if (!result) return
    graphRef.current = result.graph
    edgesRef.current = result.graph.edges
    posRef.current = new Map(result.graph.nodes.map(node => [node.id, { x: node.x, y: node.y }]))
    setSelected(null)
    setSelectedEdge(null)
    setMultiSelected(new Set())
    setSettingsOpen(false)
    setInstrNodeId(null)
    setInputNodeId(null)
    setRenamingNodeId(null)
    setCtxMenu(null)
    if (result.viewport) {
      const restored = restoreViewport(result.viewport, viewportRef.current.size)
      panRef.current = restored.pan
      zoomRef.current = restored.zoom
      setZoomPct(Math.round(restored.zoom * 100))
    }
    applyView()
    showToast(redo ? '已重做' : '已撤销')
    void doSave(true)
  })
  function undoEdit() { travelGraph(false) }
  function redoEdit() { travelGraph(true) }

  function createGroup() {
    flushEditorDrafts()
    const ids = multiSelected.size ? multiSelected : new Set(selected ? [selected] : [])
    if (!ids.size) { showToast('请先 Ctrl / ⌘ 点选或框选任务'); return }
    const existing = graphHistory.readGraph().groups
    if (existing.some(group => group.nodeIds.some(id => ids.has(id)))) { showToast('选中的任务已属于分组，请先解散原分组'); return }
    const name = `分组 ${existing.length + 1}`
    setGroups([...existing, { id: `group_${newNodeId()}`, name, nodeIds: [...ids], collapsed: false }])
    showToast(`已创建「${name}」，拖动组标题可整体移动`)
  }
  function renameGroup(id: string, name: string) {
    const value = name.trim().slice(0, 80)
    if (value) setGroups(previous => previous.map(group => group.id === id && group.name !== value ? { ...group, name: value } : group))
  }
  function toggleGroup(id: string) {
    flushEditorDrafts()
    setGroups(previous => previous.map(group => group.id === id ? { ...group, collapsed: !group.collapsed } : group))
    setSelectedEdge(null)
    setMultiSelected(new Set())
    setSelected(null)
  }
  function dissolveGroup(id: string) { setGroups(previous => previous.filter(group => group.id !== id)); showToast('已解散分组，任务和连线保留') }

  function onGroupMouseDown(event: ReactMouseEvent, id: string) {
    event.stopPropagation()
    if (event.button !== 0 || (event.target as HTMLElement).closest('button,input')) return
    event.preventDefault()
    cancelDrag()
    const group = graphHistory.readGraph().groups.find(item => item.id === id)
    if (!group) return
    const start = new Map(group.nodeIds.flatMap(nodeId => { const pos = posRef.current.get(nodeId); return pos ? [[nodeId, { ...pos }] as const] : [] }))
    const element = wrapElRef.current?.querySelector<SVGGElement>(`[data-group-id="${CSS.escape(id)}"]`)
    let dx = 0, dy = 0
    const draw = () => {
      for (const [nodeId, pos] of start) { posRef.current.set(nodeId, { x: pos.x + dx, y: pos.y + dy }); positionNode(nodeId) }
      element?.setAttribute('transform', `translate(${dx} ${dy})`)
      for (const nodeId of start.keys()) redrawEdgesFor(nodeId)
    }
    const move = (e: MouseEvent) => { dx = Math.round((e.clientX - event.clientX) / zoomRef.current); dy = Math.round((e.clientY - event.clientY) / zoomRef.current); queueFrame('group-drag', draw) }
    const stop = (e: MouseEvent) => {
      move(e); flushFrame(); element?.removeAttribute('transform')
      if (dx || dy) setNodes(previous => applyNodePositions(previous, new Map([...start].map(([nodeId, pos]) => [nodeId, { x: pos.x + dx, y: pos.y + dy }]))))
    }
    const cancel = () => { dx = 0; dy = 0; draw(); element?.removeAttribute('transform') }
    trackDrag(move, stop, cancel)
  }

  function navigateCanvas(x: number, y: number) {
    const wrap = wrapElRef.current
    if (!wrap) return
    viewportRef.current.autoFit = false
    panRef.current = { x: wrap.clientWidth / 2 - x * zoomRef.current, y: wrap.clientHeight / 2 - y * zoomRef.current }
    applyView()
  }

  const persistViewport = useCallback(() => {
    window.clearTimeout(viewportSaveTimerRef.current)
    const view = viewportRef.current
    if (view.ready && view.workflowId && view.size.width > 0 && view.size.height > 0) {
      writeViewport(view.workflowId, snapshotViewport(panRef.current, zoomRef.current, view.size))
    }
  }, [])

  // 离页/刷新立即保存；拖拽和缩放时防抖写入，不在每帧同步写 localStorage。
  useEffect(() => {
    const onHidden = () => { if (document.hidden) persistViewport() }
    window.addEventListener('pagehide', persistViewport)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      persistViewport()
      window.removeEventListener('pagehide', persistViewport)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [persistViewport])

  const applyView = useCallback(() => {
    const el = worldElRef.current
    if (el) {
      el.style.transform = `translate(${panRef.current.x}px, ${panRef.current.y}px) scale(${zoomRef.current})`
    }
    // 点阵背景画在视口层并随视图同步偏移/缩放,平移到任何区域都不会消失
    const wrap = wrapElRef.current
    if (wrap) {
      wrap.style.setProperty('--port-inverse', String(1 / zoomRef.current))
      const size = 12 * zoomRef.current
      wrap.style.backgroundSize = `${size}px ${size}px`
      wrap.style.backgroundPosition = `${panRef.current.x}px ${panRef.current.y}px`
      wrap.dispatchEvent(new CustomEvent('flowviewport', { detail: {
        x: -panRef.current.x / zoomRef.current, y: -panRef.current.y / zoomRef.current,
        width: wrap.clientWidth / zoomRef.current, height: wrap.clientHeight / zoomRef.current, zoom: zoomRef.current,
      } }))
    }
    if (viewportRef.current.ready) {
      window.clearTimeout(viewportSaveTimerRef.current)
      viewportSaveTimerRef.current = window.setTimeout(persistViewport, 250)
    }
  }, [persistViewport])

  const fitViewportNodes = useStableEvent((items: FlowNode[], size: Size) => fitCanvasViewport(items.map((node) => ({
    ...node,
    ...(node.role === 'image' ? imageNodeSize(imageSizes.get(node.attachments?.find((item) => item.kind === 'img')?.assetId ?? '')) : { width: node.role === 'video' ? 236 : NODE_W, height: node.role === 'video' ? 236 * 9 / 16 : NODE_H }),
  })), size))

  const initializeViewport = useStableEvent(() => {
    const view = viewportRef.current
    const wrap = wrapElRef.current
    if (view.ready || !view.workflowId || !wrap || wrap.clientWidth <= 0 || wrap.clientHeight <= 0) return
    view.size = { width: wrap.clientWidth, height: wrap.clientHeight }
    const initial = view.saved ? restoreViewport(view.saved, view.size) : fitViewportNodes(view.nodes, view.size)
    panRef.current = initial.pan
    zoomRef.current = initial.zoom
    view.ready = true
    applyView()
    setZoomPct(Math.round(initial.zoom * 100))
  })

  const activateViewport = useStableEvent((workflowId: string, items: FlowNode[]) => {
    cancelDrag()
    clearAlignmentGuides()
    flushFrame()
    persistViewport()
    const saved = readViewport(workflowId)
    viewportRef.current = { workflowId, ready: false, autoFit: !saved, size: { width: 0, height: 0 }, saved, nodes: items }
    initializeViewport()
  })

  // 首次打开时图片可能晚于节点载入；仅未操作且未恢复历史视角时补算真实边界。
  const refitInitialViewport = useStableEvent(() => {
    const view = viewportRef.current
    if (!view.ready || !view.autoFit) return
    const fitted = fitViewportNodes(view.nodes, view.size)
    panRef.current = fitted.pan
    zoomRef.current = fitted.zoom
    applyView()
    setZoomPct(Math.round(fitted.zoom * 100))
  })
  useEffect(() => {
    const frame = requestAnimationFrame(refitInitialViewport)
    return () => cancelAnimationFrame(frame)
  }, [imageSizes, refitInitialViewport])

  const positionNode = useCallback((id: string) => {
    const el = nodeEls.current.get(id)
    const pos = posRef.current.get(id)
    if (el && pos) {
      el.style.transform = `translate(${pos.x}px, ${pos.y}px)`
    }
  }, [])

  // 以画布上 (cx, cy) 为锚点缩放:保持光标(或中心)下的世界坐标不动
  function zoomAt(cx: number, cy: number, z: number) {
    viewportRef.current.autoFit = false
    const next = Math.min(MAX_CANVAS_ZOOM, Math.max(MIN_CANVAS_ZOOM, z))
    const cur = zoomRef.current
    const wx = (cx - panRef.current.x) / cur
    const wy = (cy - panRef.current.y) / cur
    panRef.current = { x: cx - wx * next, y: cy - wy * next }
    zoomRef.current = next
    queueFrame('view', () => { applyView(); setZoomPct(Math.round(zoomRef.current * 100)) })
  }

  function zoomAtCenter(z: number) {
    const wrap = wrapElRef.current
    if (wrap) zoomAt(wrap.clientWidth / 2, wrap.clientHeight / 2, z)
  }

  function zoomIn() {
    zoomAtCenter(zoomRef.current + 0.15)
  }

  function zoomOut() {
    zoomAtCenter(zoomRef.current - 0.15)
  }

  function zoomReset() {
    const wrap = wrapElRef.current
    if (!wrap) return
    viewportRef.current.autoFit = false
    const fitted = fitViewportNodes(graphRef.current.nodes, { width: wrap.clientWidth, height: wrap.clientHeight })
    panRef.current = fitted.pan
    zoomRef.current = fitted.zoom
    applyView()
    setZoomPct(Math.round(fitted.zoom * 100))
  }

  function arrangeNodes() {
    if (!loaded || !graphRef.current.nodes.length) return
    cancelDrag()
    flushFrame()
    clearAlignmentGuides()
    flushEditorDrafts()
    const graph = graphRef.current
    const geometry = graph.nodes.map((node) => ({ id: node.id, ...nodeGeometry(node.id)! }))
    const result = layoutWorkflow(geometry, graph.edges)
    if (result.cycle) { showToast('连线中存在循环，暂无法按层级整理'); return }
    const next = applyNodePositions(graph.nodes, result.positions)
    if (next !== graph.nodes) {
      graphHistory.beginViewEdit(snapshotViewport(panRef.current, zoomRef.current, viewportRef.current.size))
      posRef.current = result.positions
      graphRef.current = { ...graph, nodes: next }
      setNodes(next)
      for (const node of next) { positionNode(node.id); redrawEdgesFor(node.id) }
    }
    const wrap = wrapElRef.current
    if (wrap) {
      viewportRef.current.autoFit = false
      const fitted = fitCanvasViewport(applyNodePositions(geometry, result.positions), { width: wrap.clientWidth, height: wrap.clientHeight })
      panRef.current = fitted.pan
      zoomRef.current = fitted.zoom
      applyView()
      setZoomPct(Math.round(fitted.zoom * 100))
    }
    graphHistory.endViewEdit(snapshotViewport(panRef.current, zoomRef.current, viewportRef.current.size))
    showToast(next === graph.nodes ? '任务块已对齐，已居中显示' : `已整理 ${next.length} 个任务块，Ctrl+Z 可撤销`)
    if (next !== graph.nodes) void doSave(true)
  }

  // 滚轮(或触控板捏合)直接以光标为中心缩放;移动画布用左键拖拽空白处。
  // React 的 onWheel 是被动监听无法 preventDefault,这里挂原生非被动监听。
  const wheelHandlerRef = useRef<(e: WheelEvent) => void>(() => {})
  const wheelListenerRef = useRef((e: WheelEvent) => wheelHandlerRef.current(e))

  useEffect(() => {
    wheelHandlerRef.current = (e: WheelEvent) => {
      // 光标在输入框 / 设置面板等可滚动内容里时不缩放,让内容自行滚动
      const target = e.target as HTMLElement | null
      if (target && target.closest('textarea, input, select, [data-scroll]')) return
      e.preventDefault()
      const wrap = wrapElRef.current
      if (!wrap) return
      const rect = wrap.getBoundingClientRect()
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, zoomRef.current * (e.deltaY < 0 ? 1.12 : 1 / 1.12))
    }
  })

  const setWrapEl = useCallback((el: HTMLDivElement | null) => {
    const prev = wrapElRef.current
    if (prev) prev.removeEventListener('wheel', wheelListenerRef.current)
    if (!el) persistViewport()
    wrapElRef.current = el
    if (el) {
      el.addEventListener('wheel', wheelListenerRef.current, { passive: false })
      const view = viewportRef.current
      if (view.ready && el.clientWidth > 0 && el.clientHeight > 0) {
        const size = { width: el.clientWidth, height: el.clientHeight }
        const center = snapshotViewport(panRef.current, zoomRef.current, view.size)
        panRef.current = restoreViewport(center, size).pan
        view.size = size
      }
      initializeViewport()
      applyView()
    }
  }, [applyView, initializeViewport, persistViewport])

  const setWorldEl = useCallback((el: HTMLDivElement | null) => {
    worldElRef.current = el
    applyView()
  }, [applyView])

  const nodeElRef = useCallback((id: string) => {
    let callback = nodeRefs.current.get(id)
    if (!callback) { callback = (el: HTMLDivElement | null) => {
      if (el) {
        nodeEls.current.set(id, el)
        positionNode(id)
      } else {
        nodeEls.current.delete(id)
      }
    }; nodeRefs.current.set(id, callback) }
    return callback
  }, [positionNode])

  const edgeElRef = useCallback((i: number) => {
    let callback = edgeRefs.current.get(i)
    if (!callback) { callback = (el: SVGGElement | null) => {
      if (el) { edgeEls.current.set(i, el); edgePaths.current.set(i, Array.from(el.querySelectorAll('path'))) }
      else { edgeEls.current.delete(i); edgePaths.current.delete(i) }
    }; edgeRefs.current.set(i, callback) }
    return callback
  }, [])

  function setGhostEl(el: SVGPathElement | null) {
    ghostElRef.current = el
  }

  function setMarqueeEl(el: HTMLDivElement | null) {
    marqueeElRef.current = el
  }

  // 拖拽中重绘与被拖节点相连的连线(直接改 path 的 d 属性)
  function redrawEdgesFor(nodeId: string) {
    for (const i of adjacentEdges.current.get(nodeId) ?? []) {
      const e = edgesRef.current[i]
      const g = edgeEls.current.get(i)
      if (!g) continue
      const d = edgePath(displayedGeometry(e.from), displayedGeometry(e.to), e.fromPort, e.toPort, e.fromSide, e.toSide)
      edgePaths.current.get(i)?.forEach((p) => p.setAttribute('d', d))
    }
  }

  /* ---------- 初始载入与多工作流管理 ---------- */

  // applyDetail 把一份工作流详情装载到画布(初始载入/切换/新建共用)。
  // 上次运行仍是 running(比如运行中刷新了页面)时恢复轮询,进度不丢。
  function applyDetail(detail: ApiWorkflowDetail) {
    cancelDeleteWorkflow()
    runCheckRefreshSequence.current++
    setRunCheck(null)
    setInputSourceView(null)
    setComparisonNodeId('')
    inspectionSequence.current++
    setAiDialog(null)
    setInputNodeId(null)
    setCtxMenu(null)
    setMediaPreviewNodeId(null)
    const wf = detail.workflow
    activateViewport(wf.id, wf.nodes)
    activeRunRef.current = { workflowId: wf.id, runId: detail.lastRun?.id ?? '' }
    openingRef.current++
    setRunId(detail.lastRun?.id ?? '')
    posRef.current = new Map(wf.nodes.map((n) => [n.id, { x: n.x, y: n.y }]))
    setWfId(wf.id)
    setWfName(wf.name)
    graphRef.current = { nodes: wf.nodes, edges: wf.edges }
    graphHistory.resetGraph({ nodes: wf.nodes, edges: wf.edges, groups: wf.groups ?? [] })
    setMemory(detail.memory)
    memoryRequestRef.current++
    memoryPendingRef.current = false
    setMemoryBusy(false)
    cancelMemoryEdit()
    setSelected(null)
    setSelectedEdge(null)
    setSettingsOpen(false)
    setHistory([])
    historyRequestRef.current++
    setHistoryLoading(false)
    setHistoryError('')
    setHistoryOpeningId('')
    if (drawerTab === 'history') void loadRunHistory(wf.id)
    cancelPollRef.current()
    if (detail.lastRun) {
      setRunStates(currentResultStates(detail.workflow.nodes, detail.lastRun.states))
      setLogs(detail.lastRun.logs)
      if (detail.lastRun.status === 'running') {
        setRunId(detail.lastRun.id)
        setRunStatus('running')
        startPolling(wf.id, detail.lastRun.id)
      } else {
        setRunStatus(detail.lastRun.status as RunStatus)
      }
    } else {
      setRunStates(currentResultStates(detail.workflow.nodes, {}))
      setLogs([])
      setRunStatus('idle')
    }
    lastSavedRef.current = { name: wf.name, nodes: wf.nodes, edges: wf.edges, groups: wf.groups ?? graphHistory.readGraph().groups }
    for (const node of wf.nodes) if (node.imageGeneration?.status === 'running') watchGeneratedImage(node.id)
    rememberCanvas(wf.id, userId)
  }

  // 运行启动时后端可能补齐文本任务的自动输出块。只同步图定义，保留
  // 当前运行状态与编辑器上下文，避免用旧的 lastRun 覆盖刚启动的运行。
  function syncWorkflowDefinition(detail: ApiWorkflowDetail) {
    const wf = detail.workflow
    if (wf.id !== activeRunRef.current.workflowId && wf.id !== wfId) return
    const nextNodes = wf.nodes as FlowNode[]
    const nextEdges = wf.edges as FlowEdge[]
    graphRef.current = { nodes: nextNodes, edges: nextEdges }
    posRef.current = new Map(nextNodes.map((node) => [node.id, { x: node.x, y: node.y }]))
    setNodes(nextNodes)
    setEdges(nextEdges)
    lastSavedRef.current = { name: wf.name, nodes: nextNodes, edges: nextEdges, groups: wf.groups ?? graphHistory.readGraph().groups }
    for (const node of nextNodes) if (node.imageGeneration?.status === 'running') watchGeneratedImage(node.id)
  }

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [list, modelList, videoModelResp, tplList] = await Promise.all([
          listWorkflows(),
          listModels(),
          listVideoModels(),
          listTemplates(),
        ])
        const pick = lastCanvas(list, userId).id
        const chosen = list.find((w) => w.id === initialWorkflowId) ?? list.find((w) => w.id === pick) ?? list[0]
		const detail = chosen
		  ? await getWorkflow(chosen.id)
		  : isAdminView()
		    ? { workflow: { id: `inspect_${Date.now()}`, name: '空画布', nodes: [], edges: [], groups: [], updatedAt: '' }, memory: [] }
		    : await createWorkflow(DEFAULT_WORKFLOW_NAME)
        if (cancelled) return
        setModels(modelList)
        setVideoModels(selectableVideoModels(videoModelResp.list))
        setVideoProtocols(selectableVideoProtocols(videoModelResp.protocols))
        setTemplates(tplList)
        setWfList(
          list.length
            ? list
            : [{ id: detail.workflow.id, name: detail.workflow.name, nodeCount: 0, updatedAt: detail.workflow.updatedAt }],
        )
        applyDetail(detail)
        setLoaded(true)
      } catch (err) {
        if (!cancelled) {
          setLoaded(true)
          showToast(errMsg(err, '加载工作流失败,请确认后端已启动'))
        }
      }
    })()
    return () => {
      cancelled = true
      memoryRequestRef.current = -1
      memoryPendingRef.current = false
      cancelPollRef.current()
      window.clearTimeout(toastTimerRef.current)
    }
    // applyDetail 每次渲染都会重建,不能进依赖(会导致初始化循环);它只在挂载时被调用一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showToast])

  /* ---------- 多工作流:切换 / 新建 / 删除 ---------- */

  async function switchWorkflow(id: string) {
    if (!id || id === wfId) return
    if (runStatus === 'running') {
      showToast('运行中不能切换工作流,可先停止')
      return
    }
    await doSave(true) // 切走前静默保存当前改动
    try {
      applyDetail(await getWorkflow(id))
    } catch (err) {
      showToast(errMsg(err, '切换工作流失败'))
    }
  }

  async function createNewWorkflow() {
    if (runStatus === 'running') {
      showToast('运行中不能新建工作流,可先停止')
      return
    }
    await doSave(true)
    try {
      const detail = await createWorkflow(DEFAULT_WORKFLOW_NAME)
      setWfList((prev) => [
        { id: detail.workflow.id, name: detail.workflow.name, nodeCount: 0, updatedAt: detail.workflow.updatedAt },
        ...prev,
      ])
      applyDetail(detail)
      showToast('已新建工作流,可在顶栏直接改名')
    } catch (err) {
      showToast(errMsg(err, '新建工作流失败'))
    }
  }

  function onWfSelect(id: string) {
    cancelDeleteWorkflow()
    if (id === '__new__') void createNewWorkflow()
    else void switchWorkflow(id)
  }

  function onCancelDeleteWorkflow(e: ReactMouseEvent<HTMLButtonElement>) {
    cancelDeleteWorkflow()
    e.currentTarget.parentElement?.querySelector('button')?.focus()
  }

  function onDeleteActionsKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Escape' || !delArmed) return
    e.preventDefault()
    e.stopPropagation()
    cancelDeleteWorkflow()
    e.currentTarget.querySelector('button')?.focus()
  }

  // 删除当前工作流:第一次点击进入确认态,3 秒内再点一次才真正删除
  function deleteWorkflowClick() {
    if (runStatus === 'running') {
      showToast('运行中不能删除工作流,可先停止')
      return
    }
    if (!delArmed) {
      setDelArmed(true)
      window.clearTimeout(delArmTimerRef.current)
      delArmTimerRef.current = window.setTimeout(cancelDeleteWorkflow, 3000)
      return
    }
    cancelDeleteWorkflow()
    void (async () => {
      try {
        await apiDeleteWorkflow(wfId)
        const rest = wfList.filter((w) => w.id !== wfId)
        const detail = rest.length ? await getWorkflow(rest[0].id) : await createWorkflow(DEFAULT_WORKFLOW_NAME)
        setWfList(
          rest.length
            ? rest
            : [{ id: detail.workflow.id, name: detail.workflow.name, nodeCount: 0, updatedAt: detail.workflow.updatedAt }],
        )
        applyDetail(detail)
        showToast('工作流已删除')
      } catch (err) {
        showToast(errMsg(err, '删除工作流失败'))
      }
    })()
  }

  /* ---------- 画布交互 ---------- */

  function onCanvasMouseDown(e: ReactMouseEvent) {
    if (e.button !== 0) return // 只响应左键:右键留给菜单,不拖画布不清选中
    e.preventDefault() // 平移画布时不启动浏览器原生文字选择
    viewportRef.current.autoFit = false
    if (e.ctrlKey || e.metaKey) {
      // 框选是画布手势，阻止浏览器把 Ctrl/⌘ 拖动解释为文本/原生对象选择。
      e.preventDefault()
      startMarqueeSelect(e)
      return
    }
    const sx = e.clientX
    const sy = e.clientY
    const ox = panRef.current.x
    const oy = panRef.current.y
    let moved = false
    function mv(ev: MouseEvent) {
      if (Math.abs(ev.clientX - sx) > 3 || Math.abs(ev.clientY - sy) > 3) moved = true
      panRef.current = { x: ox + (ev.clientX - sx), y: oy + (ev.clientY - sy) }
      queueFrame('view', applyView)
    }
    function up() {
      flushFrame()
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (!moved) {
        flushEditorDrafts()
        openingRef.current++
        setInstrNodeId(null)
        setInputNodeId(null)
        setSelected(null)
        setSelectedEdge(null)
        setSettingsOpen(false)
        setMultiSelected(new Set())
      }
    }
    trackDrag(mv, up)
  }

  // Ctrl/Cmd + 左键拖出选框:世界坐标下绘制虚线框(直接改 DOM,不经渲染),
  // 松开时把与选框相交的任务块加入多选,可用 Delete 批量删除
  function startMarqueeSelect(e: ReactMouseEvent) {
    const wrap = wrapElRef.current
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    const toWorld = (cx: number, cy: number) => ({
      x: (cx - rect.left - panRef.current.x) / zoomRef.current,
      y: (cy - rect.top - panRef.current.y) / zoomRef.current,
    })
    const start = toWorld(e.clientX, e.clientY)
    let cur = start
    let active = true
    const box = marqueeElRef.current
    function draw() {
      if (!active || !box) return
      box.style.display = 'block'
      box.style.left = `${Math.min(start.x, cur.x)}px`
      box.style.top = `${Math.min(start.y, cur.y)}px`
      box.style.width = `${Math.abs(start.x - cur.x)}px`
      box.style.height = `${Math.abs(start.y - cur.y)}px`
    }
    function mv(ev: MouseEvent) {
      if (!active) return
      cur = toWorld(ev.clientX, ev.clientY)
      queueFrame('marquee', draw)
    }
    function up(ev: MouseEvent) {
      // 先停用待执行的绘制帧，避免松手后 RAF 又把已隐藏的选框画回来。
      active = false
      flushFrame()
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (box) box.style.display = 'none'
      cur = toWorld(ev.clientX, ev.clientY)
      const x1 = Math.min(start.x, cur.x)
      const y1 = Math.min(start.y, cur.y)
      const x2 = Math.max(start.x, cur.x)
      const y2 = Math.max(start.y, cur.y)
      const hit = selectNodesInRect(posRef.current.keys(), nodeGeometry, { left: x1, right: x2, top: y1, bottom: y2 })
      setMultiSelected(hit)
      setSelected(null)
      setSelectedEdge(null)
      setSettingsOpen(false)
      if (hit.size > 0) showToast(`已框选 ${hit.size} 个任务块,按 Delete 可批量删除`)
    }
    // Escape、窗口失焦或被另一种画布拖拽打断时只清理选框，不改变已有选择。
    function cancel() {
      active = false
      cur = start
      if (box) {
        box.style.display = 'none'
        box.style.width = '0px'
        box.style.height = '0px'
      }
    }
    trackDrag(mv, up, cancel)
  }

  function onNodeMouseDown(e: ReactMouseEvent, id: string) {
    viewportRef.current.autoFit = false
    e.stopPropagation()
    if (e.button !== 0) return // 只响应左键:右键只弹菜单,不选中也不弹输入窗
    if (e.ctrlKey || e.metaKey) {
      // Ctrl/⌘ 点击是选择手势，不应触发图片原生拖拽或浏览器文本选择。
      e.preventDefault()
      setMultiSelected(previous => toggleCtrlSelection(previous, id, selected))
      setSelected(null)
      setSelectedEdge(null)
      return
    }
    cancelDrag()
    e.preventDefault()
    // 点在标题上只选中不弹窗:标题区域的双击留给重命名,避免第一击就弹出内容弹窗
    const fromTitle = !!(e.target as HTMLElement).closest('[data-node-title]')
    const start = posRef.current.get(id)
    if (!start) return
    // 点击当前多选中的任一节点时，整组选中节点作为一个拖动单元；
    // 点击未选节点则按单节点拖动，并在松手时切换为单选。
    const selectedIds = multiSelected.has(id) ? new Set(multiSelected) : new Set([id])
    selectedIds.add(id)
    const starts = new Map<string, { x: number; y: number }>()
    const geometries = new Map<string, NonNullable<ReturnType<typeof nodeGeometry>>>()
    for (const nodeId of selectedIds) {
      const position = posRef.current.get(nodeId)
      const geometry = nodeGeometry(nodeId)
      if (!position || !geometry) continue
      starts.set(nodeId, { ...position })
      geometries.set(nodeId, { ...geometry, x: position.x, y: position.y })
    }
    const primary = geometries.get(id)
    if (!primary) return
    const sx = e.clientX
    const sy = e.clientY
    const selectedGeometry = [...geometries.values()]
    const left = Math.min(...selectedGeometry.map((geometry) => geometry.x))
    const top = Math.min(...selectedGeometry.map((geometry) => geometry.y))
    const right = Math.max(...selectedGeometry.map((geometry) => geometry.x + geometry.width))
    const bottom = Math.max(...selectedGeometry.map((geometry) => geometry.y + geometry.height))
    const dragGeometry = selectedGeometry.length === 1
      ? primary
      : { x: left, y: top, width: right - left, height: bottom - top }
    const targets = graphRef.current.nodes.filter((node) => !selectedIds.has(node.id)).flatMap((node) => {
      const geometry = nodeGeometry(node.id)
      return geometry ? [geometry] : []
    })
    let active = true
    let moved = false
    let appliedDx = 0
    let appliedDy = 0
    function mv(ev: MouseEvent) {
      if (!active) return
      const dx = (ev.clientX - sx) / zoomRef.current
      const dy = (ev.clientY - sy) / zoomRef.current
      if (Math.abs(ev.clientX - sx) > 3 || Math.abs(ev.clientY - sy) > 3) moved = true
      if (moved) {
        queueFrame('drag', () => {
          if (!active) return
          const aligned = alignNode({ ...dragGeometry, x: Math.round(dragGeometry.x + dx), y: Math.round(dragGeometry.y + dy) }, targets, zoomRef.current)
          appliedDx = aligned.position.x - dragGeometry.x
          appliedDy = aligned.position.y - dragGeometry.y
          for (const [nodeId, position] of starts) {
            posRef.current.set(nodeId, { x: position.x + appliedDx, y: position.y + appliedDy })
            positionNode(nodeId)
            redrawEdgesFor(nodeId)
          }
          drawAlignmentGuides(aligned.guides)
        })
      }
    }
    function up(ev: MouseEvent) {
      mv(ev)
      flushFrame()
      active = false
      clearAlignmentGuides()
      if (moved) {
        // 拖拽结束才把坐标写回 state(触发一次渲染,连线随之重算)
        setNodes((prev) => translateSelectedNodes(prev, selectedIds, appliedDx, appliedDy))
        // 从多选之外拖动一个节点时，它应成为新的单选目标；否则旧的多选
        // 会继续高亮并让后续 Delete/分组操作作用到错误的节点集合。
        if (!multiSelected.has(id)) {
          setSelected(id)
          setSelectedEdge(null)
          setMultiSelected(new Set())
        }
      } else {
        if (selected !== id) {
          setSettingsOpen(false)
          setOutputExpanded(false)
        }
        setSelected(id)
        setSelectedEdge(null)
        setMultiSelected(new Set())
        // A body click centers the viewport; node world coordinates and zoom stay unchanged.
        // Title gestures keep their position so the second click can still rename the title.
        const geometry = !fromTitle ? nodeGeometry(id) : null
        if (geometry) {
          const center = nodeCenter(geometry)
          navigateCanvas(center.x, center.y)
        }
        // 视频左键打开统一输入，参数走右键入口；图片管理与普通任务输入保持原有行为。
        const target = nodeClickTarget(graphRef.current.nodes.find((node) => node.id === id)?.role, fromTitle)
        if (target && !graphRef.current.nodes.some(node => node.id === id && (node.imageDisplayOnly || node.mediaDisplayOnly))) void openNodeDetails(id)
      }
    }
    function cancel() {
      active = false
      for (const [nodeId, position] of starts) {
        posRef.current.set(nodeId, { ...position })
        positionNode(nodeId)
        redrawEdgesFor(nodeId)
      }
      clearAlignmentGuides()
    }
    trackDrag(mv, up, cancel)
  }

  // 两侧连接点均可拖出或接入；起点为上游，终点为下游。
  function onPortMouseDown(e: ReactMouseEvent, id: string, portId: string) {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    flushEditorDrafts()
    const from = posRef.current.get(id)
    const sourceNode = graphRef.current.nodes.find((node) => node.id === id)
    const fromSide = canvasSide(portId)
    if (!from || !sourceNode || !fromSide) return
    connectDragRef.current = { from: id, fromPort: portId }
    setConnecting(true)
    const sourcePortEl = (e.target as HTMLElement).closest<HTMLElement>('[data-canvas-port]')
    const sourceOffset = { x: (fromSide === 'left' ? -22 : 22) / zoomRef.current + parseFloat(sourcePortEl?.style.getPropertyValue('--follow-x') || '0'), y: parseFloat(sourcePortEl?.style.getPropertyValue('--follow-y') || '0') }

    const clearGhost = () => {
      const g = ghostElRef.current
      if (g) g.setAttribute('d', '')
    }
    const mv = (ev: MouseEvent) => {
      if (!connectDragRef.current) return
      const p = worldPointOf(ev.clientX, ev.clientY)
      queueFrame('ghost', () => {
        const source = nodeGeometry(id)
        if (!connectDragRef.current || !source) return
        const drop = canvasDropTarget(document.elementFromPoint(ev.clientX, ev.clientY), ev.clientX)
        const input = drop?.port
        const target = drop && drop.id !== id ? nodeGeometry(drop.id) : undefined
        const movingSource = { ...source, x: source.x + sourceOffset.x, y: source.y + sourceOffset.y }
        const movingTarget = target && drop ? { ...target, x: target.x + (drop.side === 'left' ? -22 : 22) / zoomRef.current + parseFloat(input?.style.getPropertyValue('--follow-x') || '0'), y: target.y + parseFloat(input?.style.getPropertyValue('--follow-y') || '0') } : target
        const path = movingTarget ? edgePath(movingSource, movingTarget, undefined, undefined, fromSide, drop?.side) : edgePathTo(movingSource, p.x, p.y, undefined, fromSide)
        ghostElRef.current?.setAttribute('d', path)
      })
    }
    const up = (ev: MouseEvent) => {
      flushFrame()
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      setConnecting(false)
      clearGhost()
      const drag = connectDragRef.current
      connectDragRef.current = null
      if (!drag) return
      const drop = canvasDropTarget(document.elementFromPoint(ev.clientX, ev.clientY), ev.clientX)
      if (!drop) { showToast('请拖到目标任务块或连接点后松开'); return }
      const result = connectCanvasNodes(graphRef.current.nodes, graphRef.current.edges, drag.from, drop.id, fromSide, drop.side)
      if (result.error || !result.nodes || !result.edges) { showToast(result.error || '连接失败'); return }
      setNodes(result.nodes)
      setEdges(result.edges)
    }
    trackDrag(mv, up, () => {
      flushFrame()
      setConnecting(false)
      connectDragRef.current = null
      clearGhost()
    })
  }

  function openEdgeAction(event: EdgeActionEvent, index: number, action: 'cut' | 'menu') {
    stopContextMenu(event)
    const edge = graphHistory.readGraph().edges[index]
    if (!edge) return
    openingRef.current++
    flushEditorDrafts()
    event.currentTarget.focus({ preventScroll: true })
    setSelectedEdge(edge)
    setSelected(null)
    setMultiSelected(new Set())
    setInstrNodeId(null)
    setInputNodeId(null)
    setSettingsOpen(false)
    const anchor = contextMenuAnchor(event)
    const point = worldPointOf(anchor.x, anchor.y)
    setCtxMenu({ ...anchor, kind: 'edge', title: '连线操作', edge, edgeAction: action, worldX: point.x, worldY: point.y })
  }

  function onEdgeClick(event: EdgeActionEvent, index: number) {
    openEdgeAction(event, index, 'cut')
  }

  function onEdgeContextMenu(event: EdgeActionEvent, index: number) {
    openEdgeAction(event, index, 'menu')
  }

  const removeEdge = useStableEvent((edge: FlowEdge) => {
    // 固定打开操作时的连线对象，其他编辑改变数组顺序后也不能误删邻线。
    const exists = graphHistory.readGraph().edges.includes(edge)
    if (exists) {
      flushEditorDrafts()
      setEdges(previous => previous.filter(item => item !== edge))
      showToast('已删除连线，Ctrl+Z 可撤销')
    }
    setSelectedEdge(null)
    setCtxMenu(null)
  })

  // Delete 删除选中连线/节点;Ctrl+S 保存;Ctrl+Z 撤销最近一次删除或整理;
  // Escape 取消拖拽连线 / 关闭右键菜单与弹窗
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        openingRef.current++
        if (delArmTimerRef.current) {
          e.preventDefault()
          cancelDeleteWorkflow()
          return
        }
        flushEditorDrafts()
        connectDragRef.current = null
        ghostElRef.current?.setAttribute('d', '')
        setConnecting(false)
        setCtxMenu(null)
        setMediaPreviewNodeId(null)
        setAiDialog(null)
        setSettingsOpen(false)
        setInstrNodeId(null)
        setInputNodeId(null)
        setModelDlgOpen(false)
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        autosaveRef.current.save(false)
        return
      }
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, select, [contenteditable], [role="combobox"], [role="listbox"]')) return
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
        e.preventDefault()
        travelGraph(e.shiftKey || e.key.toLowerCase() === 'y')
        return
      }
      if (e.key === 'Delete') {
        if (multiSelected.size > 0) {
          removeMultiSelectedNodes()
        } else if (selectedEdge !== null) {
          removeEdge(selectedEdge)
        } else if (selected) {
          removeNode(selected)
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
    // removeNode 每次渲染重建(内部经 graphRef/函数式 setState 取最新数据),不进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEdge, selected, multiSelected, showToast, removeEdge])

  /* ---------- 右键菜单 ---------- */

  // 屏幕坐标 → 画布世界坐标
  function worldPointOf(clientX: number, clientY: number) {
    const wrap = wrapElRef.current
    if (!wrap) return { x: 300, y: 300 }
    const rect = wrap.getBoundingClientRect()
    return {
      x: Math.round((clientX - rect.left - panRef.current.x) / zoomRef.current),
      y: Math.round((clientY - rect.top - panRef.current.y) / zoomRef.current),
    }
  }

  function onCanvasContextMenu(e: ReactMouseEvent) {
    if (keepTextContextMenu(e)) return
    stopContextMenu(e)
    flushEditorDrafts()
    setSelected(null)
    setSelectedEdge(null)
    setMultiSelected(new Set())
    setSettingsOpen(false)
    const anchor = contextMenuAnchor(e)
    const p = worldPointOf(anchor.x, anchor.y)
    // 新节点以点击处为中心
    setCtxMenu({ ...anchor, kind: 'canvas', title: '画布操作', worldX: p.x - NODE_W / 2, worldY: p.y - NODE_H / 2 })
  }

  function onNodeContextMenu(e: ReactMouseEvent, id: string) {
    if (keepTextContextMenu(e)) return
    stopContextMenu(e)
    const node = graphRef.current.nodes.find((n) => n.id === id)
    if (!node) { setCtxMenu(null); return }
    flushEditorDrafts()
    if (selected !== id) { setSettingsOpen(false); setOutputExpanded(false) }
    setSelected(id)
    setSelectedEdge(null)
    setMultiSelected(new Set())
    setCtxMenu({ ...contextMenuAnchor(e), kind: 'node', title: node.title, nodeId: id, nodeRole: node.role, imageDisplayOnly: node.imageDisplayOnly, mediaDisplayOnly: node.mediaDisplayOnly, worldX: node.x, worldY: node.y })
  }

  function onLibraryNodeContextMenu(e: ReactMouseEvent, id: string) {
    onNodeContextMenu(e, id)
    focusTask(id)
  }

  function onPortContextMenu(e: ReactMouseEvent | ReactKeyboardEvent, id: string, direction: PortDirection, portId: string) {
    stopContextMenu(e)
    flushEditorDrafts()
    const graph = graphRef.current
    const node = graph.nodes.find((item) => item.id === id)
    const side = canvasSide(portId)
    if (!node || !side) { setCtxMenu(null); return }
    setSettingsOpen(false)
    setOutputExpanded(false)
    setSelected(id)
    setSelectedEdge(null)
    setMultiSelected(new Set())
    setCtxMenu({
      ...contextMenuAnchor(e), kind: 'port', title: `${side === 'left' ? '左侧' : '右侧'}连接点`,
      nodeId: id, nodeRole: node.role, imageDisplayOnly: node.imageDisplayOnly, mediaDisplayOnly: node.mediaDisplayOnly, worldX: node.x, worldY: node.y,
      port: { id: portId, direction, connectionCount: graph.edges.filter(edge => edgeTouchesSide(edge, node, side)).length },
    })
  }

  function canvasCenterPosition() {
    const wrap = wrapElRef.current
    if (!wrap) return { worldX: 300, worldY: 300 }
    const rect = wrap.getBoundingClientRect()
    const p = worldPointOf(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return { worldX: p.x - NODE_W / 2, worldY: p.y - NODE_H / 2 }
  }

  function onLibraryContextMenu(e: ReactMouseEvent) {
    if (keepTextContextMenu(e)) return
    stopContextMenu(e)
    setCtxMenu({ ...contextMenuAnchor(e), ...canvasCenterPosition(), kind: 'canvas', title: '节点库 · 新建任务' })
  }

  function onTemplateContextMenu(e: ReactMouseEvent, id: string) {
    stopContextMenu(e)
    const template = templates.find((item) => item.id === id)
    if (!template) { setCtxMenu(null); return }
    setCtxMenu({ ...contextMenuAnchor(e), ...canvasCenterPosition(), kind: 'template', title: template.title, templateId: id })
  }

  function ctxUseTemplate() {
    const template = templates.find((item) => item.id === ctxMenu?.templateId)
    if (template) ctxAddTemplate(template)
    else setCtxMenu(null)
  }

  function ctxDeleteTemplate() {
    const id = ctxMenu?.templateId
    setCtxMenu(null)
    if (id) void deleteTemplateById(id)
  }

  function ctxAddTemplate(tpl: NodeSeed) {
    if (ctxMenu) addNodeAt(tpl, ctxMenu.worldX, ctxMenu.worldY)
    setCtxMenu(null)
  }

  // 右键按块类型创建:输入/输出直通块、工作块(AI)、万能块(输入 + AI + 输出全能力)
  function ctxAddBlank(kind: NodeRole) {
    if (ctxMenu) addNodeAt(ROLE_SEEDS[kind], ctxMenu.worldX, ctxMenu.worldY)
    setCtxMenu(null)
  }

  // 模板沿用旧传输字段，正文与隐藏任务指令分别保存，创建节点时再按字段恢复。
  async function saveNodeAsTemplate(id: string) {
    const node = flushEditorDrafts().find((n) => n.id === id)
    if (!node) return
    try {
      const loaded = await ensureNodeOutputs(hasVideoInputOverride(node) ? [] : upstreamIdsByNode.get(id) ?? [])
      const input = assembleEffectiveInput(node, nodeById, upstreamIdsByNode, { ...runStates, ...loaded })
      await createTemplate({
        title: node.title,
        icon: node.icon,
        model: node.model,
        instructions: node.instructions,
        instr: input,
      })
      setTemplates(await listTemplates())
      showToast(`已把「${node.title}」存为模板,可在左侧节点库使用`)
    } catch (err) {
      showToast(errMsg(err, '保存模板失败'))
    }
  }

  async function ctxSaveTemplate() {
    const id = ctxMenu?.nodeId
    setCtxMenu(null)
    if (id) await saveNodeAsTemplate(id)
  }

  // 侧边栏「画布任务」点击:定位到画布中已存在的该任务(平移视图使其居中并选中)
  function focusTask(id: string) {
    setGroups(previous => previous.some(group => group.collapsed && group.nodeIds.includes(id)) ? previous.map(group => group.nodeIds.includes(id) ? { ...group, collapsed: false } : group) : previous)
    const pos = nodeGeometry(id)
    const wrap = wrapElRef.current
    if (!pos || !wrap) return
    viewportRef.current.autoFit = false
    const z = zoomRef.current
    const center = nodeCenter(pos)
    panRef.current = {
      x: Math.round(wrap.clientWidth / 2 - center.x * z),
      y: Math.round(wrap.clientHeight / 2 - center.y * z),
    }
    applyView()
    setSelected(id)
    setSelectedEdge(null)
    setSettingsOpen(false)
  }

  async function deleteTemplateById(id: string) {
    try {
      await deleteTemplate(id)
      setTemplates(await listTemplates())
      showToast('已删除模板')
    } catch (err) {
      showToast(errMsg(err, '删除模板失败'))
    }
  }

  function ctxDownloadImage() {
    const node = graphRef.current.nodes.find(item => item.id === ctxMenu?.nodeId)
    setCtxMenu(null)
    const attachment = node?.mediaDisplayOnly ? node.attachments?.[0] : node && currentImage(node)?.attachment
    if (!attachment) return
    const link = document.createElement('a')
    link.href = assetRawUrl(attachment.assetId)
    link.download = attachment.name
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  function ctxOpenAiPolish() {
    if (ctxMenu?.nodeId) openAiPolishFor(ctxMenu.nodeId)
    setCtxMenu(null)
  }

  function ctxOpenAiCreateNodes() {
    if (ctxMenu?.nodeId) openAiCreateNodesFor(ctxMenu.nodeId)
    setCtxMenu(null)
  }

  function ctxEditNode() {
    if (ctxMenu?.nodeId) {
      void openNodeDetails(ctxMenu.nodeId)
    }
    setCtxMenu(null)
  }

  async function confirmVideoEditor() {
    const workflowId = wfId
    const sequence = openingRef.current
    if (await doSave(true)) {
      if (activeRunRef.current.workflowId !== workflowId || openingRef.current !== sequence) return
      closeInstrDialog()
      showToast('视频任务已保存，未发起生成')
    } else showToast('视频任务保存失败，请重试')
  }

  function ctxViewMedia() {
    const id = ctxMenu?.nodeId
    setCtxMenu(null)
    if (!id) return
    openingRef.current++ // 查看媒体后，之前尚未完成的编辑加载不能再弹出编辑器。
    flushEditorDrafts()
    setSettingsOpen(false)
    setMediaPreviewNodeId(id)
  }

  function closeMediaPreview() { setMediaPreviewNodeId(null) }

  function editPreviewedMedia() {
    const id = mediaPreviewNodeId
    setMediaPreviewNodeId(null)
    if (id) void openNodeDetails(id)
  }

  function ctxRunNode() {
    const id = ctxMenu?.nodeId
    setCtxMenu(null)
    if (id) rerunOnlyNode(id)
  }

  function ctxRename() {
    if (ctxMenu?.nodeId) { focusTask(ctxMenu.nodeId); startRenameNode(ctxMenu.nodeId) }
    setCtxMenu(null)
  }

  function ctxDuplicate() {
    const src = ctxMenu?.nodeId ? nodes.find((n) => n.id === ctxMenu.nodeId) : undefined
    if (src) {
      const copy: FlowNode = {
        ...src,
        id: newNodeId(),
        title: `${src.title} 副本`,
        x: src.x + 26,
        y: src.y + 26,
        videoPreferred: false,
        // A copied image keeps its existing assets/history, but starts a new
        // generation lifecycle. Never carry the source block's running job.
        imageGeneration: undefined,
        image: src.image ? { ...src.image, references: src.image.references?.map((item) => ({ ...item })) } : undefined,
        imageHistory: src.imageHistory?.map((version) => ({
          ...version,
          attachment: { ...version.attachment },
          params: version.params ? { ...version.params } : undefined,
          references: version.references?.map((item) => ({ ...item })),
        })),
        attachments: src.attachments?.map((item) => ({ ...item })),
      }
      posRef.current.set(copy.id, { x: copy.x, y: copy.y })
      setNodes((prev) => [...prev, copy])
      setSelected(copy.id)
    }
    setCtxMenu(null)
  }

  function ctxDelete() {
    if (ctxMenu?.kind === 'node' && ctxMenu.nodeId) removeNode(ctxMenu.nodeId)
    setCtxMenu(null)
  }

  function ctxDeletePort() {
    if (ctxMenu?.kind === 'port' && ctxMenu.nodeId && ctxMenu.port) {
      const node = graphRef.current.nodes.find(n => n.id === ctxMenu.nodeId)
      const side = canvasSide(ctxMenu.port.id)
      if (node && side) setEdges(previous => previous.filter(edge => !edgeTouchesSide(edge, node, side)))
      nodeEls.current.get(ctxMenu.nodeId)?.focus({ preventScroll: true })
    }
    setCtxMenu(null)
  }

  function ctxDeleteEdge() {
    if (ctxMenu?.kind === 'edge' && ctxMenu.edge) removeEdge(ctxMenu.edge)
  }

  /* ---------- 节点内联输入条与设置面板 ---------- */

  // 选中节点即显示下方输入条;设置面板(提示词/模型/指令)由节点 ⚙ 按钮或双击展开
  function toggleNodeSettings(id: string) {
    if (selected !== id || !settingsOpen) { void openNodeDetails(id); return }
    if (selected !== id) {
      setSelected(id)
      setSelectedEdge(null)
      setSettingsOpen(true)
      setOutputExpanded(false) // 切换节点时输出区回到收起状态
    } else {
      setSettingsOpen((v) => !v)
    }
  }

  function closeNodeSettings() {
    openingRef.current++
    flushEditorDrafts()
    setInputNodeId(null)
    setMention(null)
    setSettingsOpen(false)
    setOutputExpanded(false)
  }

  function toggleOutputExpanded() {
    setOutputExpanded((v) => !v)
  }

  async function copyNodeOutput(id: string) {
    const text = await loadNodeOutput(id)
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      showToast('输出内容已复制到剪贴板')
    } catch {
      showToast('复制失败,请手动选中文本复制')
    }
  }

  // 弹窗遮罩:只有「左键按下」和「松开」都落在遮罩上才算点击外部。
  // 否则在输入框里拖选文本、鼠标滑出弹窗后松开,会被浏览器判成点击遮罩而误关弹窗。
  function onOverlayMouseDown(e: ReactMouseEvent) {
    overlayDownRef.current = e.button === 0 && e.target === e.currentTarget
  }

  function overlayClickedOutside(e: ReactMouseEvent): boolean {
    const outside = overlayDownRef.current && e.target === e.currentTarget
    overlayDownRef.current = false
    return outside
  }

  // 任务编辑器弹窗的遮罩点击:点在遮罩(而非面板)上时关闭
  function onSettingsOverlayClick(e: ReactMouseEvent) {
    if (overlayClickedOutside(e)) closeNodeSettings()
  }

  // 节点卡片右下角按钮(需要拦截事件,避免触发节点拖拽/选中)
  function onNodeImageHistory(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    flushEditorDrafts()
    closeNodeSettings()
    resultHistory.open(e, id)
  }
  function toggleImageHistory() { setImageHistoryOpen(value => !value) }
  function closeImageHistory() { setImageHistoryOpen(false) }

  function onNodeSettingsClick(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    toggleNodeSettings(id)
  }

  function onNodeDeleteClick(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    removeNode(id)
  }

  function onNodeImageAction(id: string, action: string) {
    if (action === 'preview') { previewImage(id); return }
    const source = graphRef.current.nodes.find(n => n.id === id)
    if (!source || !(action in IMAGE_ACTION_PROMPTS)) return
    if (runStatus === 'running') { showToast('请等待当前任务完成'); return }
    const attachment = currentImage(source)?.attachment
    if (!attachment) { if (action === 'edit') void openNodeDetails(id); return }
    flushEditorDrafts()
    const title = [...IMAGE_ACTIONS,...IMAGE_PRESETS].find(item => item.id === action)?.label ?? '图片编辑'
    let y = source.y
    const x = source.x + 360
    while (graphRef.current.nodes.some(n => Math.abs(n.x-x)<300 && Math.abs(n.y-y)<220)) y+=260
    const node: FlowNode = { id:newNodeId(),title,role:'image',icon:'image',io:false,x,y,model:source.model,instructions:'',instr:'',input:'',reads:[],writes:[],image:{prompt:IMAGE_ACTION_PROMPTS[action],references:[{...attachment}],resolution:action==='enhance'?'2K':source.image?.resolution,aspectRatio:action==='expand'?'16:9':source.image?.aspectRatio,quality:source.image?.quality} }
    posRef.current.set(node.id,{x,y})
    setNodes(previous=>[...previous,node])
    setSelected(node.id);setSelectedEdge(null);setSettingsOpen(true);setInputNodeId(node.id);setInstrNodeId(null)
    showToast(`已准备${title}任务，请确认提示词和参数后生成`)
  }
  function previewImage(id: string) {
    openingRef.current++
    setMediaPreviewNodeId(id)
  }

  function onNodeDoubleClick(id: string) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (node?.role === 'image') {
      void openNodeDetails(id)
      return
    }
    if (graphRef.current.nodes.some(node => node.id === id && (node.role === 'image' || node.mediaDisplayOnly))) {
      openingRef.current++
      setMediaPreviewNodeId(id)
      return
    }
    if (isMediaRole(graphRef.current.nodes.find((node) => node.id === id)?.role)) {
      void openNodeDetails(id)
      return
    }
    toggleNodeSettings(id)
  }

  // 批量删除 Ctrl+框选的任务块(整体一次快照,Ctrl+Z 一次全部撤销)
  function removeMultiSelectedNodes() {
    const ids = multiSelected
    if (ids.size === 0) return
    setNodes((prev) => prev.filter((n) => !ids.has(n.id)))
    setEdges((prev) => prev.filter((e) => !ids.has(e.from) && !ids.has(e.to)))
    ids.forEach((id) => posRef.current.delete(id))
    setMultiSelected(new Set())
    setSelected(null)
    setSettingsOpen(false)
    showToast(`已删除 ${ids.size} 个任务块,Ctrl+Z 可撤销`)
  }

  function removeNode(id: string) {
    // 快照取自 graphRef(每次渲染同步),避免键盘监听闭包里的旧数据
    const g = graphRef.current
    const node = g.nodes.find((n) => n.id === id)
    deleteNode(id)
    setSettingsOpen(false)
    if (node) showToast(`已删除节点「${node.title}」,Ctrl+Z 可撤销`)
  }

  // 视频的连线输入独立保存在当前节点；不写回上游或其他分支。
  function updateInput(id: string, input: string) {
    const graph = graphRef.current
    const node = graph.nodes.find((item) => item.id === id)
    if (!node) return
    const patch = editableInputPatch(node, hasTextUpstream(id, graph.nodes, graph.edges), input)
    if (patch) commitNodeFields(id, patch)
  }

  function commitNodeFields(id: string, patch: Partial<FlowNode>) {
    const next = graphRef.current.nodes.map((n) => n.id === id ? { ...n, ...patch } : n)
    graphRef.current = { ...graphRef.current, nodes: next }
    setNodes(next)
  }

  function resetNodeInput(id: string) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (hasTextUpstream(id, graphRef.current.nodes, graphRef.current.edges) && (!node || !canEditConnectedText(node))) return
    updateInput(id, '')
    showToast('已清空输入')
  }

  // 解析逗号分隔的记忆池键列表
  function parseKeys(text: string): string[] {
    return text
      .split(/[,,、]/)
      .map((s) => s.trim())
      .filter(Boolean)
  }

  function updateWrites(id: string, text: string) {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, writes: parseKeys(text) } : n)))
  }

  function updateReads(id: string, text: string) {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, reads: parseKeys(text) } : n)))
  }

  function renameNodePort(id: string, direction: PortDirection, portId: string, name: string) {
    const node = graphRef.current.nodes.find((item) => item.id === id)
    const value = name.trim()
    if (!node || !value || [...value].length > 40) return
    commitNodeFields(id, { [direction === 'input' ? 'inputs' : 'outputs']: nodePorts(node, direction).map((port) => port.id === portId ? { ...port, name: value } : port) })
  }

  function setNodePortSide(id: string, direction: PortDirection, portId: string, side: PortSide) {
    const node = graphRef.current.nodes.find((item) => item.id === id)
    if (!node || !PORT_SIDES.some((item) => item.value === side)) return
    // 只改变布局；接口 ID 和连线端点保持不变，运行依赖也不受影响。
    commitNodeFields(id, { [direction === 'input' ? 'inputs' : 'outputs']: nodePorts(node, direction).map((port) => port.id === portId ? { ...port, side } : port) })
  }

  function removeNodePort(id: string, direction: PortDirection, portId: string) {
    flushEditorDrafts()
    const graph = graphRef.current
    const node = graph.nodes.find((item) => item.id === id)
    if (!node || !nodePorts(node, direction).some((port) => port.id === portId)) return
    const nextEdges = withoutPortEdges(graph.nodes, graph.edges, id, direction, portId)
    const nextNodes = graph.nodes.map((item) => item.id === id ? { ...item, [direction === 'input' ? 'inputs' : 'outputs']: nodePorts(item, direction).filter((port) => port.id !== portId) } : item)
    graphRef.current = { nodes: nextNodes, edges: nextEdges }
    setNodes(nextNodes)
    setEdges(nextEdges)
    setSelectedEdge(null)
    showToast(`已删除接口及 ${graph.edges.length - nextEdges.length} 条相关连线，Ctrl+Z 可撤销`)
  }

  // 提前建立图索引:运行轮询会频繁刷新视图,避免每个节点再反复扫描全部连线和节点。
  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const upstreamIdsByNode = useMemo(() => upstreamNodeIndex(edges), [edges])

  // 与后端 runNode 保持同样的上游输入组装格式,让用户看到并编辑的就是实际输入。
  function effectiveInputOf(node: FlowNode): string {
    return assembleEffectiveInput(node, nodeById, upstreamIdsByNode, runStates)
  }

  // 完整输出按需加载后保存在当前运行状态中；切换运行即释放，不跨历史串用。
  const ensureNodeOutputs = useStableEvent(async (ids: string[], includeSnapshots = true) => {
    const current = activeRunRef.current
    const missing = [...new Set(ids)].filter((id) => runStates[id]?.outputTruncated || (includeSnapshots && runStates[id]?.snapshotTruncated))
    if (!missing.length) return {} as Record<string, NodeRun>
    const states = await fetchRunOutputs(current.workflowId, current.runId, missing)
    if (activeRunRef.current !== current) throw new Error('运行已切换，请重新打开')
    setRunStates((prev) => ({ ...prev, ...states }))
    return states
  })

  const restoreVideoInput = useStableEvent(async (id: string): Promise<boolean> => {
    const graph = graphRef.current
    const node = graph.nodes.find((item) => item.id === id)
    const upstream = upstreamNodeIndex(graph.edges).get(id) ?? []
    if (node?.role !== 'video' || !upstream.length) return false
    const active = activeRunRef.current
    try {
      await ensureNodeOutputs(upstream)
      if (activeRunRef.current !== active || runStartPendingRef.current || graphRef.current.edges !== graph.edges || graphRef.current.nodes.find((item) => item.id === id) !== node) return false
      commitNodeFields(id, { videoInputOverride: undefined })
      showToast('已恢复上游输入')
      return true
    } catch (err) { showToast(errMsg(err, '读取上游输入失败，已保留当前内容')); return false }
  })

  const openInputSources = useStableEvent(async (id: string) => {
    flushEditorDrafts()
    const sequence = ++inspectionSequence.current, active = activeRunRef.current
    try {
      const full = await ensureNodeOutputs(upstreamNodeIndex(graphRef.current.edges).get(id) ?? [])
      if (sequence !== inspectionSequence.current || active !== activeRunRef.current) return
      const graph = graphRef.current, node = graph.nodes.find(item => item.id === id)
      if (node) setInputSourceView(inputSources(node, graph.nodes, graph.edges, { ...runStates, ...full }, characters))
    } catch (error) { if (sequence === inspectionSequence.current) showToast(errMsg(error, '无法读取完整输入来源')) }
  })
  function closeInputSources() { inspectionSequence.current++; setInputSourceView(null) }
  function locateInputSource(id: string) { closeInputSources(); setInstrNodeId(null); setInputNodeId(null); focusTask(id) }
  async function restoreSourceInput() {
    if (!inputSourceView || sourceRestoring) return
    setSourceRestoring(true)
    try { if (await restoreVideoInput(inputSourceView.nodeId)) { setInputSourceView(null); void doSave(true) } }
    finally { setSourceRestoring(false) }
  }
  const openVideoComparison = useStableEvent(async (id: string) => {
    flushEditorDrafts()
    const sequence = ++inspectionSequence.current, active = activeRunRef.current
    const graph = graphRef.current, families = videoFamilies(graph.nodes, graph.edges)
    const family = families.find(item => item.nodes.some(node => node.id === id)) ?? families.find(item => item.nodes.length > 1) ?? families[0]
    if (!family) { showToast('请先添加视频任务'); return }
    try {
      const upstream = upstreamNodeIndex(graph.edges)
      await ensureNodeOutputs(families.flatMap(item => item.nodes.flatMap(node => [node.id, ...(upstream.get(node.id) ?? [])])))
      if (sequence === inspectionSequence.current && active === activeRunRef.current) setComparisonNodeId(family.nodes.some(node => node.id === id) ? id : family.id)
    } catch (error) { if (sequence === inspectionSequence.current) showToast(errMsg(error, '无法读取视频版本的完整输入')) }
  })
  function compareVideos() { void openVideoComparison(selected ?? '') }
  function closeVideoComparison() { inspectionSequence.current++; setComparisonNodeId('') }
  function adoptVideo(id: string) {
    const run = runStates[id]
    if (!run?.outputAssetId || !run.outputMime?.startsWith('video/')) { showToast('此版本没有可采用的视频产物'); return }
    const graph = graphRef.current
    const next = preferVideo(graph.nodes, graph.edges, id)
    graphRef.current = { ...graph, nodes: next }
    setNodes(next)
    void doSave(true)
    showToast('已标记采用版本，同系列其他版本保留')
  }

  async function loadNodeOutput(id: string) {
    try { const states = await ensureNodeOutputs([id]); return states[id]?.output ?? runStates[id]?.output ?? '' }
    catch (err) { showToast(errMsg(err, '读取完整输出失败')); return '' }
  }

  function resultTextSources(id: string) {
    const graph = graphRef.current
    const node = graph.nodes.find(item => item.id === id)
    const ids = node?.autoOutputFor ? [node.autoOutputFor] : upstreamNodeIndex(graph.edges).get(id) ?? []
    return ids.flatMap(sourceId => {
      const source = graph.nodes.find(item => item.id === sourceId)
      if (!source || source.role === 'image' || source.role === 'video' || source.mediaDisplayOnly) return []
      const result = currentTextResult(source, runStates[sourceId])
      return [{ id: sourceId, title: source.title, text: result?.state.output ?? runStates[sourceId]?.output ?? '', disabled: runStatus === 'running' || !result || result.state.status !== 'done' || !!result.state.outputTruncated || !!result.state.outputAssetId }]
    })
  }

  function updateResultText(id: string, text: string) {
    if (runStatus === 'running' || runStartPendingRef.current) return
    const next = editResultText(graphRef.current.nodes, id, text, runStates[id])
    if (next === graphRef.current.nodes) return
    graphRef.current = { ...graphRef.current, nodes: next }
    setNodes(next)
    setRunStates(previous => currentResultStates(next, previous))
  }

  const openNodeDetails = useStableEvent(async (id: string) => {
    const sequence = ++openingRef.current
    const active = activeRunRef.current
    flushEditorDrafts()
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (!node) return
    setSelected(id)
    setSelectedEdge(null)
    setMention(null)
    if (node.imageDisplayOnly || node.mediaDisplayOnly) {
      setSettingsOpen(false)
      setInputNodeId(null)
      setInstrNodeId(null)
      return
    }
    // Mount the editor immediately. Network hydration must never delay opening it.
    if (node.role === 'video') {
      const defaults = videoNodeDefaults(node, videoModels)
      if (node.model !== defaults.model || JSON.stringify(node.video) !== JSON.stringify(defaults.video)) commitNodeFields(id, defaults)
      setSettingsOpen(false)
      setInstrNodeId(id)
      setInputNodeId(null)
    } else {
      setInstrNodeId(null)
      setInputNodeId(id)
      setSettingsOpen(true)
      setOutputExpanded(false)
    }
    const upstream = upstreamIdsByNode.get(id) ?? []
    const resultEditor = !!node.autoOutputFor || ((node.role === 'input' || node.role === 'output') && upstream.length > 0)
    const sources = node.autoOutputFor ? [node.autoOutputFor] : upstream
    const missingResults = resultEditor ? sources.filter(sourceId => {
      const source = graphRef.current.nodes.find(item => item.id === sourceId)
      if (!source || source.role === 'image' || source.role === 'video' || source.mediaDisplayOnly) return false
      const result = currentTextResult(source, runStates[sourceId])
      return result ? !!result.state.outputTruncated : runStates[sourceId]?.status === 'done'
    }) : []
    try {
      if (resultEditor) {
        // Full text already in memory is reusable; opening is not a definition refresh.
        if (!missingResults.length) return
        const full = await getWorkflow(wfId, true)
        if (sequence !== openingRef.current || active !== activeRunRef.current) return
        const requested = new Set(missingResults)
        const storedById = new Map(full.workflow.nodes.map(item => [item.id, item]))
        const next = graphRef.current.nodes.map(current => {
          if (!requested.has(current.id) || current.resultHistory?.some(item => item.editBase !== undefined)) return current
          const stored = storedById.get(current.id)
          return stored ? { ...current, resultHistory: stored.resultHistory } : current
        })
        // Hydrating server-owned text is not a user edit and should not cause autosave.
        const saved = lastSavedRef.current
        if (saved?.nodes === graphRef.current.nodes) lastSavedRef.current = { ...saved, nodes: next }
        graphRef.current = { ...graphRef.current, nodes: next }
        setNodes(next)
        setRunStates(previous => currentResultStates(next, { ...previous, ...Object.fromEntries(missingResults.flatMap(sourceId => {
          const state = full.lastRun?.states[sourceId]
          return state ? [[sourceId, state]] : []
        })) }))
      } else {
        // Inputs need output text, not historical generation parameter snapshots.
        await ensureNodeOutputs(hasVideoInputOverride(node) ? [] : upstream, false)
      }
    } catch (err) {
      if (sequence === openingRef.current && active === activeRunRef.current) showToast(errMsg(err, '读取完整任务内容失败，请重新打开重试'))
    }
  })

  /* ---------- 输入内容弹窗(单击任务打开) ---------- */

  function closeInputDialog() {
    flushEditorDrafts()
    setInputNodeId(null)
    setMention(null)
  }

  function onInputOverlayClick(e: ReactMouseEvent) {
    if (overlayClickedOutside(e)) closeInputDialog()
  }

  async function confirmInput() {
    if (await doSave(true)) {
      showToast('已保存')
      setInputNodeId(null)
    }
  }

  function openAiPolishFor(id: string) {
    if (hasTextUpstream(id, graphRef.current.nodes, graphRef.current.edges)) { showToast('请在上游任务修改输入'); return }
    setAiPrompt('')
    setAiDialog({ mode: 'polish', model: preferredAssistModel(models, lastAssistModel), nodeId: id, loading: false, result: null })
  }

  function openAiCreateNodesFor(id: string) {
    const node = graphRef.current.nodes.find((item) => item.id === id)
    if (!node || (node.role !== 'work' && node.role !== 'universal')) {
      showToast('只有文本任务块或万能任务块可以使用 AI 创建任务块')
      return
    }
    flushEditorDrafts()
    setAiPrompt('')
    setAiDialog({ mode: 'create-nodes', model: preferredAssistModel(models, lastAssistModel), nodeId: id, worldX: node.x + 280, worldY: node.y, loading: false, result: null })
  }

  /* ---------- 面板显隐与拖拽调整大小 ---------- */

  function toggleSidebar() {
    setSidebarOpen((v) => !v)
  }

  function toggleDrawerVisible() {
    setDrawerVisible((v) => !v)
  }

  function setDrawerEl(el: HTMLDivElement | null) {
    drawerElRef.current = el
    if (el && drawerOpen) el.style.height = `${drawerHRef.current}px`
  }

  // 抽屉展开/收起时同步高度(收起交还给 CSS 的 36px)
  useEffect(() => {
    const el = drawerElRef.current
    if (el) el.style.height = drawerOpen ? `${drawerHRef.current}px` : ''
  }, [drawerOpen, drawerVisible])

  // 拖拽底部栏上缘调高度
  function onDrawerResizeStart(e: ReactMouseEvent) {
    if (!drawerOpen) return
    e.preventDefault()
    const el = drawerElRef.current
    if (!el) return
    const sy = e.clientY
    const h0 = el.getBoundingClientRect().height
    el.style.transition = 'none' // 拖拽期间关掉高度过渡,保证跟手
    const mv = (ev: MouseEvent) => {
      const h = Math.min(560, Math.max(120, Math.round(h0 + (sy - ev.clientY))))
      drawerHRef.current = h
      el.style.height = `${h}px`
    }
    const up = () => {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      el.style.transition = ''
      storeSize(DRAWER_H_KEY, drawerHRef.current)
    }
    trackDrag(mv, up, up)
  }

  /* ---------- 模型管理 ---------- */

  const defaultModelRef = models.find((m) => m.source === 'platform')?.ref ?? models.find(m => m.ref !== 'mock' && m.source !== 'builtin')?.ref ?? ''

  async function refreshModels() {
    try {
      setModels(await listModels())
    } catch {
      // 刷新失败保留旧列表
    }
  }

  function openModelDialog() {
    setVideoModelTarget(null)
    const videos = graphRef.current.nodes.filter((node) => node.role === 'video')
    setVideoModelBindingNodeId(videos.find((node) => node.id === selected)?.id ?? (videos.length === 1 ? videos[0].id : ''))
    setModelForm(EMPTY_MODEL_FORM)
    resetVideoModelForm()
    setModelDlgOpen(true)
    void refreshVideoModels()
  }

  function openVideoModelDialog(nodeId: string) {
    flushEditorDrafts()
    const node = graphRef.current.nodes.find((item) => item.id === nodeId && item.role === 'video')
    if (!node) return
    setVideoModelTarget({ workflowId: wfId, nodeId })
    resetVideoModelForm()
    setModelDlgOpen(true)
    void refreshVideoModels()
  }

  function closeModelDialog() {
    setModelDlgOpen(false)
    setVideoModelTarget(null)
    setVideoModelBindingNodeId('')
    resetVideoModelForm()
  }

  function onModelDialogKeyDown(e: ReactKeyboardEvent) {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    closeModelDialog()
  }

  function onModelOverlayClick(e: ReactMouseEvent) {
    if (overlayClickedOutside(e)) closeModelDialog()
  }

  function setModelFormField(field: 'name' | 'base' | 'model' | 'key', value: string) {
    setModelForm((f) => ({ ...f, [field]: value }))
  }

  function startEditModel(m: ApiModel) {
    setModelForm({ id: m.id ?? '', name: m.name, base: m.base ?? '', model: m.model ?? '', key: '' })
  }

  function resetModelForm() {
    setModelForm(EMPTY_MODEL_FORM)
  }

  async function submitModelForm() {
    const f = modelForm
    if (!f.name.trim() || !f.base.trim() || !f.model.trim()) {
      showToast('名称、接口地址与模型 ID 都要填写')
      return
    }
    try {
      const body = { name: f.name, base: f.base, model: f.model, key: f.key }
      if (f.id) await apiUpdateModel(f.id, body)
      else await createModel(body)
      await refreshModels()
      setModelForm(EMPTY_MODEL_FORM)
      showToast(f.id ? '模型已更新' : '模型已添加,任务的模型下拉里可以选到它了')
    } catch (err) {
      showToast(errMsg(err, '保存模型失败'))
    }
  }

  async function deleteUserModel(id: string) {
    try {
      await deleteModel(id)
      await refreshModels()
      if (modelForm.id === id) setModelForm(EMPTY_MODEL_FORM)
      showToast('已删除模型配置')
    } catch (err) {
      showToast(errMsg(err, '删除模型失败'))
    }
  }

  /* ---------- 视频模型管理(与文本模型对称,走 /video-models 接口) ---------- */

  async function refreshVideoModels() {
    try {
      const resp = await listVideoModels()
      setVideoModels(selectableVideoModels(resp.list))
      setVideoProtocols(selectableVideoProtocols(resp.protocols))
    } catch {
      // 刷新失败保留旧列表
    }
  }

  function setVideoModelFormField(field: 'name' | 'protocol' | 'base' | 'model' | 'key', value: string) {
    setVideoModelForm((f) => patchVideoModelForm(f, field, value))
  }

  function startEditVideoModel(m: ApiVideoModel) {
    if (videoModelSavingRef.current || m.source !== 'user') return
    setVideoModelFormOpen(true)
    setVideoModelForm({
      id: m.id ?? '',
      name: m.name,
      protocol: m.protocol,
      base: m.base ?? '',
      model: m.model ?? '',
      key: '',
    })
  }

  function resetVideoModelForm() {
    setVideoModelForm(EMPTY_VIDEO_MODEL_FORM)
    setVideoModelFormOpen(false)
  }

  function startAddVideoModel() {
    if (videoModelSavingRef.current) return
    setVideoModelForm(patchVideoModelForm(EMPTY_VIDEO_MODEL_FORM, 'protocol', H3_PROTOCOL))
    setVideoModelFormOpen(true)
  }

  async function useExistingVideoModel(ref: string) {
    if (videoModelSavingRef.current) return
    const target = videoModelTarget ?? { workflowId: wfId, nodeId: videoModelBindingNodeId }
    const model = videoModels.find((item) => item.ref === ref)
    if (!model || model.ready === false) {
      showToast(model?.configError || '模型不可用，请检查配置或刷新列表')
      return
    }
    if (activeRunRef.current.workflowId !== target.workflowId || !graphRef.current.nodes.some((node) => node.id === target.nodeId && node.role === 'video')) {
      showToast('请先选择要绑定的视频块')
      return
    }
    videoModelSavingRef.current = true
    setVideoModelSaving(true)
    try {
      // 只保存现有模型引用，不创建自定义模型，也不向浏览器索取或复制系统 Token。
      commitNodeFields(target.nodeId, { model: ref })
      const persisted = await doSave(true)
      if (activeRunRef.current.workflowId !== target.workflowId) return
      if (persisted) closeModelDialog()
      showToast(persisted ? `已绑定「${model.name}」。未发起生成，请运行视频块或整体工作流。` : '已选择模型，但绑定尚未保存，请重试保存工作流')
    } finally {
      videoModelSavingRef.current = false
      setVideoModelSaving(false)
    }
  }

  async function submitVideoModelForm() {
    if (videoModelSavingRef.current) return
    const f = videoModelForm
    const validationError = videoModelFormError(f)
    if (validationError) {
      showToast(validationError)
      return
    }
    const target = videoModelTarget
    videoModelSavingRef.current = true
    setVideoModelSaving(true)
    try {
      const body = { name: f.name, protocol: f.protocol, base: f.base, model: f.model, key: f.key }
      const saved = f.id ? await apiUpdateVideoModel(f.id, body) : await createVideoModel(body)
      // 先更新本地列表，列表刷新失败也不会把刚配置的模型误判成不存在。
      setVideoModels((prev) => [...prev.filter((model) => model.ref !== saved.ref), saved])
      await refreshVideoModels()
      resetVideoModelForm()
      if (target && activeRunRef.current.workflowId === target.workflowId && graphRef.current.nodes.some((node) => node.id === target.nodeId && node.role === 'video')) {
        commitNodeFields(target.nodeId, { model: saved.ref })
        const persisted = await doSave(true)
        closeModelDialog()
        showToast(persisted ? 'H3 配置已保存并绑定当前视频块。请运行视频块或整体工作流；仅运行输入不会重新生成视频。' : '模型已配置，节点绑定暂未保存，请保存工作流后重试')
        return
      }
      showToast(f.id ? '视频模型已更新' : '视频模型已添加,视频块的模型下拉里可以选到它了')
    } catch (err) {
      showToast(errMsg(err, '保存视频模型失败'))
    } finally {
      videoModelSavingRef.current = false
      setVideoModelSaving(false)
    }
  }

  async function deleteUserVideoModel(id: string) {
    try {
      await deleteVideoModel(id)
      await refreshVideoModels()
      if (videoModelForm.id === id) resetVideoModelForm()
      showToast('已删除视频模型配置')
    } catch (err) {
      showToast(errMsg(err, '删除视频模型失败'))
    }
  }

  /* ---------- 任务指令弹窗(指令是节点级的,只对该任务生效) ---------- */

  function openInstrDialog(id: string) {
    const node = graphRef.current.nodes.find((item) => item.id === id)
    if (!node || node.io || node.role === 'image' || node.role === 'video') return
    flushEditorDrafts()
    setSelected(id)
    setSelectedEdge(null)
    setSettingsOpen(false)
    setInputNodeId(null)
    setInstrNodeId(id)
    setMention(null)
  }

  function closeInstrDialog() {
    flushEditorDrafts()
    setInstrNodeId(null)
    setMention(null)
  }

  function onInstrOverlayClick(e: ReactMouseEvent) {
    if (overlayClickedOutside(e)) closeInstrDialog()
  }

  function updateInstructions(id: string, instructions: string) {
    // Keep the live graph snapshot in sync with React state.  Input-editor
    // flushes and saves read graphRef, so a freshly edited instruction must be
    // available there immediately instead of waiting for a later render.
    commitNodeFields(id, { instructions })
  }

  /* ---------- 节点附件(上传进资产库 / 从资产库挑选,运行时由后端注入) ---------- */

  function addAttachments(nodeId: string, items: NodeAttachment[]) {
    const imageNode = graphRef.current.nodes.find(node => node.id === nodeId && node.role === 'image')
    if (imageNode) {
      if (items.length !== 1 || items[0].kind !== 'img') { showToast('一个图片块每次只能选择一张图片'); return }
      const sizeError = imageReferenceSizeError(items)
      if (sizeError) { showToast(sizeError); return }
      if (runStatus === 'running') { showToast('请等待当前运行结束后切换图片'); return }
      commitNodeFields(nodeId, appendImage(imageNode, items[0], 'asset', newNodeId(), new Date().toISOString()))
      return
    }
    if (items.length === 0) return
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== nodeId) return n
        const seen = new Set((n.attachments ?? []).map((a) => a.assetId))
        const fresh = items.filter((a) => !seen.has(a.assetId))
        return fresh.length ? { ...n, attachments: [...(n.attachments ?? []), ...fresh] } : n
      }),
    )
  }

  function removeAttachment(nodeId: string, assetId: string) {
    setNodes((prev) =>
      prev.map((n) =>
        n.id === nodeId
          ? { ...n, attachments: (n.attachments ?? []).filter((a) => a.assetId !== assetId), video: n.video ? { ...n.video, firstFrameAssetId: n.video.firstFrameAssetId === assetId ? '' : n.video.firstFrameAssetId, lastFrameAssetId: n.video.lastFrameAssetId === assetId ? '' : n.video.lastFrameAssetId } : undefined }
          : n,
      ),
    )
  }

  // 附件挂到哪个节点:任务指令弹窗或输入内容弹窗,谁开着算谁(两者互斥)
  const attachForRef = useRef<string | null>(null)
  const pickerWorkflowRef = useRef('')
  const pickerFrameRef = useRef<'firstFrameAssetId' | 'lastFrameAssetId' | undefined>(undefined)

  /* ---------- @ 提及(输入 @ 弹出菜单,插入 {{附件:名称}} / {{图片:节点ID:名称}} / {{角色:名字}} 引用) ---------- */

  // 一个可 @ 的候选:本节点附件(token 缺省)、上游节点的图片或角色卡(带完整记号与来源标注)
  interface MentionCandidate {
    nodeId?: string
    assetId: string
    name: string
    kind: string
    thumb: string
    token?: string
    source: string // 菜单里的来源标注:本任务附件 / 上游节点标题 / 角色卡
    alsoMatch?: string[] // 额外参与 @ 过滤的检索词(角色别名)
  }

  // mentionCandidatesFor 汇总某节点可 @ 的引用:自己的附件 + 上游文字任务/图片附件 + 角色卡。
  // 文字任务使用稳定的节点 ID 记号,标题只用于展示,避免同名任务互相串引用。
  function mentionCandidatesFor(node: FlowNode, query: string): MentionCandidate[] {
    const q = query.toLowerCase()
    const own: MentionCandidate[] = (node.attachments ?? []).map((a) => ({
      assetId: a.assetId,
      name: a.name,
      kind: a.kind,
      thumb: a.kind === 'img' ? assetRawUrl(a.assetId) : '',
      source: '本任务附件',
    }))
    const seen = new Set(own.map((c) => c.assetId))
    const ups: MentionCandidate[] = []
    for (const upId of upstreamIdsByNode.get(node.id) ?? []) {
      const up = nodeById.get(upId)
      if (!up) continue
      if (up.role !== 'image' && !up.mediaDisplayOnly) {
        const taskAssetId = `task:${upId}`
        if (!seen.has(taskAssetId)) {
          seen.add(taskAssetId)
          ups.push({
            assetId: taskAssetId,
            nodeId: upId,
            name: up.title?.trim() || '上游任务',
            kind: '任务',
            thumb: '',
            token: `{{任务:${upId}:${up.title?.trim() || '上游任务'}}}`,
            source: '上游输出',
          })
        }
      }
      for (const a of up.attachments ?? []) {
        if (a.kind !== 'img' || seen.has(a.assetId)) continue
        seen.add(a.assetId)
        ups.push({
          assetId: a.assetId,
          name: a.name,
          kind: a.kind,
          thumb: assetRawUrl(a.assetId),
          token: `{{图片:${upId}:${a.name}}}`,
          nodeId: up.role === 'image' ? upId : undefined,
          source: up.title,
        })
      }
    }
    const chars: MentionCandidate[] = characters.map((c) => {
      const primary = c.images.find((im) => im.isPrimary) ?? c.images[0]
      return {
        assetId: primary?.assetId ?? `char:${c.id}`,
        name: c.name,
        kind: '角色',
        thumb: primary ? assetRawUrl(primary.assetId) : '',
        token: `{{角色:${c.name}}}`,
        source: '角色卡',
        alsoMatch: c.aliases,
      }
    })
    return [...own, ...ups, ...chars].filter(
      (c) => c.name.toLowerCase().includes(q) || (c.alsoMatch ?? []).some((a) => a.toLowerCase().includes(q)),
    )
  }

  // 当前 @ 提及会话的候选列表(按过滤词筛过)
  function mentionAttachments(): MentionCandidate[] {
    if (!mention) return []
    const id = mention.target === 'input' ? inputNodeId : instrNodeId
    const node = nodes.find((n) => n.id === id)
    return node ? mentionCandidatesFor(node, mention.filter) : []
  }

  function editorFor(target: RefTarget) {
    if (target === 'instructions') return instrEdRef.current
    if (target === 'instr') return promptEdRef.current
    return inputEdRef.current
  }

  function dialogNodeFor(target: RefTarget) {
    const id = target === 'input' ? inputNodeId : instrNodeId
    return id ? (graphRef.current.nodes.find((n) => n.id === id) ?? null) : null
  }

  function fieldTextOf(node: FlowNode, target: RefTarget) {
    if (target === 'instructions') return node.instructions
    if (target === 'instr') return node.instr
    // 普通/万能任务的连线正文是本块可编辑补充内容；上游完整输出改由顶部引用卡片展示。
    if (hasTextUpstream(node.id, graphRef.current.nodes, graphRef.current.edges) && canEditConnectedText(node)) return node.input ?? ''
    if ((upstreamIdsByNode.get(node.id) ?? []).some((id) => runStates[id]?.outputTruncated)) return ''
    return effectiveInputOf(node)
  }

  // 回调式 ref:编辑器挂载时把存储文本(含 {{附件:名称}} 记号)渲染为带卡片的内容。
  // 回调 ref 每次渲染都会触发,只在 DOM 还是空的(全新挂载)时初始化,避免打断输入。
  function initRefEditor(target: RefTarget, el: HTMLDivElement | null) {
    if (target === 'instructions') instrEdRef.current = el
    else if (target === 'instr') promptEdRef.current = el
    else inputEdRef.current = el
    const node = dialogNodeFor(target)
    if (!el || !node) return
    const text = fieldTextOf(node, target)
    const previous = editorSourcesRef.current.get(el)
    if (previous?.id === node.id && (el.dataset.imagePasting || previous.text === text || editorDirtyRef.current.has(target) || document.activeElement === el)) return
    editorSourcesRef.current.set(el, { id: node.id, text })
    el.innerHTML = refTextToHtml(text, refMetasFor(node))
    if (!previous || document.activeElement === el) placeCaretAtEnd(el)
  }

  // refMetasFor 编辑器渲染引用卡片所需的全部 meta:本节点附件 + 上游图片 + 角色卡(带记号)
  function refMetasFor(node: FlowNode) {
    return [
      ...toAttachViews(node),
      ...mentionCandidatesFor(node, '')
        .filter((c) => c.token)
        .map((c) => ({ name: c.name, kind: c.kind, thumb: c.thumb, token: c.token, nodeId: c.nodeId })),
    ]
  }

  function setInstrEditorEl(el: HTMLDivElement | null) {
    initRefEditor('instructions', el)
  }

  function setPromptEditorEl(el: HTMLDivElement | null) {
    initRefEditor('instr', el)
  }

  function setInputEditorEl(el: HTMLDivElement | null) {
    initRefEditor('input', el)
  }

  // 编辑器内容 → 存储文本,回写节点字段
  const flushEditorDrafts = useStableEvent(() => {
    document.dispatchEvent(new Event('flowflushdrafts'))
    let next = graphRef.current.nodes
    for (const target of editorDirtyRef.current) {
      const el = editorFor(target)
      const node = dialogNodeFor(target)
      if (!el || !node) continue
      if (target === 'input' && graphRef.current.edges.some((edge) => edge.to === node.id && edge.kind !== 'version') && !canEditConnectedText(node)) continue
      const text = refHtmlToText(el)
      next = next.map((n) => n.id === node.id ? { ...n, ...(target === 'input' ? inputPatch(text) : { [target]: text }) } : n)
    }
    editorDirtyRef.current.clear()
    if (next !== graphRef.current.nodes) {
      graphRef.current = { ...graphRef.current, nodes: next }
      setNodes(next)
    }
    return next
  })

  function serializeRefEditor(target: RefTarget) {
    editorDirtyRef.current.add(target)
  }

  const hydrateOpenOutput = useStableEvent(async (changes: Record<string, NodeRun>) => {
    const ids = [settingsOpen ? selected : null, instrNodeId, inputNodeId].filter((id): id is string => !!id)
    const needed = new Set(ids.flatMap((id) => {
      const node = graphRef.current.nodes.find((item) => item.id === id)
      return [id, ...(node && hasVideoInputOverride(node) ? [] : upstreamIdsByNode.get(id) ?? [])]
    }))
    const missing = [...needed].filter((id) => changes[id]?.outputTruncated)
    if (!missing.length) return
    const active = activeRunRef.current
    try {
      const states = await fetchRunOutputs(active.workflowId, active.runId, missing)
      if (active === activeRunRef.current) setRunStates((prev) => ({ ...prev, ...states }))
    } catch { showToast('完整输出读取失败，请关闭后重新打开任务') }
  })

  // 每次输入后同步提及状态:光标前是 @xx 且有匹配候选(本节点附件或上游图片)则开菜单,否则关闭
  function syncEditorMention(target: RefTarget) {
    const el = editorFor(target)
    const node = dialogNodeFor(target)
    const hit = el && node ? mentionQueryInEditor(el) : null
    if (!el || !node || !hit || mentionCandidatesFor(node, hit.query).length === 0) {
      if (mention) setMention(null)
      return
    }
    const rect = caretRectIn(el)
    if (!rect) return
    setMention((prev) => ({
      target,
      filter: hit.query,
      active: prev && prev.target === target && prev.filter === hit.query ? prev.active : 0,
      x: rect.left,
      y: rect.bottom + 6,
    }))
  }

  function onInstrEditorInput() {
    serializeRefEditor('instructions')
    syncEditorMention('instructions')
  }

  function onPromptEditorInput() {
    serializeRefEditor('instr')
    syncEditorMention('instr')
  }

  function onInputEditorInput() {
    serializeRefEditor('input')
    syncEditorMention('input')
  }

  function preserveInputSelection(event: ReactMouseEvent) {
    event.preventDefault()
  }

  function formatInputSentences() {
    const el = editorFor('input'), node = dialogNodeFor('input')
    if (!el || !node || el.getAttribute('contenteditable') !== 'true' || el.dataset.imagePasting) return
    const text = formatTaskInput(refHtmlToText(el))
    el.innerHTML = refTextToHtml(text, refMetasFor(node))
    placeCaretAtEnd(el)
    updateInput(node.id, text)
    showToast('已按句换行')
  }

  // 一键去除空行:清掉编辑器里全为空白的行(引用卡片不受影响),并回写节点字段
  function stripInputBlankLines() {
    const el = editorFor('input')
    const node = dialogNodeFor('input')
    if (!el || !node) return
    const text = refHtmlToText(el)
    const stripped = text
      .split('\n')
      .filter((line) => line.trim() !== '')
      .join('\n')
    if (stripped === text) {
      showToast('没有可去除的空行')
      return
    }
    el.innerHTML = refTextToHtml(stripped, refMetasFor(node))
    placeCaretAtEnd(el)
    updateInput(node.id, stripped)
    showToast('已去除空行')
  }

  // 粘贴一律按纯文本插入,防止外来 HTML 混进编辑器
  function onRefEditorPaste(e: ReactClipboardEvent) {
    e.preventDefault()
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
  }

	// 拖放同样只接收纯文本，阻止浏览器把外部 HTML / 文件直接插进 contentEditable。
	function onRefEditorDrop(e: ReactDragEvent) {
		e.preventDefault()
		const text = e.dataTransfer.getData('text/plain')
		if (text) document.execCommand('insertText', false, text)
	}

  // 引用卡片悬浮放大预览:鼠标移到图片卡片上时在旁边显示大图
  function onRefHover(e: ReactMouseEvent) {
    const chip = e.target instanceof HTMLElement ? e.target.closest('.att-ref') : null
    const box = refPreviewElRef.current
    if (!box) return
    const thumb = chip instanceof HTMLElement ? chip.dataset.thumb : ''
    if (!chip || !thumb) {
      box.style.display = 'none'
      return
    }
    const img = box.querySelector('img')
    if (img && img.getAttribute('src') !== thumb) img.setAttribute('src', thumb)
    const r = chip.getBoundingClientRect()
    box.style.display = 'block'
    const left = Math.min(r.left, window.innerWidth - 300)
    const top = r.bottom + 8 + 300 > window.innerHeight ? undefined : r.bottom + 8
    box.style.left = `${Math.max(8, left)}px`
    if (top === undefined) {
      box.style.top = ''
      box.style.bottom = `${window.innerHeight - r.top + 8}px`
    } else {
      box.style.bottom = ''
      box.style.top = `${top}px`
    }
  }

  function onRefHoverEnd() {
    const box = refPreviewElRef.current
    if (box) box.style.display = 'none'
  }

  function setRefPreviewEl(el: HTMLDivElement | null) {
    refPreviewElRef.current = el
  }

  // 提及菜单定位:渲染在页面根部,按光标坐标定位并做视口边界收敛
  function setMentionMenuEl(el: HTMLDivElement | null) {
    if (!el || !mention) return
    const left = Math.max(8, Math.min(mention.x, window.innerWidth - el.offsetWidth - 8))
    let top = mention.y
    if (top + el.offsetHeight > window.innerHeight - 8) top = Math.max(8, mention.y - el.offsetHeight - 28)
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }

  function onMentionKeyDown(e: ReactKeyboardEvent<HTMLElement>) {
    if (!mention || e.nativeEvent.isComposing) return
    const items = mentionAttachments()
    if (items.length === 0) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const delta = e.key === 'ArrowDown' ? 1 : items.length - 1
      setMention({ ...mention, active: (mention.active + delta) % items.length })
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      pickMention(Math.min(mention.active, items.length - 1))
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      setMention(null)
    }
  }

  function onMentionHover(i: number) {
    if (mention) setMention({ ...mention, active: i })
  }

  function insertMentionCandidate(target: RefTarget, nodeId: string, candidate: MentionCandidate) {
    const el = editorFor(target)
    const node = dialogNodeFor(target)
    if (!el || !node || node.id !== nodeId) return false
    el.focus()
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || !el.contains(sel.getRangeAt(0).startContainer)) placeCaretAtEnd(el)
    serializeRefEditor(target)
    insertReferenceChip(el, candidate.name, { name: candidate.name, kind: candidate.kind, thumb: candidate.thumb, token: candidate.token })
    return true
  }

  // pickMention 把「@过滤词」整体替换为所选引用卡片(附件、上游任务或上游图片),光标落在卡片之后
  function pickMention(i: number) {
    const m = mention
    const items = mentionAttachments()
    setMention(null)
    if (!m || !items[i]) return
    const el = editorFor(m.target)
    const node = dialogNodeFor(m.target)
    if (!el || !node) return
    el.focus()
    const hit = mentionQueryInEditor(el)
    if (!hit) return
    selectMentionRange(hit)
    const c = items[i]
    serializeRefEditor(m.target)
    insertReferenceChip(el, c.name, { name: c.name, kind: c.kind, thumb: c.thumb, token: c.token })
  }

  // 顶部上游任务卡片点击后，在当前正文光标处插入稳定的任务引用记号。
  function insertUpstreamRef(nodeId: string, sourceId: string) {
    const node = graphRef.current.nodes.find(item => item.id === nodeId)
    const source = graphRef.current.nodes.find(item => item.id === sourceId)
    if (!node || !source) return
    const candidate = mentionCandidatesFor(node, '').find(item => item.assetId === `task:${sourceId}`)
    if (candidate) insertMentionCandidate('input', nodeId, candidate)
  }

  // 点附件把引用卡片插到编辑器光标处(运行时替换为附件内容)
  function insertAttachRef(nodeId: string, name: string, target: RefTarget) {
    const el = editorFor(target)
    const node = dialogNodeFor(target)
    if (!el || !node || node.id !== nodeId) return
    el.focus()
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || !el.contains(sel.getRangeAt(0).startContainer)) {
      placeCaretAtEnd(el)
    }
    const meta = toAttachViews(node).find((a) => a.name === name)
    serializeRefEditor(target)
    insertReferenceChip(el, name, meta)
  }

  // 「上传文件」:触发页面根部的隐藏文件框(任务指令弹窗与输入弹窗共用)
  function pickAttachFiles() {
    attachForRef.current = instrNodeId ?? inputNodeId
    triggerAttachInput('')
  }

  // 指定节点上传附件(图片块/视频块在任务编辑器面板里直接管理附件)
  function pickAttachFilesFor(nodeId: string, accept = '') {
    attachForRef.current = nodeId
    triggerAttachInput(accept)
  }

  function triggerAttachInput(accept: string) {
    const input = document.getElementById('wfAttachInput')
    if (!(input instanceof HTMLInputElement)) return
    input.accept = accept
    input.multiple = graphRef.current.nodes.find(node => node.id === attachForRef.current)?.role !== 'image'
    input.click()
  }

  // 指定节点打开资产库选择器
  function openAssetPickerFor(nodeId: string, kind: '' | 'img' | 'video' | 'audio' = '', frame?: 'firstFrameAssetId' | 'lastFrameAssetId') {
    void openAssetPickerInto(nodeId, kind, frame)
  }

  async function onAttachFilesInput(e: ReactChangeEvent<HTMLInputElement>) {
    const nodeId = attachForRef.current
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!nodeId || files.length === 0) return
    if (graphRef.current.nodes.find(node => node.id === nodeId)?.role === 'image') {
      try { await uploadImageFiles(nodeId, files) } catch (error) { showToast(errMsg(error, '上传素材失败')) }
      return
    }
    try {
      const assets = await uploadAssets(ATTACH_DIR, files, files.map((f) => f.name), 'rename')
      addAttachments(nodeId, assets.map(attachmentOf))
      showToast(`已上传 ${assets.length} 个附件(存入资产库「${ATTACH_DIR}」)`)
    } catch (err) {
      showToast(errMsg(err, '上传附件失败'))
    }
  }

  function updateImageModel(id: string, model: string) { commitNodeFields(id, { model }) }
  const imageWatchers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  useEffect(() => { const watchers = imageWatchers.current; return () => { for (const timer of watchers.values()) clearTimeout(timer); watchers.clear() } }, [])
  function watchGeneratedImage(nodeId: string) {
    const workflowId = viewportRef.current.workflowId
    const key = `${workflowId}:${nodeId}`
    if (imageWatchers.current.has(key)) return
    const check = async () => {
      if (!imageWatchers.current.has(key)) return
      if (viewportRef.current.workflowId !== workflowId) { imageWatchers.current.delete(key); return }
      try {
        const result = await getImageGeneration(workflowId, nodeId)
        if (!imageWatchers.current.has(key)) return
        setImageGenerationState(workflowId, nodeId, result.imageGeneration)
        if (result.imageGeneration?.status === 'running') { imageWatchers.current.set(key, setTimeout(() => void check(), 4000)); return }
        imageWatchers.current.delete(key)
        if (result.imageGeneration?.status === 'succeeded') applyGeneratedImage(workflowId, result)
        else if (result.imageGeneration?.error) showToast(result.imageGeneration.error)
      } catch { if (imageWatchers.current.has(key)) imageWatchers.current.set(key, setTimeout(() => void check(), 4000)) }
    }
    imageWatchers.current.set(key, setTimeout(() => void check(), 1000))
  }
  function setImageGenerationState(workflowId: string, nodeId: string, state: FlowNode['imageGeneration']) {
    if (viewportRef.current.workflowId !== workflowId) return
    const current = graphRef.current.nodes.find(item => item.id === nodeId)
    if (!current || JSON.stringify(current.imageGeneration) === JSON.stringify(state)) return
    commitNodeFields(nodeId, { imageGeneration: state })
  }
  function applyGeneratedImage(workflowId: string, result: import('../../../api/workflow').ApiWfNode) {
    if (viewportRef.current.workflowId !== workflowId) return
    const current = graphRef.current.nodes.find(item => item.id === result.id)
    if (!current || !result.imageHistory?.length) return
    if (current.imageCurrentId === result.imageCurrentId && result.imageHistory.every(version => current.imageHistory?.some(existing => existing.id === version.id))) return
    const imageHistory = [...new Map([...(current.imageHistory ?? []), ...result.imageHistory].map(item => [item.id, item])).values()]
    commitNodeFields(result.id, { imageHistory, imageCurrentId: result.imageCurrentId, attachments: result.attachments })
  }
  function updateImageConfig(id: string, patch: Partial<NonNullable<FlowNode['image']>>) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (node && runStatus !== 'running') commitNodeFields(id, { image: { ...node.image, ...patch } })
  }
  function selectImageVersion(id: string, versionId: string) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (node && runStatus !== 'running') commitNodeFields(id, adoptImage(node, versionId))
  }
  function addImageReferences(id: string, items: NodeAttachment[]) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (!node || runStatus === 'running') return false
    const references = [...new Map([...(node.image?.references ?? []), ...items].map(item => [item.assetId, item])).values()]
    const sizeError = imageReferenceSizeError(collectImageReferences({ ...node, image: { ...node.image, references } }, graphRef.current.nodes, graphRef.current.edges))
    if (sizeError) { showToast(sizeError); return false }
    updateImageConfig(id, { references })
    return true
  }
  async function uploadImageFiles(id: string, files: File[], asReference = false): Promise<NodeAttachment[]> {
    if (runStatus === 'running') throw new Error('请等待当前运行结束后修改图片。')
    const currentNode = graphRef.current.nodes.find(node => node.id === id)
    const currentRefs = asReference && currentNode ? collectImageReferences(currentNode, graphRef.current.nodes, graphRef.current.edges) : []
    const error = imageFileError(files, !asReference) || imageReferenceSizeError([...currentRefs, ...files])
    if (error) throw new Error(error)
    const workflowId = viewportRef.current.workflowId, opening = openingRef.current
    taskImageUploadsRef.current++
    try {
      const assets = await uploadAssets(ATTACH_DIR, files, files.map(file => file.name), 'rename')
      if (viewportRef.current.workflowId !== workflowId || opening !== openingRef.current) return []
      const node = graphRef.current.nodes.find(item => item.id === id)
      if (!node || node.role !== 'image') return []
      const items = uniqueAttachments(assets)
      if (asReference) { if (!addImageReferences(id, items)) return [] }
      else if (items[0]) commitNodeFields(id, appendImage(node, items[0], 'upload', newNodeId(), new Date().toISOString()))
      return items
    } finally { taskImageUploadsRef.current-- }
  }

  async function uploadTaskImages(id: string, files: File[]): Promise<NodeAttachment[]> {
    const original = graphRef.current.nodes.find((node) => node.id === id)
    if (!original || !files.length) return []
    if (original.role === 'image') return uploadImageFiles(id, files)
    if (original.role === 'video') return uploadVideoReferences(id, files)
    if (files.some((file) => !file.type.startsWith('image/') || !file.size)) throw new Error('请粘贴有效的图片文件。')
    const workflowId = viewportRef.current.workflowId
    taskImageUploadsRef.current++
    try {
      const assets = await uploadAssets(ATTACH_DIR, files, files.map((file) => file.name), 'rename')
      if (viewportRef.current.workflowId !== workflowId) return []
      const node = graphRef.current.nodes.find((item) => item.id === id)
      if (!node) return []
      const added = uniqueAttachments(assets)
      const seen = new Set((node.attachments ?? []).map((item) => item.assetId))
      commitNodeFields(id, { attachments: [...node.attachments ?? [], ...added.filter((item) => !seen.has(item.assetId))] })
      return added
    } finally { taskImageUploadsRef.current-- }
  }

  async function loadPickerList(dir: string, q: string) {
    setPickerLoading(true)
    try {
      setPickerItems(await listAssets({ dir, q, kind: pickerKind }))
    } catch (err) {
      showToast(errMsg(err, '读取资产库失败'))
    } finally {
      setPickerLoading(false)
    }
  }

  async function openAssetPicker() {
    await openAssetPickerInto(instrNodeId ?? inputNodeId)
  }

  async function openAssetPickerInto(nodeId: string | null, kind: '' | 'img' | 'video' | 'audio' = '', frame?: 'firstFrameAssetId' | 'lastFrameAssetId') {
    pickerFrameRef.current = frame
    attachForRef.current = nodeId
    pickerWorkflowRef.current = viewportRef.current.workflowId
    setPickerKind(kind)
    setPickerOpen(true)
    setPickerSel(new Map())
    setPickerQ('')
    setPickerDir('*') // dir="*" 为全库视图(后端约定),否则只列目录直接子项
    setPickerLoading(true)
    try {
      const [tree, items] = await Promise.all([fetchAssetTree(), listAssets({ dir: '*', kind })])
      setPickerDirs(flattenDirs(tree, 0))
      setPickerItems(items)
    } catch (err) {
      showToast(errMsg(err, '读取资产库失败'))
    } finally {
      setPickerLoading(false)
    }
  }

  function closeAssetPicker() {
    setPickerOpen(false)
  }

  function onPickerOverlayClick(e: ReactMouseEvent) {
    if (e.target === e.currentTarget) setPickerOpen(false)
  }

  function onPickerDirChange(dir: string) {
    setPickerDir(dir)
    void loadPickerList(dir, pickerQ)
  }

  function onPickerQChange(q: string) {
    setPickerQ(q)
    void loadPickerList(pickerDir, q)
  }

  // 已选项存完整资产对象:切目录/搜索后仍保留之前的勾选
  function togglePickerItem(id: string) {
    setPickerSel((prev) => {
      const next = new Map(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        const item = pickerItems.find((a) => a.id === id)
        if (item) {
          if (pickerFrameRef.current || graphRef.current.nodes.find(node => node.id === attachForRef.current)?.role === 'image') next.clear()
          next.set(id, item)
        }
      }
      return next
    })
  }

  function attachPickerSelection(nodeId: string, items: NodeAttachment[]) {
    const frame = pickerFrameRef.current
    if (!frame) { addAttachments(nodeId, items); return }
    const node = graphRef.current.nodes.find(n => n.id === nodeId)
    const image = items[0]
    if (!node || !image || image.kind !== 'img') return
    const limits = videoReferenceLimits(videoModels.find(m => m.ref === node.model))
    if ((image.size ?? 0) > limits.bytes) { showToast(`单张图片最多 ${limits.bytes / 1024 / 1024}MB`); return }
    const refs = collectVideoReferences(nodeId, graphRef.current.nodes, graphRef.current.edges)
    if (!refs.some(ref => ref.assetId === image.assetId) && refs.length >= limits.count) { showToast(`参考图总数最多 ${limits.count} 张`); return }
    const attachments = (node.attachments ?? []).some(a => a.assetId === image.assetId) ? node.attachments : [...node.attachments ?? [], image]
    commitNodeFields(nodeId, { attachments, video: { ...node.video, [frame]: image.assetId } })
  }

  function confirmAssetPicker() {
    const nodeId = attachForRef.current
    setPickerOpen(false)
    if (!nodeId || pickerSel.size === 0 || pickerWorkflowRef.current !== viewportRef.current.workflowId) return
    attachPickerSelection(nodeId, [...pickerSel.values()].map(attachmentOf))
    showToast(`已从资产库添加 ${pickerSel.size} 个附件`)
  }

  // 双击某项 = 选中该项并立即确认(连同已勾选的其他项一起添加)。
  // 双击前的两次单击已把该项的勾选切换回原样,这里显式并入,不依赖勾选态。
  function confirmPickerItemNow(id: string) {
    const nodeId = attachForRef.current
    const item = pickerItems.find((a) => a.id === id)
    setPickerOpen(false)
    if (!nodeId || pickerWorkflowRef.current !== viewportRef.current.workflowId) return
    const chosen = pickerFrameRef.current || graphRef.current.nodes.find(node => node.id === nodeId)?.role === 'image' ? new Map<string, ApiAsset>() : new Map(pickerSel)
    if (item) chosen.set(id, item)
    if (chosen.size === 0) return
    attachPickerSelection(nodeId, [...chosen.values()].map(attachmentOf))
    showToast(`已从资产库添加 ${chosen.size} 个附件`)
  }

  /* ---------- AI 提示框 ---------- */

  function aiSelectModel(ref: string) {
    if (!aiDialog || aiDialog.loading || !models.some((model) => model.ref === ref)) return
    setLastAssistModel(ref)
    setAiDialog({ ...aiDialog, model: ref, result: null, error: '' })
  }

  function aiChangePrompt(prompt: string) {
    if (aiDialog?.loading) return
    setAiPrompt(prompt)
    setAiDialog((prev) => prev ? { ...prev, result: null, error: '' } : prev)
  }

  async function aiSubmit() {
    if (!aiDialog || aiDialog.loading) return
    if (!models.some((model) => model.ref === aiDialog.model)) {
      setAiDialog({ ...aiDialog, error: '请选择可用的 AI 模型' })
      return
    }
    const prompt = aiPrompt.trim()
    if ((aiDialog.mode === 'node' || aiDialog.mode === 'create-nodes') && prompt === '') {
      showToast(aiDialog.mode === 'create-nodes' ? '请描述要创建的任务块和每个任务的内容' : '请先描述要生成的任务')
      return
    }
    const node = aiDialog.nodeId ? nodes.find((n) => n.id === aiDialog.nodeId) : undefined
    const pending: AiDialogState = { ...aiDialog, loading: true, result: null, error: '' }
    setAiDialog(pending)
    try {
      const resp = await assistWorkflow({ mode: aiDialog.mode, model: aiDialog.model, prompt, instr: node ? effectiveInputOf(node) : '' })
      // 关闭或切换弹窗后，旧请求不能覆盖新弹窗的内容。
      setAiDialog((prev) => (prev === pending ? { ...prev, loading: false, result: resp } : prev))
    } catch (err) {
      const error = errMsg(err, 'AI 生成失败')
      setAiDialog((prev) => (prev === pending ? { ...prev, loading: false, error } : prev))
    }
  }

  function aiApply() {
    if (!aiDialog?.result || aiDialog.loading) return
    if (aiDialog.mode === 'node') {
      const r = aiDialog.result
      const node: FlowNode = {
        id: newNodeId(),
        title: r.title || 'AI 任务',
        icon: 'custom',
        io: false,
        x: aiDialog.worldX ?? 300,
        y: aiDialog.worldY ?? 300,
        model: defaultModelRef,
        instructions: '',
        instr: '',
        input: r.instr,
        reads: [],
        writes: [],
      }
      posRef.current.set(node.id, { x: node.x, y: node.y })
      setNodes((prev) => [...prev, node])
      setSelected(node.id)
      showToast(`已插入 AI 生成的节点「${node.title}」,请连线接入流程`)
    } else if (aiDialog.mode === 'create-nodes') {
      const planned = (aiDialog.result.nodes ?? []).slice(0, 12)
      if (!planned.length) {
        showToast('AI 没有返回可创建的任务块')
        return
      }
      const originX = aiDialog.worldX ?? 300
      const originY = aiDialog.worldY ?? 300
      const columns = Math.min(3, planned.length)
      const created: FlowNode[] = planned.map((spec, index) => {
        const role = spec.role === 'image' || spec.role === 'video' || spec.role === 'universal' || spec.role === 'work' ? spec.role : 'work'
        const id = newNodeId()
        const x = originX + (index % columns) * 270
        const y = originY + Math.floor(index / columns) * 220
        const node: FlowNode = {
          id,
          title: spec.title.trim() || `${role === 'image' ? '图片' : '任务'} ${index + 1}`,
          icon: role === 'image' ? 'image' : role === 'video' ? 'shot' : 'custom',
          io: role === 'image',
          x,
          y,
          model: role === 'image' || role === 'video' ? '' : defaultModelRef,
          instructions: spec.instructions?.trim() ?? '',
          instr: '',
          input: spec.prompt.trim(),
          reads: [],
          writes: [],
          role,
        }
        if (role === 'image') node.image = { prompt: spec.prompt.trim(), references: [] }
        if (role === 'video') Object.assign(node, videoNodeDefaults(node, videoModels))
        posRef.current.set(id, { x, y })
        return node
      })
      setNodes((prev) => [...prev, ...created])
      setSelected(created[0]?.id ?? null)
      setSelectedEdge(null)
      showToast(`已创建 ${created.length} 个任务块，请检查提示词后分别生成`)
    } else if (aiDialog.nodeId) {
      updateInput(aiDialog.nodeId, aiDialog.result.instr)
      setSelected(aiDialog.nodeId)
      showToast('已应用润色后的输入')
    }
    setAiDialog(null)
  }

  function aiClose() {
    setAiDialog(null)
  }

  function onAiOverlayClick(e: ReactMouseEvent) {
    if (overlayClickedOutside(e) && !aiDialog?.loading) setAiDialog(null)
  }

  /* ---------- 节点增删改 ---------- */

  function addNodeAt(seed: NodeSeed, x: number, y: number) {
    const io = seed.io ?? false
    const node: FlowNode = {
      id: newNodeId(),
      title: seed.title,
      icon: seed.icon ?? 'custom',
      io,
      x,
      y,
      // AI 块默认继承最近手选的模型,没有则用平台默认;直通块与视频块(内置生成器)不需要模型
      model: io || seed.role === 'video' || seed.role === 'image' ? '' : seed.model || lastModelRef.current || defaultModelRef,
      // 任务指令是隐藏的 system/project context，和正文输入分开保存。
      instructions: seed.instructions ?? '',
      // 模板/旧数据仍可能把正文放在 instr；standaloneInput 会在 input 为空时兼容回落。
      instr: seed.instr ?? '',
      input: '',
      reads: [],
      writes: [],
      role: seed.role,
    }
    if (node.role === 'video') Object.assign(node, videoNodeDefaults(node, videoModels))
    posRef.current.set(node.id, { x, y })
    setNodes((prev) => [...prev, node])
    setSelected(node.id)
    setSelectedEdge(null)
    if (seed.role === 'image') {
      showToast(`已添加「${seed.title}」图片块,打开任务编辑器上传/选择图片`)
      setSettingsOpen(true)
    } else if (seed.role === 'video') {
      showToast(`已添加「${seed.title}」块，请连接上游任务或填写输入`)
    } else {
      showToast(io ? `已添加「${seed.title}」直通块,单击可粘贴/查看内容` : `已添加节点「${seed.title}」，请连接上游任务或填写输入`)
    }
  }

  function addNode(seed: NodeSeed) {
    const wrap = wrapElRef.current
    const cx = wrap ? Math.round((-panRef.current.x + wrap.clientWidth / 2) / zoomRef.current) - 102 : 400
    const cy = wrap ? Math.round((-panRef.current.y + wrap.clientHeight / 2) / zoomRef.current) - 61 : 300
    addNodeAt(seed, cx, cy)
  }

  function addCanvasNode(kind: NodeRole) { addNode(ROLE_SEEDS[kind]) }

  function openCanvasImageUpload() {
    if (!loaded || runStatus === 'running' || canvasUploadBusy.current) {
      showToast('请等待画布载入、运行或上传完成')
      return
    }
    const position = ctxMenu?.kind === 'canvas' ? ctxMenu : canvasCenterPosition()
    canvasUploadTarget.current = { workflowId: wfId, sequence: openingRef.current, worldX: position.worldX, worldY: position.worldY }
    setCtxMenu(null)
    document.getElementById('wfCanvasImages')?.click()
  }

  function onCanvasImageInput(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    const target = canvasUploadTarget.current
    canvasUploadTarget.current = null
    if (files.length && target) void uploadCanvasImages(files, target)
  }

  function onCanvasImageDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = loaded && runStatus !== 'running' && !canvasUploadBusy.current ? 'copy' : 'none'
  }

  function onCanvasImageDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.stopPropagation()
    const point = worldPointOf(event.clientX, event.clientY)
    void uploadCanvasImages(Array.from(event.dataTransfer.files), { workflowId: wfId, sequence: openingRef.current, worldX: point.x - NODE_W / 2, worldY: point.y - NODE_H / 2 })
  }

  async function uploadCanvasImages(files: File[], target: { workflowId: string; sequence: number; worldX: number; worldY: number }) {
    if (!loaded || runStatus === 'running' || canvasUploadBusy.current) { showToast('请等待画布载入、运行或上传完成'); return }
    if (target.workflowId !== viewportRef.current.workflowId || target.sequence !== openingRef.current) return
    const error = canvasMediaError(files)
    if (error) { showToast(error); return }
    canvasUploadBusy.current = true
    setCanvasImageUploading(true)
    taskImageUploadsRef.current++
    showToast('正在上传素材…')
    try {
      const assets = await uploadAssets(ATTACH_DIR, files, files.map(file => file.name), 'rename')
      if (target.workflowId !== viewportRef.current.workflowId || target.sequence !== openingRef.current) return
      const created = canvasImageNodes(uniqueAttachments(assets), target, newNodeId, new Date().toISOString())
      created.forEach(node => posRef.current.set(node.id, { x: node.x, y: node.y }))
      setNodes(previous => [...previous, ...created])
      setSelected(created[0]?.id ?? null)
      setSelectedEdge(null)
      setSettingsOpen(false)
      showToast(`已添加 ${created.length} 个素材块，可拖动左右连接点连接其他任务作为参考`)
    } catch (error) {
      if (target.workflowId === viewportRef.current.workflowId && target.sequence === openingRef.current) showToast(errMsg(error, '上传素材失败'))
    } finally {
      canvasUploadBusy.current = false
      setCanvasImageUploading(false)
      taskImageUploadsRef.current--
    }
  }

  function addBlankNode() {
    addNode(BLANK_SEED)
  }

  function updateTitle(id: string, title: string) {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, title } : n)))
  }

  /* ---------- 画布上直接重命名任务块(双击标题 / 右键菜单触发) ---------- */

  function startRenameNode(id: string) {
    setRenamingNodeId(id)
  }

  // 提交重命名;空名保持原名不变
  function commitRenameNode(id: string, title: string) {
    const t = title.trim()
    if (t) updateTitle(id, t)
    setRenamingNodeId(null)
  }

  function updateInstr(id: string, instr: string) {
    commitNodeFields(id, { instr })
  }

  function updateModel(id: string, model: string) {
    lastModelRef.current = model // 新建节点默认继承最近手选的模型
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, model } : n)))
  }

  // 视频块选择视频模型:与文本模型共用节点的 model 字段存引用,
  // 但不写入 lastModelRef,避免新建 AI 任务默认继承视频模型
  function updateVideoModelRef(id: string, model: string) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    const selectedModel = videoModels.find(item => item.ref === model)
    const capabilities = videoModes(selectedModel)
    const capability = capabilities.find(mode => mode.id === node?.video?.mode) || capabilities.find(mode => mode.id === selectedModel?.defaultMode) || capabilities[0]
    const params = capability ? changeVideoMode(node?.video ?? {}, capability) : node?.video ?? {}
    commitNodeFields(id, { model, video: fillVideoDefaults(params, selectedModel) })
  }

  // 更新视频生成参数(时长/宽高比/分辨率);全部清空时移除 video 字段
  function updateVideoParams(id: string, patch: Partial<VideoParams>) {
    const n = graphRef.current.nodes.find((n) => n.id === id)
    if (n) commitNodeFields(id, { video: fillVideoDefaults({ ...n.video, ...patch }, videoModels.find(model => model.ref === n.model)) })
  }

  function setVideoMode(id: string, modeId: string) {
    const node = graphRef.current.nodes.find((n) => n.id === id)
    const mode = videoModes(videoModels.find((m) => m.ref === node?.model)).find((m) => m.id === modeId)
    if (!node || !mode) return
    flushEditorDrafts()
    commitNodeFields(id, { video: fillVideoDefaults(changeVideoMode(node.video ?? {}, mode), videoModels.find(model => model.ref === node.model)) })
  }

  function addCanvasReference(nodeId: string, sourceId: string, frame?: 'firstFrameAssetId' | 'lastFrameAssetId') {
    if (runStatus === 'running' || referenceUploadRef.current) return false
    const graph = graphRef.current
    const source = graph.nodes.find(n => n.id === sourceId && n.role === 'image')
    const target = graph.nodes.find(n => n.id === nodeId)
    const image = source && currentImage(source)?.attachment
    if (!target || !image || nodeId === sourceId) return false
    const limits = videoReferenceLimits(videoModels.find(m => m.ref === target.model))
    if ((image.size ?? 0) > limits.bytes) { showToast(`单张图片最多 ${limits.bytes / 1024 / 1024}MB`); return false }
    if (target.role !== 'video') { addAttachments(nodeId, [image]); return true }
    const refs = collectVideoReferences(nodeId, graph.nodes, graph.edges)
    if (!refs.some(ref => ref.assetId === image.assetId) && refs.length >= limits.count) { showToast(`参考图总数最多 ${limits.count} 张`); return false }
    const attachments = (target.attachments ?? []).some(a => a.assetId === image.assetId) ? target.attachments : [...target.attachments ?? [], { ...image }]
    commitNodeFields(nodeId, { attachments, ...(frame ? { video: { ...target.video, [frame]: image.assetId } } : {}) })
    return true
  }

  function videoReferencesFor(id: string) {
    return collectVideoReferences(id, nodes, edges)
  }

  function moveVideoReference(id: string, assetId: string, direction: number) {
    const node = graphRef.current.nodes.find((n) => n.id === id)
    if (!node) return
    const attachments = [...node.attachments ?? []]
    const indexes = attachments.flatMap((a, i) => a.kind === 'img' ? [i] : [])
    const current = indexes.findIndex((i) => attachments[i].assetId === assetId)
    const target = current + direction
    if (current < 0 || target < 0 || target >= indexes.length) return
    const a = indexes[current], b = indexes[target]
    ;[attachments[a], attachments[b]] = [attachments[b], attachments[a]]
    commitNodeFields(id, { attachments })
  }

  async function uploadVideoReferences(id: string, files: File[], frame?: 'firstFrameAssetId' | 'lastFrameAssetId'): Promise<NodeAttachment[]> {
    if (!files.length) return []
    if (referenceUploadRef.current) throw new Error('参考图正在上传，请稍候。')
    const limits = videoReferenceLimits(videoModels.find(m => m.ref === graphRef.current.nodes.find(n => n.id === id)?.model))
    const error = referenceFileError(files, limits)
    if (error) throw new Error(error)
    const graph = graphRef.current
    if (collectVideoReferences(id, graph.nodes, graph.edges).length + files.length > limits.count) throw new Error(`参考图总数最多 ${limits.count} 张，请先移除多余图片。`)
    referenceUploadRef.current = true
    setReferenceUploading(true)
    const workflowId = viewportRef.current.workflowId
    try {
      const uploaded = await uploadAssets(ATTACH_DIR, files, files.map((file) => file.name), 'rename')
      if (viewportRef.current.workflowId !== workflowId) return []
      const node = graphRef.current.nodes.find((n) => n.id === id)
      if (!node) return []
      const added = uniqueAttachments(uploaded)
      const seen = new Set((node.attachments ?? []).map((a) => a.assetId))
      const attachments = [...node.attachments ?? [], ...added.filter((a) => !seen.has(a.assetId))]
      const model = videoModels.find((m) => m.ref === node.model)
      const mode = currentVideoMode(model, node.video ?? {})
      const omni = videoModes(model).find((m) => m.id === 'omni')
      const video = mode?.id === 'text' && omni ? changeVideoMode(node.video ?? {}, omni) : node.video
      commitNodeFields(id, { attachments, video: frame && added[0] ? { ...video, [frame]: added[0].assetId } : video })
      showToast('参考图已添加，保存后即可用于生成')
      return added
    } finally {
      referenceUploadRef.current = false
      setReferenceUploading(false)
    }
  }

  function deleteNode(id: string) {
    setNodes((prev) => prev.filter((n) => n.id !== id))
    setEdges((prev) => prev.filter((e) => e.from !== id && e.to !== id))
    posRef.current.delete(id)
    setSelected(null)
  }

  /* ---------- 保存 / 运行 / 停止 ---------- */

  async function doSave(silent: boolean) {
    if (!wfId) return false
    const snap = { name: wfName, nodes: flushEditorDrafts(), edges: graphRef.current.edges, groups: graphHistory.readGraph().groups }
    const saved = lastSavedRef.current
    if (!saveInFlightRef.current && saved?.name === snap.name && saved.nodes === snap.nodes && saved.edges === snap.edges && saved.groups === snap.groups) {
      if (!silent) showToast('工作流已保存')
      return true
    }
    const persist = async () => {
      const saved = lastSavedRef.current
      if (saved?.name === snap.name && saved.nodes === snap.nodes && saved.edges === snap.edges && saved.groups === snap.groups) {
        if (!silent) showToast('工作流已保存')
        return true
      }
      try {
        await saveWorkflow(wfId, { ...snap, resultEdits: resultTextEdits(snap.nodes, saved?.nodes ?? []), deletedNodeIds: (saved?.nodes ?? []).filter(node => !snap.nodes.some(current => current.id === node.id)).map(node => node.id) })
        lastSavedRef.current = snap
        setWfList((prev) => prev.map((w) => w.id === wfId ? { ...w, name: snap.name, nodeCount: snap.nodes.length } : w))
        if (!silent) showToast('工作流已保存')
        return true
      } catch (err) {
        showToast(errMsg(err, '保存失败'))
        return false
      }
    }
    setSaving(true)
    const request = (saveInFlightRef.current ?? Promise.resolve(true)).then(persist)
    saveInFlightRef.current = request
    const result = await request
    if (saveInFlightRef.current === request) { saveInFlightRef.current = null; setSaving(false) }
    return result
  }
  // 供定时器/全局监听调用的最新引用(effect 只做赋值,不触发渲染)
  const autosaveRef = useRef<{ dirty: () => boolean; save: (silent?: boolean) => void }>({ dirty: () => false, save: () => {} })
  useEffect(() => {
    graphRef.current = { nodes, edges }
    autosaveRef.current = {
      dirty: () => loaded && lastSavedRef.current !== null &&
        (editorDirtyRef.current.size > 0 || lastSavedRef.current.name !== wfName || lastSavedRef.current.nodes !== nodes || lastSavedRef.current.edges !== edges || lastSavedRef.current.groups !== groups),
      save: (silent = true) => {
        if (!saving) void doSave(silent)
      },
    }
  })

  // 自动保存:定时对比快照,有改动即静默落盘;关闭/刷新页面时若有未保存改动给出提醒
  useEffect(() => {
    const t = window.setInterval(() => {
      autosaveRef.current.save()
    }, AUTOSAVE_MS)
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (autosaveRef.current.dirty()) e.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      window.clearInterval(t)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [])

  function onSave() {
    void doSave(false)
  }

  // 轮询运行状态。wfIdArg 必须显式传入:applyDetail 恢复轮询时 state 里的 wfId 还是旧值,
  // 定时器闭包一旦捕获旧 id 会永远查错工作流。
  function startPolling(wfIdArg: string, rid: string) {
    cancelPollRef.current()
    cancelPollRef.current = pollRun(wfIdArg, rid, (dto) => {
      for (const [id, state] of Object.entries(dto.states)) {
        if (state.status === 'done' && state.generationId === `${rid}:${id}` && graphRef.current.nodes.some(n => n.id === id && n.resultCurrentId)) commitNodeFields(id, { resultCurrentId: '' })
      }
      if (dto.reset) setRunStates(dto.states)
      else if (Object.keys(dto.states).length) setRunStates((prev) => ({ ...prev, ...dto.states }))
      if (dto.reset) setLogs(dto.logs)
      else if (dto.logs.length) setLogs((prev) => [...prev, ...dto.logs])
      if (dto.memory) setMemory(dto.memory)
      void hydrateOpenOutput(dto.states)
      setRunStatus(dto.status as RunStatus)
      if (dto.status !== 'running') {
        // A text task may have planned image blocks while the run was finishing.
        // Reload only the definition so live run states and logs stay intact.
        const expected = activeRunRef.current
        void getWorkflow(wfIdArg).then((detail) => {
          if (activeRunRef.current === expected) syncWorkflowDefinition(detail)
        }).catch(() => undefined)
        showToast(dto.status === 'done' ? '本次运行已完成' : dto.status === 'failed' ? '本次运行结束:存在失败任务' : '已停止')
      }
    })
  }
  // startRunFlow 启动运行;from 非空时可仅重跑当前,或重跑当前及全部下游。
  async function startRunFlow(from: string, mode: 'downstream' | 'single' = 'downstream', preserveVideo = false) {
    if (memoryPendingRef.current) { showToast('请等待记忆池操作完成'); return }
    if (referenceUploadRef.current) { showToast('请等待参考图上传完成'); return }
    if (taskImageUploadsRef.current) { showToast('请等待粘贴图片上传完成'); return }
    if (!wfId || runStatus === 'running' || runStartPendingRef.current) return
    flushEditorDrafts()
    const check = checkWorkflow(graphRef.current.nodes, graphRef.current.edges, runStates, models, videoModels, { from, mode, preserveVideo })
    if (check.issues.length) { setRunCheck(check); return }
    setRunCheck(null)
    runStartPendingRef.current = true
    const workflowId = wfId
    let versionCreated = false
    try {
      if (preserveVideo && mode === 'single' && shouldCreateVideoVersion(graphRef.current.nodes.find((node) => node.id === from), runStates[from])) {
        const graph = graphRef.current
        const active = activeRunRef.current
        const source = graph.nodes.find((node) => node.id === from)
        const full = await ensureNodeOutputs(source && hasVideoInputOverride(source) ? [] : upstreamNodeIndex(graph.edges).get(from) ?? [])
        if (activeRunRef.current !== active) return
        if (graphRef.current.nodes !== graph.nodes || graphRef.current.edges !== graph.edges) throw new Error('画布已更改，请重新点击生成')
        const geometry = new Map(graph.nodes.map((node) => [node.id, nodeGeometry(node.id) ?? { ...node, width: NODE_W, height: NODE_H }]))
        const version = createVideoVersion(graph.nodes, graph.edges, from, newNodeId(), geometry, { ...runStates, ...full })
        if (!version) return
        graphRef.current = { nodes: version.nodes, edges: version.edges }
        posRef.current.set(version.node.id, { x: version.node.x, y: version.node.y })
        setNodes(version.nodes)
        setEdges(version.edges)
        setSelected(version.node.id)
        setSelectedEdge(null)
        from = version.node.id
        versionCreated = true
        setInstrNodeId(null)
        setInputNodeId(null)
        setMention(null)
        focusTask(from)
      }
      if (!(await doSave(true))) return
      // 保存期间切走时不再启动旧工作流，防止异步请求串入新画布。
      if (activeRunRef.current.workflowId !== workflowId) return
      const { runId: rid } = await runWorkflow(workflowId, from, mode)
      if (activeRunRef.current.workflowId !== workflowId) return
      // 同步服务端定义后，再按本次明确的执行范围初始化状态。
      try {
        const latest = await getWorkflow(workflowId)
        if (activeRunRef.current.workflowId !== workflowId) return
        syncWorkflowDefinition(latest)
      } catch {
        // 运行已启动；暂时沿用本地图并继续轮询。
      }
      activeRunRef.current = { workflowId, runId: rid }
      openingRef.current++
      const queued = initialRunStates(graphRef.current.nodes, graphRef.current.edges, runStates, from, mode)
      setRunId(rid)
      setRunStatus('running')
      setRunStates(queued)
      setLogs([])
      setDrawerTab('log')
      setDrawerOpen(true)
      if (versionCreated) {
        showToast('已在旁边新建视频版本，原视频及上下游结果保留')
      } else if (from && mode === 'single') showToast('仅运行当前任务，上下游任务保留原结果')
      startPolling(workflowId, rid)
    } catch (err) {
      showToast(errMsg(err, '启动运行失败'))
    } finally {
      runStartPendingRef.current = false
    }
  }

  function inspectRun(intent: RunIntent = { from: '', mode: 'downstream', preserveVideo: false }) {
    runCheckRefreshSequence.current++
    flushEditorDrafts()
    setRunCheck(checkWorkflow(graphRef.current.nodes, graphRef.current.edges, runStates, models, videoModels, intent))
  }
  function openRunCheck() { inspectRun() }
  function closeRunCheck() { runCheckRefreshSequence.current++; setRunCheck(null) }
  async function refreshRunCheck() {
    if (!runCheck || runCheck.refreshing) return
    const sequence = ++runCheckRefreshSequence.current
    const workflowId = wfId, intent = runCheck.intent
    flushEditorDrafts()
    setRunCheck({ ...runCheck, refreshing: true, feedback: '正在获取最新图片状态和模型配置…' })
    try {
      const [detail, nextModels, nextVideoModels] = await Promise.all([getWorkflow(workflowId), listModels(), listVideoModels()])
      if (sequence !== runCheckRefreshSequence.current || viewportRef.current.workflowId !== workflowId) return
      for (const node of detail.workflow.nodes) {
        if (node.role !== 'image') continue
        setImageGenerationState(workflowId, node.id, node.imageGeneration)
        if (node.imageGeneration?.status === 'succeeded') applyGeneratedImage(workflowId, node)
        const local = graphRef.current.nodes.find(item => item.id === node.id)
        if (local && !local.attachments?.some(item => item.kind === 'img') && node.attachments?.some(item => item.kind === 'img')) {
          commitNodeFields(node.id, { attachments: node.attachments, imageHistory: node.imageHistory, imageCurrentId: node.imageCurrentId })
        }
        if (node.imageGeneration?.status === 'running') watchGeneratedImage(node.id)
      }
      setModels(nextModels)
      setVideoModels(nextVideoModels.list)
      const result = checkWorkflow(graphRef.current.nodes, graphRef.current.edges, runStates, nextModels, nextVideoModels.list, intent)
      setRunCheck({ ...result, feedback: result.issues.length ? `已重新检查，仍有 ${result.issues.length} 项需要处理；请按下方提示定位任务。` : '已重新检查，所有问题已解决。' })
    } catch (error) {
      if (sequence === runCheckRefreshSequence.current) setRunCheck(previous => previous ? { ...previous, refreshing: false, feedback: errMsg(error, '重新检查失败，请重试') } : null)
    }
  }
  function runAfterCheck() { if (runCheck) void startRunFlow(runCheck.intent.from, runCheck.intent.mode, runCheck.intent.preserveVideo) }
  function locateRunIssue(id: string) { closeRunCheck(); setInstrNodeId(null); setInputNodeId(null); focusTask(id); void openNodeDetails(id) }

  function onRun() {
    void startRunFlow('')
  }

  // 从指定节点续跑:该节点与其下游重跑,其余复用上次输出(网络抖动失败后省 token)
  function resumeFromNode(id: string) {
    setCtxMenu(null)
    void startRunFlow(id, 'downstream')
  }

  // 输入框运行仅沿当前任务已有的数据连线执行，缺少任务 ID 时绝不回退全图。
  function runNodeBranch(id: string) {
    if (!id || !graphRef.current.nodes.some(node => node.id === id)) return
    void startRunFlow(id, 'downstream')
  }

  // 视频再次生成时创建独立版本；普通任务仍只重跑自身。
  function rerunOnlyNode(id: string) {
    if (!id || !graphRef.current.nodes.some(node => node.id === id)) return
    void startRunFlow(id, 'single', true)
  }

  function onNodeResumeClick(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    resumeFromNode(id)
  }

  // 文本卡片运行当前及已有连线下游；视频沿用单节点版本生成。
  function onNodeRunClick(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    const node = graphRef.current.nodes.find(node => node.id === id)
    if (node?.role === 'video') rerunOnlyNode(id)
    else runNodeBranch(id)
  }

  function ctxResume() {
    if (ctxMenu?.nodeId) resumeFromNode(ctxMenu.nodeId)
    setCtxMenu(null)
  }

  /* ---------- 产出落地 / 记忆池编辑 / 运行历史 ---------- */

  // 把节点输出存为工作区文件(工作区「工作流产出」目录,穹智堂编辑器可直接打开)
  async function saveOutputToWorkspace(id: string) {
    const node = nodes.find((n) => n.id === id)
    const text = await loadNodeOutput(id)
    if (!node || !text) return
    const path = `工作流产出/${sanitizeName(wfName)}-${sanitizeName(node.title)}.md`
    try {
      await createEntry('工作流产出', true).catch(() => undefined) // 目录已存在则忽略
      await createEntry(path, false).catch(() => undefined) // 文件已存在则覆盖内容
      await saveFile(path, text)
      showToast(`已存入工作区「${path}」`)
    } catch (err) {
      showToast(errMsg(err, '保存到工作区失败'))
    }
  }

  // 把节点输出作为文档存入资产库「工作流产出」目录
  async function saveOutputToAsset(id: string) {
    const node = nodes.find((n) => n.id === id)
    const text = await loadNodeOutput(id)
    if (!node || !text) return
    const name = `${sanitizeName(wfName)}-${sanitizeName(node.title)}.md`
    try {
      await uploadAssets('工作流产出', [new File([text], name, { type: 'text/markdown' })], [name])
      showToast(`已存入资产库「工作流产出/${name}」`)
    } catch (err) {
      showToast(errMsg(err, '存入资产库失败'))
    }
  }

  // 记忆池手动编辑:填表单(键/值)保存即写入持久记忆,运行时作为初始记忆被读取
  function cancelMemoryEdit() {
    setMemKey('')
    setMemValue('')
    setMemoryFormOpen(false)
    setMemoryEditing(false)
    setMemoryError('')
  }

  function newMemoryEntry() {
    cancelMemoryEdit()
    setMemoryFormOpen(true)
  }

  function editMemoryEntry(key: string) {
    const m = memory.find((x) => x.key === key)
    setMemKey(key)
    setMemValue(m?.value ?? '')
    setMemoryEditing(true)
    setMemoryFormOpen(true)
    setMemoryError('')
  }

  // 串行提交并隔离工作流切换后的旧响应；运行中不写持久记忆，避免被运行快照覆盖。
  async function updateMemoryPool(request: (id: string) => Promise<MemoryEntry[]>, message: string, closeForm = false) {
    if (!wfId || !loaded || runStatus === 'running' || runStartPendingRef.current || memoryPendingRef.current) return
    const workflowId = wfId
    const requestId = ++memoryRequestRef.current
    memoryPendingRef.current = true
    setMemoryBusy(true)
    setMemoryError('')
    try {
      const entries = await request(workflowId)
      if (requestId !== memoryRequestRef.current || workflowId !== activeRunRef.current.workflowId) return
      setMemory(entries)
      if (closeForm) cancelMemoryEdit()
      showToast(message)
    } catch (err) {
      if (requestId === memoryRequestRef.current && workflowId === activeRunRef.current.workflowId) setMemoryError(errMsg(err, '记忆池操作失败'))
    } finally {
      if (requestId === memoryRequestRef.current) {
        memoryPendingRef.current = false
        setMemoryBusy(false)
      }
    }
  }

  function submitMemoryEntry(event: ReactFormEvent<HTMLFormElement>) {
    event.preventDefault()
    void saveMemoryEntry()
  }

  function onMemoryPanelKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    // 侧栏内的删除、撤销和 Esc 不传给画布快捷键。
    event.stopPropagation()
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      if (memoryFormOpen) void saveMemoryEntry()
    } else if (event.key === 'Escape' && memoryFormOpen && !memoryPendingRef.current) {
      cancelMemoryEdit()
    } else if (event.key === 'Escape' && !memoryFormOpen) {
      setSidebarOpen(false)
      event.currentTarget.querySelector<HTMLButtonElement>('[aria-controls="workflow-memory-panel"]')?.focus({ preventScroll: true })
    }
  }

  async function saveMemoryEntry() {
    const key = memKey.trim()
    if (!key) {
      setMemoryError('请填写记忆键名')
      return
    }
    await updateMemoryPool((id) => upsertWorkflowMemory(id, key, memValue), `已写入记忆「${key}」,下次运行作为初始记忆`, true)
  }

  async function removeMemoryEntry(key: string) {
    await updateMemoryPool((id) => deleteWorkflowMemory(id, key), `已删除记忆「${key}」`, memoryEditing && memKey === key)
  }

  function refreshMemoryPool() {
    void updateMemoryPool(async (id) => (await getWorkflow(id)).memory, '记忆池已刷新')
  }

  // 抽屉标签切换:进历史标签时拉取运行历史
  function onDrawerTabClick(tab: DrawerTab) {
    setDrawerTab(tab)
    if (tab === 'history') void loadRunHistory()
  }

  function refreshRunHistory() { void loadRunHistory() }

  async function loadRunHistory(workflowId = wfId) {
    if (!workflowId) return
    const request = ++historyRequestRef.current
    setHistoryLoading(true)
    setHistoryError('')
    try {
      const list = await fetchRunHistory(workflowId)
      if (request !== historyRequestRef.current || workflowId !== activeRunRef.current.workflowId) return
      setHistory(list)
    } catch (err) {
      if (request === historyRequestRef.current && workflowId === activeRunRef.current.workflowId) setHistoryError(errMsg(err, '读取运行历史失败'))
    } finally {
      if (request === historyRequestRef.current) setHistoryLoading(false)
    }
  }

  // 查看某次历史运行:把它的节点状态与日志载入画布(运行中不可切换)
  async function viewHistoryRun(i: number) {
    const summary = history[i]
    if (!summary || runStatus === 'running' || historyOpeningId) return
    const expected = activeRunRef.current
    setHistoryOpeningId(summary.id)
    let run
    try { run = await fetchHistoryRun(wfId, summary.id) } catch (err) {
      if (expected === activeRunRef.current) showToast(errMsg(err, '读取历史失败'))
      return
    } finally {
      setHistoryOpeningId((current) => current === summary.id ? '' : current)
    }
    if (expected !== activeRunRef.current) return
    activeRunRef.current = { workflowId: wfId, runId: run.id }
    openingRef.current++
    setRunId(run.id)
    setRunStates(run.states)
    setLogs(run.logs)
    setRunStatus(run.status === 'running' ? 'idle' : (run.status as RunStatus))
    setDrawerTab('log')
    showToast('已载入该次运行的节点状态与日志')
  }

  async function copyLogs() {
    const text = logs.map((l) => `[${l.time}] [${l.level}] ${l.message}`).join('\n')
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      showToast('日志已复制到剪贴板')
    } catch {
      showToast('复制失败,请手动选择复制')
    }
  }

  async function onStop() {
    if (!wfId || !runId) return
    try {
      await stopRun(wfId, runId)
    } catch (err) {
      showToast(errMsg(err, '停止失败'))
    }
  }

  /* ---------- 派生视图数据 ---------- */

  const modelNames = useMemo(() => new Map(models.map((m) => [m.ref, m.name])), [models])
  const videoModelNames = useMemo(() => new Map(videoModels.map((m) => [m.ref, m.name])), [videoModels])
  function adoptNodeResult(id: string, item: NodeResult) {
    if (runStatus === 'running') return
    flushEditorDrafts()
    const node = graphRef.current.nodes.find(n => n.id === id)
    if (!node) return
    commitNodeFields(id, resultAdoption(node, item))
    if (item.state) setRunStates(previous => ({ ...previous, [id]: item.state! }))
    showToast('已采用此结果，提示词与生成参数已恢复')
  }
  function addResultToCanvas(id: string, item: NodeResult) {
    if (runStatus === 'running' || !item.assetId) return
    const source = graphRef.current.nodes.find(n => n.id === id)
    if (!source) return
    const kind = item.mime?.startsWith('video/') ? 'video' : item.mime?.startsWith('audio/') ? 'audio' : 'img'
    let y = source.y
    const x = source.x + 360
    while (graphRef.current.nodes.some(n => Math.abs(n.x - x) < 300 && Math.abs(n.y - y) < 220)) y += 260
    const created = canvasImageNodes([{ assetId: item.assetId, name: `${source.title} · 结果`, kind, mime: item.mime }], { worldX: x, worldY: y }, newNodeId, new Date().toISOString())
    created.forEach(n => posRef.current.set(n.id, { x: n.x, y: n.y }))
    setNodes(previous => [...previous, ...created])
    showToast('已添加到画布，可连接其他任务作为参考')
  }
  const resultHistory = useNodeResults(wfId, nodes, edges, runId, runStates, runStatus, { adopt: adoptNodeResult, add: addResultToCanvas })
  const baseNodeViews = useMemo(() => buildNodeViews({ nodes, nodeById, upstreamIdsByNode, runStates, runStatus, selected, multiSelected, settingsOpen, instrNodeId, inputNodeId, renamingNodeId, modelNames, videoModelNames, imageSizes, edges }), [nodes, nodeById, upstreamIdsByNode, runStates, runStatus, selected, multiSelected, settingsOpen, instrNodeId, inputNodeId, renamingNodeId, modelNames, videoModelNames, imageSizes, edges])
  const nodeViews = useMemo(() => baseNodeViews.map(node => ({...node,resultCount:resultHistory.ready || node.role === 'image' ? (resultHistory.results.get(node.id)?.length ?? 0) : undefined})), [baseNodeViews,resultHistory.results,resultHistory.ready])
  const canvasGroups = useMemo(() => groupViews(groups, nodeViews), [groups, nodeViews])
  const foldedNodes = useMemo(() => collapsedGroupIndex(canvasGroups), [canvasGroups])
  const canvasNodeViews = useMemo(() => nodeViews.filter(node => !foldedNodes.has(node.id)), [nodeViews, foldedNodes])
  const nodeViewById = useMemo(() => new Map(nodeViews.map((node) => [node.id, node])), [nodeViews])
  // 拖拽坐标读实时 ref，宽高读当前派生视图；二者均为未缩放的画布单位。
  const nodeGeometry = useStableEvent((id: string) => {
    const pos = posRef.current.get(id)
    const view = nodeViewById.get(id)
    return pos ? { ...pos, width: view?.width ?? NODE_W, height: view?.height ?? NODE_H, inputPorts: view?.inputPorts, outputPorts: view?.outputPorts } : undefined
  })

  const displayedGeometry = useStableEvent((id: string) => {
    const group = graphHistory.readGraph().groups.find(item => item.collapsed && item.nodeIds.includes(id))
    return group ? groupViews([group], group.nodeIds.flatMap(nodeId => { const box = nodeGeometry(nodeId); return box ? [{ id: nodeId, ...box }] : [] }))[0] : nodeGeometry(id)
  })

  const historyViews = useMemo(() => buildRunHistoryViews(history, runId), [history, runId])

  // 资产库选择器的展示数据(缩略图地址在这里拼好,组件不碰网络层)
  const pickerViews = pickerItems.map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    dir: a.dir,
    thumb: a.kind === 'img' ? assetRawUrl(a.id) : '',
    selected: pickerSel.has(a.id),
  }))

  const edgeViews: EdgeView[] = useMemo(() => edges.map((e) => {
    const groupA = foldedNodes.get(e.from), groupB = foldedNodes.get(e.to)
    const a = groupA ?? nodeViewById.get(e.from)
    const b = groupB ?? nodeViewById.get(e.to)
    const fromSt = runStates[e.from]?.status
    const toSt = runStates[e.to]?.status
    let kind: EdgeView['kind'] = ''
    if (toSt === 'running') kind = 'active'
    else if (fromSt === 'done' && (toSt === 'done' || toSt === 'running')) kind = 'done'
    return { hidden: !!groupA && groupA.id === groupB?.id, d: edgePath(a, b, e.fromPort, e.toPort, e.fromSide, e.toSide), kind, version: e.kind === 'version', selected: selectedEdge === e, bounds: edgeBounds(a, b, e.fromPort, e.toPort, e.fromSide, e.toSide) }
  }), [edges, nodeViewById, foldedNodes, runStates, selectedEdge])

  const doneCount = nodes.filter((n) => runStates[n.id]?.status === 'done').length
  const wfStateText =
    runStatus === 'running'
      ? `运行中 · ${doneCount}/${nodes.length}`
      : runStatus === 'done'
        ? doneCount === nodes.length ? `已完成 · 全部 ${nodes.length} 个任务` : `本次运行已完成 · 全图 ${doneCount}/${nodes.length} 个任务完成`
        : runStatus === 'failed'
          ? '上次运行有失败任务'
          : runStatus === 'stopped'
            ? '已停止'
            : `就绪 · ${nodes.length} 个任务`

  const aiNode = aiDialog?.nodeId ? (nodes.find((n) => n.id === aiDialog.nodeId) ?? null) : null
  const aiModel = models.find((model) => model.ref === aiDialog?.model)

  const instrNode = instrNodeId ? (nodes.find((n) => n.id === instrNodeId) ?? null) : null
  const inputNode = inputNodeId ? (nodes.find((n) => n.id === inputNodeId) ?? null) : null
  const instrNodeView = instrNode ? (nodeViews.find((view) => view.id === instrNode.id) ?? null) : null
  const inputNodeView = inputNode ? (nodeViews.find((view) => view.id === inputNode.id) ?? null) : null
  const settingsNodeView = settingsOpen && selected ? (nodeViews.find((view) => view.id === selected) ?? null) : null
  const contextNodeView = nodeViews.find((node) => node.id === ctxMenu?.nodeId)
  const videoModelDialog = videoModelDialogOptions(videoModels, nodes, videoModelTarget
    ? videoModelTarget.workflowId === wfId ? videoModelTarget.nodeId : ''
    : videoModelBindingNodeId)

  // 附件的展示数据:图片附件带缩略图地址,弹窗里直接以小图卡片呈现(组件不碰网络层)
  const toAttachViews = (n: FlowNode | null) =>
    (n?.attachments ?? []).map((a) => ({
      assetId: a.assetId,
      name: a.name,
      kind: a.kind,
      thumb: a.kind === 'img' ? assetRawUrl(a.assetId) : '',
    }))
  const instrAttachViews = toAttachViews(instrNode)
  const inputAttachViews = toAttachViews(inputNode)

  // @ 提及菜单的展示数据(图片带缩略图,上游图片带来源标注);无匹配时菜单不显示
  const mentionItems = mentionAttachments().map((a) => ({
    assetId: a.assetId,
    name: a.name,
    kind: a.kind,
    thumb: a.thumb,
    source: a.token ? a.source : '',
  }))
  const mentionOpenFor = mention && mentionItems.length > 0 ? mention.target : null
  const mentionActive = Math.min(mention?.active ?? 0, Math.max(mentionItems.length - 1, 0))

  return {
    flushEditorDrafts,
    inputSourceView,
    sourceRestoring,
    openInputSources,
    closeInputSources,
    locateInputSource,
    restoreSourceInput,
    comparisonNodeId,
    compareVideos,
    openVideoComparison,
    closeVideoComparison,
    adoptVideo,
    comparisonStates: runStates,
    comparisonEdges: edges,
    hasVideoNodes: nodes.some(node => node.role === 'video'),
    runCheck,
    openRunCheck,
    closeRunCheck,
    refreshRunCheck,
    runAfterCheck,
    locateRunIssue,
    // 顶栏
    wfId,
    wfName,
    setWfName,
    wfStateText,
    runStatus,
    saving,
    onSave,
    arrangeNodes,
    onRun,
    onStop,
    // 任务指令(节点级)
    instrNode,
    instrNodeView,
    openInstrDialog,
    closeInstrDialog,
    onInstrOverlayClick,
    updateInstructions,
    // 节点附件与资产库选择器
    instrAttachViews,
    inputAttachViews,
    insertAttachRef,
    insertUpstreamRef,
    removeAttachment,
    mentionOpenFor,
    mentionItems,
    mentionActive,
    setMentionMenuEl,
    setInstrEditorEl,
    resultTextSources,
    updateResultText,
    saveResultText: () => doSave(true),
    setInputEditorEl,
    onInstrEditorInput,
    onInputEditorInput,
    onRefEditorPaste,
	onRefEditorDrop,
    onRefHover,
    onRefHoverEnd,
    setRefPreviewEl,
    onMentionKeyDown,
    onMentionHover,
    pickMention,
    pickAttachFiles,
    pickAttachFilesFor,
    uploadTaskImages,
    uploadImageFiles,
    imageEdges: edges,
    imageEditorNode: settingsNodeView?.role === 'image' && !settingsNodeView.imageDisplayOnly ? nodes.find(node => node.id === settingsNodeView.id) : undefined,
    imageHistoryOpen,
    toggleImageHistory,
    closeImageHistory,
    onNodeImageAction,
    onNodeImageHistory,
    resultHistory,
    updateImageConfig,
    updateImageModel,
    applyGeneratedImage,
    setImageGenerationState,
    watchGeneratedImage,
    saveImageDraft: () => doSave(true),
    selectImageVersion,
    addImageReferences,
    previewImage,
    openAssetPickerFor,
    onAttachFilesInput,
    pickerOpen,
    pickerDirs,
    pickerDir,
    pickerQ,
    pickerViews,
    pickerLoading,
    pickerSelCount: pickerSel.size,
    openAssetPicker,
    closeAssetPicker,
    confirmAssetPicker,
    confirmPickerItemNow,
    onPickerOverlayClick,
    onPickerDirChange,
    onPickerQChange,
    togglePickerItem,
    // 画布
    loaded,
    nodeViews,
    canvasNodeViews,
    canvasGroups,
    groups,
    selectionCount: multiSelected.size || (selected ? 1 : 0),
    createGroup,
    renameGroup,
    toggleGroup,
    dissolveGroup,
    onGroupMouseDown,
    navigateCanvas,
    canUndo: graphHistory.canUndo,
    canRedo: graphHistory.canRedo,
    undoEdit,
    redoEdit,
    edgeViews,
    connecting,
    zoomPct,
    zoomIn,
    zoomOut,
    zoomReset,
    setWrapEl,
    setWorldEl,
    setGhostEl,
    setAlignmentEl,
    setMarqueeEl,
    nodeElRef,
    onImageSize,
    edgeElRef,
    onCanvasMouseDown,
    onNodeMouseDown,
    onPortMouseDown,
    onPortContextMenu,
    onEdgeClick,
    onEdgeContextMenu,
    onCanvasContextMenu,
    onNodeContextMenu,
    onNodeSettingsClick,
    onNodeDeleteClick,
    onNodeDoubleClick,
    updateInput,
    restoreVideoInput,
    resetNodeInput,
    updateWrites,
    updateReads,
    renameNodePort,
    setNodePortSide,
    removeNodePort,
    // 输入内容弹窗
    inputNode,
    inputNodeView,
    closeInputDialog,
    onInputOverlayClick,
    confirmInput,
    // 右键菜单
    ctxMenu,
    setCtxMenuEl,
    onMenuKeyDown,
    ctxCanResume: Object.keys(runStates).length > 0 && runStatus !== 'running',
    ctxCanRun: runStatus !== 'running',
    ctxCanViewMedia: nodeViews.some((node) => node.id === ctxMenu?.nodeId && node.mediaItems.length > 0),
    ctxVideoRunLabel: contextNodeView ? videoGenerationState(contextNodeView).generationLabel : '生成视频',
    ctxViewMedia,
    ctxRunNode,
    mediaPreviewNode: nodeViews.find((node) => node.id === mediaPreviewNodeId) ?? null,
    closeMediaPreview,
    editPreviewedMedia,
    ctxAddTemplate,
    ctxUseTemplate,
    ctxDeleteTemplate,
    ctxAddBlank,
    addCanvasNode,
    ctxSaveTemplate,
    openCanvasImageUpload,
    onCanvasImageInput,
    onCanvasImageDragOver,
    onCanvasImageDrop,
    canvasImageUploading,
    ctxOpenAiPolish,
    ctxOpenAiCreateNodes,
    ctxDownloadImage,
    ctxEditNode,
    confirmVideoEditor,
    ctxDuplicate,
    ctxDelete,
    ctxDeletePort,
    ctxDeleteEdge,
    // 弹窗遮罩
    onOverlayMouseDown,
    openAiPolishFor,
    openAiCreateNodesFor,
    // 模型管理
    models,
    modelDlgOpen,
    openModelDialog,
    closeModelDialog,
    onModelDialogKeyDown,
    onModelOverlayClick,
    modelForm,
    setModelFormField,
    startEditModel,
    resetModelForm,
    submitModelForm,
    deleteUserModel,
    // 视频模型管理
    videoModels,
    referenceUploading,
    uploadVideoReferences,
    videoReferencesFor,
    addCanvasReference,
    moveVideoReference,
    setVideoMode,
    videoModelTargetId: videoModelTarget?.nodeId ?? '',
    videoModelDialog,
    setVideoModelBindingNodeId,
    useExistingVideoModel,
    videoModelFormOpen,
    startAddVideoModel,
    videoModelSaving,
    openVideoModelDialog,
    videoProtocols,
    videoModelForm,
    setVideoModelFormField,
    startEditVideoModel,
    resetVideoModelForm,
    submitVideoModelForm,
    deleteUserVideoModel,
    // AI 提示框
    aiDialog,
    aiModelAvailable: !!aiModel,
    aiModelNotice: assistModelNotice(aiModel),
    aiSelectModel,
    aiChangePrompt,
    aiNode,
    aiNodeInput: aiNode ? standaloneInput(aiNode) : '',
    aiPrompt,
    aiSubmit,
    aiApply,
    aiClose,
    onAiOverlayClick,
    // 节点库
    templates,
    addNode,
    addBlankNode,
    deleteTemplateById,
    focusTask,
    onLibraryContextMenu,
    onLibraryNodeContextMenu,
    onTemplateContextMenu,
    saveNodeAsTemplate,
    // 节点编辑
    updateTitle,
    startRenameNode,
    commitRenameNode,
    ctxRename,
    updateInstr,
    updateModel,
    updateVideoModelRef,
    updateVideoParams,
    settingsNodeView,
    settingsModelChoices: taskModelSelectOptions(models, settingsNodeView?.modelRef ?? ''),
    closeNodeSettings,
    onSettingsOverlayClick,
    outputExpanded,
    toggleOutputExpanded,
    copyNodeOutput,
    // 面板显隐与拖拽调整
    sidebarOpen,
    toggleSidebar,
    drawerVisible,
    toggleDrawerVisible,
    setSidebarEl: sidebarResize.setPanelEl,
    setDrawerEl,
    onSidebarResizeStart: sidebarResize.onResizeStart,
    onDrawerResizeStart,
    // 多工作流管理
    wfList,
    workflowChoices: workflowSelectOptions(wfList),
    onWfSelect,
    delArmed,
    deleteWorkflowClick,
    onCancelDeleteWorkflow,
    onDeleteActionsKeyDown,
    // 续跑与产出落地
    resumeFromNode,
    rerunOnlyNode,
    runNodeBranch,
    onNodeRunClick,
    onNodeResumeClick,
    ctxResume,
    saveOutputToWorkspace,
    saveOutputToAsset,
    // 记忆池编辑与运行历史
    nodes,
    memoryFormOpen,
    memoryEditing,
    memoryBusy,
    memoryError,
    newMemoryEntry,
    cancelMemoryEdit,
    submitMemoryEntry,
    onMemoryPanelKeyDown,
    refreshMemoryPool,
    memKey,
    memValue,
    setMemKey,
    setMemValue,
    saveMemoryEntry,
    editMemoryEntry,
    removeMemoryEntry,
    onDrawerTabClick,
    historyViews,
    historyLoading,
    historyError,
    historyOpeningId,
    refreshRunHistory,
    viewHistoryRun,
    copyLogs,
    // 提示词引用编辑器
    setPromptEditorEl,
    onPromptEditorInput,
    stripInputBlankLines,
    formatInputSentences,
    preserveInputSelection,
    // 抽屉
    drawerTab,
    setDrawerTab,
    drawerOpen,
    setDrawerOpen,
    logs,
    memory,
    // 提示
    toast,
  }
}
