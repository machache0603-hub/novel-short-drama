import { TASK_STATE_PREVIEW, taskStatePreviewViews } from './taskStatePreview'
import { summarizeCanvas } from './agent/canvasContext'
import { executeCanvasRead } from './agent/canvasTools'
import { createCanvasCommandBus, type CanvasCommand, type CommandHost } from './agent/canvasCommandBus'
import { highlightCanvasNodes } from './agent/canvasHighlight'
import { freeCanvasRegion, type ScreenRect } from './agent/canvasFreeRegion'
import { validateCanvasParameters } from './agent/canvasParameters'
import { listImageModels } from '../../../api/workflow'
import type { AgentRegistration } from '../../../components/Agent/logic/types'
import { useCanvasImageRatios } from './useCanvasImageRatios'
import { resumeCanvasVideo, retryCanvasVideo } from '../../../api/canvasVideo'
import { isCanvasReviewFailure } from './canvasFailure'
import { useCanvasRetryChoice } from './useCanvasRetryChoice'
import { isCanvasVideoModel, isCanvasVideoRun, canvasVideoPaused } from './videoExecutionAdapters'
import { useAssetPicker } from './useAssetPicker'
import { useTaskDefaults } from './useTaskDefaults'
import { applyImageTaskPreset, applyTaskDefaults, clearImageTaskPrompt, imageTaskPresets } from './taskDefaults'
import type { TaskDefaults } from '../../../api/taskDefaults'
import { lastCanvas, rememberCanvas, rememberedCanvas } from './canvasHistory'
import { getCanvasSnapshot } from '../../../api/canvasSnapshot'
import { createTaskModelPreferences, newTaskModel, newTaskSettings, taskModelKind } from './taskModelPreferences'
import { imagePromptTitle, imageTaskTitle } from './imageTaskTitle'
import { currentResultStates, currentTextResult, editResultText, resultTextEdits } from './resultTextEditing'
import { formatTaskInput } from './formatTaskInput'
import { collectImageReferences, imageReferencePrompt } from './imageReferences'
import { mentionReferencePatch } from './mentionReferencePatch'
import { prepareReferenceMatch, applyReferenceMatch, type ReferenceMatchPlan } from './referenceMatch'
import { disconnectReferenceSource } from './disconnectReference'
import { IMAGE_ACTION_PROMPTS, IMAGE_ACTIONS, IMAGE_PRESETS } from './imageNodeActions'
import { resultAdoption, selectedResultState } from './nodeResultSelection'
import type { NodeResult } from './nodeResults'
import { controlImageGeneration as controlImageGenerationRequest, fetchImageResult, fetchImageStates, getNodeImageSubmission, submitNodeImage, type ApiImageSubmission, type ApiWfNode } from '../../../api/workflow'
import { createImageStateReader } from './imageStateReader'
import { independentImageInput, imageSubmissionRequest, type IndependentImageInput } from './independentImageInput'
import { createImageGenerationRequestGate } from './imageGenerationControl'
import { canvasImageNodes } from './canvasImages'
import { useCanvasUploads, type CanvasUploadTarget } from './useCanvasUploads'
import { useImageMerge } from './useImageMerge'
import type { ImageMergePlan } from './imageMerge'
import { imageNodeName, imageNodeReference, imageNodeToken } from './imageNaming'
import { uploadedAttachmentNames } from './uploadedAttachmentNames'
import { useWorkflowVideoRuns } from './useWorkflowVideoRuns'
import { createVideoInputIndex, independentVideoInput, checkIndependentVideo, videoSubmissionRequest, type IndependentVideoInput } from './independentVideoInput'
import { createImageSubmissionJournal, createVideoSubmissionJournal, definiteVideoSubmissionRejection, VideoSubmissionPendingError } from './videoSubmissionJournal'
import { resolvePreviousVideoSubmission, VIDEO_SUBMISSION_REVIEW_MESSAGE } from './videoSubmissionResolution'
import { acknowledgeVideoInput, applySavedNodeRevisions, cleanAfterAcknowledge, mergeCanvasSavedBaseline, mergeSavedNodeRevisions, queuedSaveNodeVersions, savedNodeVersions } from './nodeSaveRevisions'
import { detailRunStates, mergeVideoResults, singleVideoLastRun, videoRunSnapshots, videoRunStates } from './videoRunViews'
import { useCanvasSaveFeedback } from './useCanvasSaveFeedback'
import { createCanvasSaveSession, sameCanvasSaveSnapshot, type CanvasSaveSnapshot } from './canvasSaveSession'
import { saveCanvasWithImageRecovery } from './canvasImageSave'
import { imageSaveIssueHint, mergeSavedImageSelections } from './imageSelectionRepair'
import { useCanvasLeaveGuard } from './useCanvasLeaveGuard'
import { useCanvasBatch } from './useCanvasBatch'
import type { VideoBatch } from '../../../api/videoBatch'
import { batchNodeViews, batchOccupiesCanvas, batchFailureStates, batchActiveNodeIds } from './canvasBatchProgress'
import { deleteConfirmSummary, runningDeleteTitles, type DeleteConfirmState } from './deleteRunning'
import type { DragEvent, ChangeEvent } from 'react'
import { nearbyCanvasDropTarget, canvasSide, connectCanvasNodes, edgeTouchesSide, type CanvasDrop } from './canvasConnections'
import { fillVideoDefaults, videoNodeDefaults } from './videoDefaults'
// storyboard-flow 页面主 hook:集中管理工作流定义、画布交互、运行轮询与弹层状态。
// 画布的几何写入(节点位移、世界变换、拖拽中的连线重绘)全部走回调式 ref + 命令式 DOM,
// 不经过 React 渲染,以满足本项目的 React Compiler lint 约束并保证拖拽流畅。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { appendImage, currentImage, generatedImagePatch, imageFileError, imageReferenceSizeError, imageReferenceError } from './imageTask'
import { imageReferenceLimits, imageReferenceUploadBatches } from './imageReferenceLimits'
import { pollRun } from './runPolling'
import { ApiError } from '../../../api/http'
import { imageRunActive, nodeRunActive, runActivityReason, type RunActivityNode } from './runAvailability'
import { useNodeResults } from './useNodeResults'
import { useCanvasDownloads } from './useCanvasDownloads'
import { taskMediaSaveTarget, type CanvasSaveTarget } from './canvasSaveFile'
import { assistModelNotice, preferredAssistModel } from './assistModels'
import { H3_PROTOCOL, patchVideoModelForm, selectableVideoModels, selectableVideoProtocols, videoModelDialogOptions, videoModelFormError } from './videoModels'
import { taskModelSelectOptions, workflowSelectOptions } from './flowSelect'
import { changeVideoMode, collectVideoReferences, currentVideoMode, referenceFileError, videoReferenceLimits, videoModes } from './videoModes'
import { canvasVideoFileError, canvasVideoMediaError, canvasVideoReferenceMode } from './canvasVideoReferences'
import { composerMedia } from './composerMedia'
import { inputSources, type InputSourceView } from './inputSources'
import { preferVideo, videoFamilies } from './videoComparison'
import { checkWorkflow, type RunCheck } from './runPreflight'
import { executionNodeIds, initialRunStates } from './runScope'
import { arrangedCanvasViewport, fitCanvasViewport, MAX_CANVAS_ZOOM, MIN_CANVAS_ZOOM, readViewport, restoreViewport, snapshotViewport, writeViewport, type SavedCanvasViewport } from './canvasViewport'
import { classifyImages, IMAGE_CATEGORY_CHOICES, selectedImages, selectionImageCategory, type CanvasSelectionTools, type ImageCategoryChoice } from './canvasClassification'
import { applyImageSubjects, subjectSuggestions, type ImageSubjectPatch } from './imageSubjects'
import { useFrameQueue } from './useFrameQueue'
import { useCanvasPanAnimation } from './useCanvasPanAnimation'
import { useCanvasPainting } from './useCanvasPainting'
import { useStableEvent } from './useStableEvent'
import type { EdgeActionEvent } from './useEdgeLine'
import { buildNodeViews, assembleAutomaticInput, assembleEffectiveInput, withVideoSubmissionFeedback } from './nodeViews'
import { createCanvasSearchSource } from './canvasSearchSource'
import { loadCanvasSearchIndex } from './canvasSearchDetails'
import { canEditConnectedText, hasTextUpstream, editableInputPatch, hasVideoInputOverride, inputPatch, standaloneInput } from './taskInput'
import { usePointerDrag } from '../../../hooks/usePointerDrag'
import { alignNode } from './nodeAlignment'
import { useAlignmentGuides } from './useAlignmentGuides'
import { applyNodePositions } from './workflowLayout'
import { layoutWorkflowByCategory } from './workflowCategoryLayout'
import { canvasFitBoxes, canvasNodeBoxes, routeCanvasEdges } from './canvasEdgeRouting'
import { selectNodesInRect, toggleCtrlSelection, translateSelectedNodes } from './canvasSelection'
import { useSelectionOutline } from './useSelectionOutline'
import { useWorkflowGraph } from './useWorkflowGraph'
import { canvasHistoryShortcut, type EditSelection } from './editHistory'
import { isAdminView } from '../../../utils/adminView'
import { trashWorkflow } from '../../../api/workflow'
import { videoTaskPaused } from './videoGenerationProgress'
import { collapsedGroupIndex, groupViews } from './workflowGroups'
import { contextMenuAnchor, keepTextContextMenu, stopContextMenu, useFlowContextMenu } from './useFlowContextMenu'
import { isMediaRole, nodeClickTarget, videoGenerationState } from './nodeMedia'
import { nodePorts, PORT_SIDES, upstreamNodeIndex, withoutPortEdges } from './nodePorts'
import type {
  ChangeEvent as ReactChangeEvent,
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
  refreshReferenceChips,
  selectMentionRange,
} from './refInput'
import { assetPreviewUrl, uploadAssets } from '../../../api/asset'
import { listCharacters } from '../../../api/preset'
import type { ApiCharacter } from '../../../api/preset'
import type { ApiAsset } from '../../../api/asset'
import {
  assistWorkflow,
  createModel,
  createTemplate,
  createVideoModel,
  createWorkflow,
  deleteModel,
  deleteTemplate,
  deleteVideoModel,
  fetchRunOutputs,
  fetchNodeResult,
  fetchVideoNodeResult,
  fetchVideoRuns,
  getNodeVideoSubmission,
  getWorkflow,
  listModels,
  listTemplates,
  listVideoModels,
  listWorkflows,
  runWorkflow,
  retryBrowserVideo,
  saveWorkflow,
  submitNodeVideo,
  resolveNodeVideoSubmission,
  stopRun,
  updateModel as apiUpdateModel,
  updateVideoModel as apiUpdateVideoModel,
} from '../../../api/workflow'
import type { ApiImageModel, ApiModel, ApiTemplate, ApiVideoModel, ApiVideoSubmission, ApiWfListItem, ApiWorkflowDetail } from '../../../api/workflow'
import { NODE_H, NODE_W, edgePath, edgePathTo, nodeCenter, type Size } from './graph'
import { BLANK_SEED, DEFAULT_WORKFLOW_NAME, ROLE_SEEDS } from './library'
import type { NodeSeed } from './library'
import type {
  AiDialogState,
  EdgeView,
  FlowEdge,
  FlowGroup,
  FlowNode,
  NodeAttachment,
  NodeRole,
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

function attachmentOf(a: ApiAsset): NodeAttachment {
  return { assetId: a.id, name: a.name, kind: a.kind, mime: a.mime, size: a.size }
}

function uniqueAttachments(assets: ApiAsset[]): NodeAttachment[] {
  return [...new Map(assets.map((asset) => [asset.id, attachmentOf(asset)])).values()]
}


const AUTOSAVE_MS = 4000 // 自动保存的快照对比间隔

// 引用编辑器的目标字段:任务指令 / 提示词 / 输入
type RefTarget = 'instructions' | 'instr' | 'input'

// 文件名里不能出现的字符统一替换为 -(产出落盘用)
function sanitizeName(s: string): string {
  return s.replaceAll(/[\\/:*?"<>|]/g, '-').trim() || '未命名'
}

// 卡片只展示紧凑摘要,完整内容仍可在输入/输出区域查看。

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

export function useStoryboardFlow(initialWorkflowId = '', userId?: number, onUnavailable?: () => void) {
  const taskDefaults = useTaskDefaults(userId, isAdminView())
  const [taskDefaultsOpen, setTaskDefaultsOpen] = useState(false)
	const [browserVideoOpen, setBrowserVideoOpen] = useState(false)
	const [canvasVideoOpen, setCanvasVideoOpen] = useState(false)
	function openCanvasVideo() { if (userId && !isAdminView()) setCanvasVideoOpen(true) }
	function closeCanvasVideo() { setCanvasVideoOpen(false); void listVideoModels().then(value => setVideoModels(selectableVideoModels(value.list))).catch(() => {}) }
	function openBrowserVideo() { if (userId && !isAdminView()) setBrowserVideoOpen(true) }
	function closeBrowserVideo() { setBrowserVideoOpen(false); void listVideoModels().then(value => setVideoModels(selectableVideoModels(value.list))).catch(() => {}) }
  function openTaskDefaults() { if (userId && !isAdminView()) setTaskDefaultsOpen(true) }
  function closeTaskDefaults() { setTaskDefaultsOpen(false) }
  function savedTaskDefaults(value: TaskDefaults) { taskDefaults.accept(value) }
  const { trackDrag, cancelDrag } = usePointerDrag()
  const { setAlignmentEl, drawAlignmentGuides, clearAlignmentGuides } = useAlignmentGuides()
  const { enqueue: queueFrame, flush: flushFrame } = useFrameQueue()
  const { paintCanvas } = useCanvasPainting()
  // ---------- 工作流定义 ----------
  const [wfId, setWfId] = useState('')
  const [wfName, setWfName] = useState('')
  const [canvasEntry, setCanvasEntry] = useState(0)
  const [statePreview, setStatePreview] = useState(false)
  const [previewSection, setPreviewSection] = useState('preview_group_empty')
  const workflowGraph = useWorkflowGraph()
  const agentHistorySelection = useRef<EditSelection | null>(null)
  const { nodes, edges, groups, setNodes, setEdges, setGroups } = workflowGraph
  const [remoteRunImages, setRemoteRunImages] = useState<{ workflowId: string; nodes: RunActivityNode[] }>({ workflowId: '', nodes: [] })
  const [inputSourceView, setInputSourceView] = useState<InputSourceView | null>(null)
  const [sourceRestoring, setSourceRestoring] = useState(false)
  const [comparisonNodeId, setComparisonNodeId] = useState('')
  const inspectionSequence = useRef(0)
  const imageVersionSelection = useRef(new Map<string, number>())
  const runCheckRefreshSequence = useRef(0)
  const [runCheck, setRunCheck] = useState<RunCheck | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [historyIndexed, setHistoryIndexed] = useState(false)
  const [saving, setSaving] = useState(false)
  const canvasUploadTarget = useRef<CanvasUploadTarget | null>(null)
  const canvasUploadEpoch = useRef(0)
  const [referenceUploading, setReferenceUploading] = useState(false)
  const [referenceUploadNodeId, setReferenceUploadNodeId] = useState('')
  const referenceUploadRef = useRef(false)
  const taskImageUploadsRef = useRef(0)

  // ---------- 运行状态 ----------
  const [runId, setRunId] = useState('')
  const [legacyRunStatus, setRunStatus] = useState<RunStatus>('idle')
  const [batchRunActive, setBatchRunActive] = useState(false)
  const [runStarting, setRunStarting] = useState(false)
  const [runFeedback, setRunFeedback] = useState<{ workflowId: string; nodeId: string; message: import('./taskCardFeedback').TaskCardMessage } | null>(null)
  const [workflowRunStates, setRunStates] = useState<Record<string, NodeRun>>({})

  // ---------- 画布与界面 ----------
  const [selected, setSelected] = useState<string | null>(null)
  const [selectionMode, setSelectionMode] = useState(false)
  const [subjectEditorIds, setSubjectEditorIds] = useState<string[] | null>(null) // 设置主体与形象弹窗的目标图片
  const [mediaPreviewNodeId, setMediaPreviewNodeId] = useState<string | null>(null)
  const { imageSizes, onImageSize } = useCanvasImageRatios()
  const [selectedEdge, setSelectedEdge] = useState<FlowEdge | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [imageHistoryOpen, setImageHistoryOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [outputExpanded, setOutputExpanded] = useState(false) // 设置面板中输出区是否展开全文
  const [instrNodeId, setInstrNodeId] = useState<string | null>(null) // 任务指令弹窗对应的节点

  // ---------- 多工作流 / 自动保存 ----------
  const [wfList, setWfList] = useState<ApiWfListItem[]>([])
  const [canvasMenuBusy, setCanvasMenuBusy] = useState(false)
  const canvasMutationRef = useRef(false)
  const lastSavedRef = useRef<CanvasSaveSnapshot | null>(null)
  const saveInFlightRef = useRef<Promise<boolean> | null>(null)
  const saveSessionRef = useRef(createCanvasSaveSession(''))
  const runStartPendingRef = useRef(false)
  const graphRef = useRef<{ nodes: FlowNode[]; edges: FlowEdge[] }>({ nodes: [], edges: [] })
  const modelPreferences = useRef(createTaskModelPreferences())
  const imageModelCatalogs = useRef(new Map<number, ApiImageModel[]>())
  const activeRunRef = useRef({ workflowId: '', runId: '' })
  const openingRef = useRef(0)
  // ---------- 资产库选择器(为任务指令弹窗中的节点挑附件) ----------
  const picker = useAssetPicker(userId)
  const { open: pickerOpen, dirs: pickerDirs, dir: pickerDir, q: pickerQ, items: pickerItems, loading: pickerLoading } = picker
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
  const posRef = useRef(new Map<string, { x: number; y: number }>())
  const panRef = useRef({ x: 0, y: 0 })
  const zoomRef = useRef(1)
  const viewportRef = useRef<{ workflowId: string; ready: boolean; autoFit: boolean; size: Size; saved: SavedCanvasViewport | null; nodes: FlowNode[]; edges: FlowEdge[]; groups: FlowGroup[] }>({ workflowId: '', ready: false, autoFit: false, size: { width: 0, height: 0 }, saved: null, nodes: [], edges: [], groups: [] })
  const viewportSaveTimerRef = useRef(0)
  const edgesRef = useRef<FlowEdge[]>([])
  const ghostElRef = useRef<SVGPathElement | null>(null)
  const marqueeElRef = useRef<HTMLDivElement | null>(null) // Ctrl+框选的选框(世界坐标下的 div)
  const connectDragRef = useRef<{ from: string; fromPort: string } | null>(null)
  const overlayDownRef = useRef(false)
  const cancelPollRef = useRef<() => void>(() => {})
  const toastTimerRef = useRef(0)
  const { saveFailure, unsavedReason, revealSaveFailure, resetSaveFailure, reportSaveFailure, savedSuccessfully, dismissSaveFailure } = useCanvasSaveFeedback()
  const videoRuns = useWorkflowVideoRuns({ submit: submitIndependentVideo, complete: completedIndependentVideo })
  const runStatus: RunStatus = legacyRunStatus === 'running' || batchRunActive || videoRuns.running > 0 ? 'running' : legacyRunStatus
  const runStates = useMemo(() => videoRunStates(workflowRunStates, videoRuns.runs), [workflowRunStates, videoRuns.runs])
  const videoResultReads = useRef<{ workflowId: string; nodes: Set<string>; timer?: ReturnType<typeof setTimeout> }>({ workflowId: '', nodes: new Set() })
  useEffect(() => {
    const pending = videoResultReads.current
    return () => { clearTimeout(pending.timer); pending.nodes.clear() }
  }, [])

  useEffect(() => {
    edgesRef.current = edges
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
  const downloads = useCanvasDownloads(showToast)

  const canvasUploads = useCanvasUploads({
    dir: ATTACH_DIR,
    canUpload: () => loaded && legacyRunStatus !== 'running' && !isAdminView() && !statePreview,
    isCurrent: target => target.workflowId === viewportRef.current.workflowId && target.sequence === canvasUploadEpoch.current,
    onUploading: delta => { taskImageUploadsRef.current += delta },
    onNotice: showToast,
    onUploaded: (assets, target, positions) => {
      const created = canvasImageNodes(uniqueAttachments(assets), target, newNodeId, new Date().toISOString(), positions)
      created.forEach(node => posRef.current.set(node.id, { x: node.x, y: node.y }))
      setNodes(previous => [...previous, ...created])
      setSelected(created[0]?.id ?? null)
      setSelectedEdge(null)
      setSettingsOpen(false)
      showToast(`已添加 ${created.length} 个素材块，可拖动左右连接点连接其他任务作为参考`)
    },
  })

  /* ---------- 画布几何(命令式) ---------- */

  const travelGraph = useStableEvent((redo: boolean, expectedId?: string) => {
    // 指定步骤（助手撤销）时，被拦下必须抛出原因，不能悄悄返回让调用方误以为已撤销。
    if (!loaded || !wfId || statePreview || isAdminView()) { if (expectedId) throw new Error('当前画布只读或尚未打开，不能撤销'); return }
    if (runStarting || runStartPendingRef.current || runStatus === 'running' || workflowGraph.readGraph().nodes.some(imageRunActive) || referenceUploadRef.current || taskImageUploadsRef.current) {
      if (expectedId) throw new Error('请等待任务提交、生成或素材上传完成后再撤销')
      showToast('请等待任务提交、生成或素材上传完成后再撤销 / 重做')
      return
    }
    cancelPanAnimation()
    cancelDrag()
    flushFrame()
    clearAlignmentGuides()
    flushEditorDrafts()
    const result = workflowGraph.travel(redo, expectedId)
    if (!result) { if (expectedId) throw new Error('此操作已撤销或不是最近一步，请使用画布撤销快捷键'); showToast(redo ? '没有可重做的操作' : '没有可撤销的操作'); return }
    if (result.conflict) { if (expectedId) throw new Error('此操作之后已有新的编辑，请先使用 Ctrl+Z 撤销较新的编辑'); showToast('任务已收到新的修改，无法撤销 / 重做这一步；当前内容已保留'); return }
    openingRef.current++
    inspectionSequence.current++
    graphRef.current = { nodes: result.graph.nodes, edges: result.graph.edges }
    edgesRef.current = result.graph.edges
    posRef.current = new Map(result.graph.nodes.map(node => [node.id, { x: node.x, y: node.y }]))
    setRunStates(previous => currentResultStates(result.graph.nodes, previous))
    setSelected(result.selection?.node ?? null)
    setSelectedEdge(result.selection?.edge ?? null)
    setMultiSelected(new Set(result.selection?.nodes ?? []))
    setSelectionMode(false)
    setSettingsOpen(false)
    setInstrNodeId(null)
    setInputNodeId(null)
    setRenamingNodeId(null)
    setCtxMenu(null)
    setMention(null)
    setMediaPreviewNodeId(null)
    connectDragRef.current = null
    ghostElRef.current?.setAttribute('d', '')
    setConnecting(false)
    viewportRef.current.autoFit = false
    if (result.viewport) {
      const restored = restoreViewport(result.viewport, viewportRef.current.size)
      panRef.current = restored.pan
      zoomRef.current = restored.zoom
    }
    applyView()
    showToast(redo ? '已重做' : '已撤销')
    // 编辑器尚未卸载，不能再次提交其旧草稿覆盖刚恢复的图。
    void doSave(false)
  })

  function toggleSelectionMode() {
    if (!loaded || !wfId || isAdminView() || runStatus === 'running') return
    cancelDrag()
    flushEditorDrafts()
    setSettingsOpen(false)
    setInstrNodeId(null)
    setInputNodeId(null)
    setSelectionMode(previous => !previous)
  }

  function setSelectedImageCategory(category: ImageCategoryChoice) {
    if (!loaded || !wfId || isAdminView() || runStatus === 'running') return
    flushEditorDrafts()
    const ids = new Set(ctxMenu?.kind === 'selection' ? ctxMenu.nodeIds : ctxMenu?.kind === 'node' && ctxMenu.nodeId ? [ctxMenu.nodeId] : multiSelected.size ? multiSelected : selected ? [selected] : [])
    setCtxMenu(null)
    const graph = workflowGraph.readGraph()
    const next = classifyImages(graph.nodes, ids, category)
    if (next === graph.nodes) return
    graphRef.current = { ...graphRef.current, nodes: next }
    setNodes(next)
    const label = IMAGE_CATEGORY_CHOICES.find(choice => choice.value === category)?.label
    showToast(`已将 ${selectedImages(next, ids).length} 张图片设为${label}`)
    void doSave()
  }

  // 主体/形象只是匹配标注，不改变任务内容版本；与分类一样走普通保存。
  function openImageSubjectEditor() {
    if (!loaded || !wfId || isAdminView() || runStatus === 'running') return
    flushEditorDrafts()
    const ids = new Set(ctxMenu?.kind === 'selection' ? ctxMenu.nodeIds : ctxMenu?.kind === 'node' && ctxMenu.nodeId ? [ctxMenu.nodeId] : multiSelected.size ? multiSelected : selected ? [selected] : [])
    setCtxMenu(null)
    const images = selectedImages(workflowGraph.readGraph().nodes, ids)
    if (!images.length) { showToast('请先选择图片'); return }
    setSubjectEditorIds(images.map(node => node.id))
  }

  function saveImageSubjects(patches: ReadonlyMap<string, ImageSubjectPatch | null>) {
    if (!loaded || !wfId || isAdminView() || runStatus === 'running') { showToast('当前不可修改，请等待任务运行结束'); return }
    flushEditorDrafts()
    const graph = workflowGraph.readGraph()
    const next = applyImageSubjects(graph.nodes, patches)
    setSubjectEditorIds(null)
    if (next === graph.nodes) return
    graphRef.current = { ...graphRef.current, nodes: next }
    setNodes(next)
    showToast(`已更新 ${patches.size} 张图片的主体与形象`)
    void doSave()
  }

  function imageSubjectSuggestions() {
    return subjectSuggestions(workflowGraph.readGraph().nodes, characters.map(character => character.name))
  }

  function createGroup() {
    if (!loaded || !wfId || isAdminView() || runStatus === 'running') return
    flushEditorDrafts()
    const ids = ctxMenu?.kind === 'selection' ? new Set(ctxMenu.nodeIds) : multiSelected.size ? multiSelected : new Set(selected ? [selected] : [])
    setCtxMenu(null)
    if (!ids.size) { showToast('请先 Ctrl / ⌘ 点选或框选任务'); return }
    createGroupFor([...ids])
  }
  function createGroupFor(ids: string[], title?: string) {
    const selectedIds = new Set(ids)
    const existing = workflowGraph.readGraph().groups
    if (existing.some(group => group.nodeIds.some(id => selectedIds.has(id)))) { showToast('选中的任务已属于分组，请先解散原分组'); return }
    const name = title || `分组 ${existing.length + 1}`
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
    cancelPanAnimation()
    cancelDrag()
    const group = workflowGraph.readGraph().groups.find(item => item.id === id)
    if (!group) return
    const start = new Map(group.nodeIds.flatMap(nodeId => { const pos = posRef.current.get(nodeId); return pos ? [[nodeId, { ...pos }] as const] : [] }))
    const element = wrapElRef.current?.querySelector<SVGGElement>(`[data-group-id="${CSS.escape(id)}"]`)
    let dx = 0, dy = 0
    const draw = () => {
      for (const [nodeId, pos] of start) { posRef.current.set(nodeId, { x: pos.x + dx, y: pos.y + dy }); positionNode(nodeId) }
      element?.setAttribute('transform', `translate(${dx} ${dy})`)
      redrawCanvasEdges()
    }
    const move = (e: MouseEvent) => { dx = Math.round((e.clientX - event.clientX) / zoomRef.current); dy = Math.round((e.clientY - event.clientY) / zoomRef.current); queueFrame('group-drag', draw) }
    const stop = (e: MouseEvent) => {
      move(e); flushFrame(); element?.removeAttribute('transform')
      if (dx || dy) setNodes(previous => applyNodePositions(previous, new Map([...start].map(([nodeId, pos]) => [nodeId, { x: pos.x + dx, y: pos.y + dy }]))))
    }
    const cancel = () => { dx = 0; dy = 0; draw(); element?.removeAttribute('transform') }
    trackDrag(move, stop, cancel)
  }

  const persistViewport = useCallback(() => {
    window.clearTimeout(viewportSaveTimerRef.current)
    const view = viewportRef.current
    if (view.ready && view.workflowId && view.size.width > 0 && view.size.height > 0) {
      writeViewport(view.workflowId, snapshotViewport(panRef.current, zoomRef.current, view.size))
    }
  }, [])

  const applyView = useCallback((moving = true) => {
    const el = worldElRef.current
    const wrap = wrapElRef.current
    const { width, height } = paintCanvas(el, wrap, panRef.current, zoomRef.current, moving)
    if (wrap) {
      wrap.dispatchEvent(new CustomEvent('flowviewport', { detail: {
        x: -panRef.current.x / zoomRef.current, y: -panRef.current.y / zoomRef.current,
        width: width / zoomRef.current, height: height / zoomRef.current, zoom: zoomRef.current,
      } }))
    }
    if (viewportRef.current.ready) {
      window.clearTimeout(viewportSaveTimerRef.current)
      viewportSaveTimerRef.current = window.setTimeout(persistViewport, 250)
    }
  }, [persistViewport, paintCanvas])

  const { start: animatePan, cancel: cancelPanAnimation } = useCanvasPanAnimation((pan) => {
    panRef.current = pan
    applyView()
  })

  // 离页/刷新/隐藏时停止动画并保存当前位置；操作时防抖保存，不在每帧写入。
  useEffect(() => {
    const onLeave = () => { cancelPanAnimation(); persistViewport() }
    const onHidden = () => { if (document.hidden) onLeave() }
    window.addEventListener('pagehide', onLeave)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      onLeave()
      window.removeEventListener('pagehide', onLeave)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [cancelPanAnimation, persistViewport])

  const fitViewportNodes = useStableEvent((items: FlowNode[], size: Size, connections: FlowEdge[] = edgesRef.current, itemGroups: FlowGroup[] = workflowGraph.readGraph().groups) => {
    const boxes = canvasNodeBoxes(items, imageSizes)
    return fitCanvasViewport(canvasFitBoxes(boxes, routeCanvasEdges(connections, boxes, itemGroups)), size)
  })

  const initializeViewport = useStableEvent(() => {
    const view = viewportRef.current
    const wrap = wrapElRef.current
    if (view.ready || !view.workflowId || !wrap || wrap.clientWidth <= 0 || wrap.clientHeight <= 0) return
    view.size = { width: wrap.clientWidth, height: wrap.clientHeight }
    const initial = view.saved ? restoreViewport(view.saved, view.size) : fitViewportNodes(view.nodes, view.size, view.edges, view.groups)
    panRef.current = initial.pan
    zoomRef.current = initial.zoom
    view.ready = true
    applyView()
  })

  const activateViewport = useStableEvent((workflowId: string, items: FlowNode[], connections: FlowEdge[], itemGroups: FlowGroup[]) => {
    setSelectionMode(false)
    cancelPanAnimation()
    cancelDrag()
    clearAlignmentGuides()
    flushFrame()
    persistViewport()
    const saved = readViewport(workflowId)
    viewportRef.current = { workflowId, ready: false, autoFit: !saved, size: { width: 0, height: 0 }, saved, nodes: items, edges: connections, groups: itemGroups }
    initializeViewport()
  })

  // 首次打开时图片可能晚于节点载入；仅未操作且未恢复历史视角时补算真实边界。
  const refitInitialViewport = useStableEvent(() => {
    const view = viewportRef.current
    if (!view.ready || !view.autoFit) return
    const fitted = fitViewportNodes(view.nodes, view.size, view.edges, view.groups)
    panRef.current = fitted.pan
    zoomRef.current = fitted.zoom
    applyView()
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
    cancelPanAnimation()
    viewportRef.current.autoFit = false
    const next = Math.min(MAX_CANVAS_ZOOM, Math.max(MIN_CANVAS_ZOOM, z))
    const cur = zoomRef.current
    const wx = (cx - panRef.current.x) / cur
    const wy = (cy - panRef.current.y) / cur
    panRef.current = { x: cx - wx * next, y: cy - wy * next }
    zoomRef.current = next
    queueFrame('view', applyView)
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
    cancelPanAnimation()
    const wrap = wrapElRef.current
    if (!wrap) return
    viewportRef.current.autoFit = false
    const fitted = fitViewportNodes(graphRef.current.nodes, { width: wrap.clientWidth, height: wrap.clientHeight })
    panRef.current = fitted.pan
    zoomRef.current = fitted.zoom
    applyView()
  }

  function focusPreviewSection(id: string) {
    const group = groups.find(value => value.id === id)
    const wrap = wrapElRef.current
    if (!statePreview || !group || !wrap) return
    cancelPanAnimation()
    setGroups(previous => previous.map(value => value.id === id && value.collapsed ? { ...value, collapsed: false } : value))
    viewportRef.current.autoFit = false
    const fitted = fitViewportNodes(nodes.filter(node => group.nodeIds.includes(node.id)), { width: wrap.clientWidth, height: wrap.clientHeight }, [], [group])
    panRef.current = fitted.pan
    zoomRef.current = fitted.zoom
    setPreviewSection(id)
    applyView()
  }
  function selectPreviewNode(event: ReactMouseEvent, id: string) {
    event.stopPropagation()
    setSelected(id)
  }

  function arrangeNodes() {
    if (!loaded || !graphRef.current.nodes.length || isAdminView()) return
    cancelPanAnimation()
    cancelDrag()
    flushFrame()
    clearAlignmentGuides()
    flushEditorDrafts()
    const graph = graphRef.current
    const layoutGroups = workflowGraph.readGraph().groups
    workflowGraph.beginViewEdit(snapshotViewport(panRef.current, zoomRef.current, viewportRef.current.size))
    const geometry = graph.nodes.map((node) => ({ id: node.id, ...nodeGeometry(node.id)! }))
    const result = layoutWorkflowByCategory(graph.nodes, geometry, layoutGroups)
    const next = applyNodePositions(graph.nodes, result.positions)
    if (next !== graph.nodes) {
      posRef.current = result.positions
      graphRef.current = { ...graph, nodes: next }
      setNodes(next)
      for (const node of next) positionNode(node.id)
      redrawCanvasEdges()
    }
    const wrap = wrapElRef.current
    if (wrap) {
      viewportRef.current.autoFit = false
      const boxes = new Map(applyNodePositions(geometry, result.positions).map(node => [node.id, node]))
      const frames = groupViews(layoutGroups, [...boxes.values()])
      const hidden = collapsedGroupIndex(frames)
      const visibleBoxes = new Map([...boxes].filter(([id]) => !hidden.has(id)))
      const anchorId = selected ?? multiSelected.values().next().value
      const anchor = anchorId ? visibleBoxes.get(anchorId) ?? frames.find(frame => frame.nodeIds.includes(anchorId)) : undefined
      const fitted = arrangedCanvasViewport([...visibleBoxes.values(), ...frames], { width: wrap.clientWidth, height: wrap.clientHeight }, zoomRef.current, anchor)
      panRef.current = fitted.pan
      zoomRef.current = fitted.zoom
      applyView(false)
    }
    workflowGraph.endViewEdit(snapshotViewport(panRef.current, zoomRef.current, viewportRef.current.size))
    showToast(next === graph.nodes ? '任务块已按类别排列，已定位排列区域' : `已整理 ${next.length} 个任务块，保持可读缩放`)
    if (next !== graph.nodes) void doSave()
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
    cancelPanAnimation()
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
  }, [applyView, cancelPanAnimation, initializeViewport, persistViewport])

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

  // Moving a card can obstruct an unrelated edge too. Re-route once after all
  // positions in this animation frame have changed, then update mounted paths.
  function redrawCanvasEdges() {
    repaintSelection()
    const boxes = new Map(graphRef.current.nodes.flatMap(node => {
      const box = nodeGeometry(node.id)
      return box ? [[node.id, box] as const] : []
    }))
    const routes = routeCanvasEdges(workflowGraph.readGraph().edges, boxes, workflowGraph.readGraph().groups)
    if (wrapElRef.current?.dataset.canvasDetail === 'overview') wrapElRef.current.dispatchEvent(new CustomEvent('flowedgepaint', { detail: routes }))
    if (wrapElRef.current?.dataset.canvasDetail === 'raster') wrapElRef.current.dispatchEvent(new CustomEvent('flowgeometrypaint', { detail: { routes, boxes } }))
    for (const [index, paths] of edgePaths.current) {
      const d = routes[index]?.d ?? ''
      paths.forEach(path => { if (path.getAttribute('d') !== d) path.setAttribute('d', d) })
    }
  }

  /* ---------- 初始载入与多工作流管理 ---------- */

  // applyDetail 把一份工作流详情装载到画布(初始载入/切换/新建共用)。
  // 上次运行仍是 running(比如运行中刷新了页面)时恢复轮询,进度不丢。
  function applyDetail(detail: ApiWorkflowDetail) {
    setCanvasEntry(previous => previous + 1)
    videoRuns.reset(detail.workflow.id)
    setBatchRunActive(false)
    clearTimeout(videoResultReads.current.timer)
    videoResultReads.current.nodes.clear()
    videoResultReads.current.workflowId = detail.workflow.id
    batch.reset()
    saveSessionRef.current = createCanvasSaveSession(detail.workflow.id)
    resetSaveFailure(detail.workflow.id)
    setHistoryIndexed(!!detail.historyIndexed)
    canvasUploadEpoch.current++
    canvasUploads.reset()
    canvasUploadTarget.current = null
    runCheckRefreshSequence.current++
    setRunCheck(null)
    setInputSourceView(null)
    setComparisonNodeId('')
    inspectionSequence.current++
    setAiDialog(null)
    setInputNodeId(null)
    setInstrNodeId(null)
    setCtxMenu(null)
    setMediaPreviewNodeId(null)
    const wf = detail.workflow
    const preview = wf.previewKind === TASK_STATE_PREVIEW
    setStatePreview(preview)
    setPreviewSection('preview_group_empty')
    setRunFeedback(null)
    setRemoteRunImages({ workflowId: wf.id, nodes: [] })
    const initialNodes = preview ? wf.nodes.filter(node => wf.groups?.[0]?.nodeIds.includes(node.id)) : wf.nodes
    activateViewport(wf.id, initialNodes, wf.edges, wf.groups ?? [])
    activeRunRef.current = { workflowId: wf.id, runId: detail.lastRun?.id ?? '' }
    openingRef.current++
    setRunId(detail.lastRun?.id ?? '')
    posRef.current = new Map(wf.nodes.map((n) => [n.id, { x: n.x, y: n.y }]))
    setWfId(wf.id)
    setWfName(wf.name)
    graphRef.current = { nodes: wf.nodes, edges: wf.edges }
    workflowGraph.resetGraph({ nodes: wf.nodes, edges: wf.edges, groups: wf.groups ?? [] })
    setSelected(null)
    setSelectedEdge(null)
    setSettingsOpen(false)
    setMultiSelected(new Set())
    cancelPollRef.current()
    if (detail.lastRun) {
      setRunStates(currentResultStates(detail.workflow.nodes, detailRunStates(detail)))
      if (detail.lastRun.status === 'running' && !singleVideoLastRun(detail)) {
        setRunId(detail.lastRun.id)
        setRunStatus('running')
        startPolling(wf.id, detail.lastRun.id)
      } else {
        setRunStatus(singleVideoLastRun(detail) ? 'idle' : detail.lastRun.status as RunStatus)
      }
    } else {
      setRunStates(currentResultStates(detail.workflow.nodes, {}))
      setRunStatus('idle')
    }
    lastSavedRef.current = { name: wf.name, nodes: wf.nodes, edges: wf.edges, groups: wf.groups ?? workflowGraph.readGraph().groups }
    videoRuns.reconcile(videoRunSnapshots(detail))
    if (!preview && !isAdminView()) { void recoverVideoSubmissions(wf.id); void recoverImageSubmissions(wf.id) }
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
    workflowGraph.resetGraph({ nodes: nextNodes, edges: nextEdges, groups: workflowGraph.readGraph().groups })
    lastSavedRef.current = { name: wf.name, nodes: nextNodes, edges: nextEdges, groups: wf.groups ?? workflowGraph.readGraph().groups }
    for (const node of nextNodes) if (node.imageGeneration?.status === 'running') watchGeneratedImage(node.id)
  }

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    // 模型和模板独立更新，任何一个慢请求都不延迟当前画布的首次显示。
    void listModels().then(list => { if (!cancelled) setModels(list) }).catch(() => { if (!cancelled) showToast('模型列表暂未加载，请稍后重新打开模型设置') })
    void listVideoModels().then(response => {
      if (cancelled) return
      setVideoModels(selectableVideoModels(response.list))
      setVideoProtocols(selectableVideoProtocols(response.protocols))
    }).catch(() => { if (!cancelled) showToast('视频模型暂未加载，请稍后重新打开模型设置') })
    void listTemplates().then(list => { if (!cancelled) setTemplates(list) }).catch(() => {})
    const listing = listWorkflows().then(list => {
      if (!cancelled) setWfList(previous => [...previous, ...list.filter(item => !previous.some(existing => existing.id === item.id))])
      return list
    })
    // 有最近画布 ID 时直接读取，列表请求仅更新切换菜单。
    void listing.catch(() => {})
    ;(async () => {
      try {
        let detail: ApiWorkflowDetail | undefined
        const preferred = initialWorkflowId || rememberedCanvas(userId)
        if (preferred) {
          try { detail = await getCanvasSnapshot(preferred, userId, controller.signal) }
          catch (error) { if (initialWorkflowId || !(error instanceof ApiError && error.status === 404)) throw error }
        }
        if (!detail) {
          const list = await listing
          if (cancelled) return
          const chosen = lastCanvas(list, userId).id
          if (!chosen && !isAdminView()) { onUnavailable?.(); return }
          detail = chosen ? await getCanvasSnapshot(chosen, userId, controller.signal)
            : { workflow: { id: `inspect_${Date.now()}`, name: '空画布', nodes: [], edges: [], groups: [], updatedAt: '' } }
          if (!list.length && !cancelled) setWfList([{ id: detail.workflow.id, name: detail.workflow.name, nodeCount: 0, updatedAt: detail.workflow.updatedAt }])
        }
        if (cancelled) return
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
      controller.abort()
      cancelPollRef.current()
      window.clearTimeout(toastTimerRef.current)
    }
    // applyDetail 每次渲染都会重建,不能进依赖(会导致初始化循环);它只在挂载时被调用一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showToast])

  /* ---------- 多工作流:切换 / 新建 / 删除 ---------- */

  async function switchWorkflow(id: string) {
    if (!id || id === wfId || canvasMutationRef.current) return
    if (runStatus === 'running') {
      showToast('运行中不能切换工作流,可先停止')
      return
    }
    canvasLeave.request(async () => {
      try { applyDetail(await getCanvasSnapshot(id, userId)) }
      catch (err) { showToast(errMsg(err, '切换工作流失败')) }
    })
  }

  async function createNewWorkflow(name = DEFAULT_WORKFLOW_NAME) {
    if (canvasMutationRef.current) return
    if (runStatus === 'running') {
      showToast('运行中不能新建工作流,可先停止')
      return
    }
    canvasLeave.request(async () => {
      try {
        const detail = await createWorkflow(name)
        setWfList((prev) => [
          { id: detail.workflow.id, name: detail.workflow.name, nodeCount: 0, updatedAt: detail.workflow.updatedAt },
          ...prev,
        ])
        applyDetail(detail)
        showToast('已新建画布')
      } catch (err) {
        showToast(errMsg(err, '新建工作流失败'))
      }
    })
  }

  function onWfSelect(id: string) {
    if (id === '__new__') void createNewWorkflow()
    else void switchWorkflow(id)
  }

  function restoredCanvas(item: ApiWfListItem) {
    setWfList(previous => [item, ...previous.filter(row => row.id !== item.id)])
    showToast(`已恢复画布「${item.name}」`)
  }

  function trashCanvas(item: ApiWfListItem) {
    if (isAdminView() || statePreview || canvasMutationRef.current) return
    const remove = async () => {
      if (canvasMutationRef.current) return
      canvasMutationRef.current = true
      setCanvasMenuBusy(true)
      try {
        await trashWorkflow(item.id)
        setWfList(previous => previous.filter(row => row.id !== item.id))
        if (viewportRef.current.workflowId !== item.id) { showToast('画布已移入回收站'); return }
        // Invalidate queued saves before opening the next canvas.
        saveSessionRef.current = createCanvasSaveSession('')
        lastSavedRef.current = null
        autosaveRef.current = { dirty: () => false, save: () => {} }
        cancelPollRef.current()
        rememberCanvas('', userId)
        try {
          const latest = await listWorkflows()
          setWfList(latest)
          if (latest[0]) { applyDetail(await getCanvasSnapshot(latest[0].id, userId)); showToast('画布已移入回收站'); return }
        } catch { /* Empty entry can reload the list and open the recycle bin. */ }
        onUnavailable?.()
      } catch (err) { showToast(errMsg(err, '删除画布失败')) }
      finally { canvasMutationRef.current = false; setCanvasMenuBusy(false) }
    }
    if (item.id === wfId) canvasLeave.request(remove)
    else void remove()
  }

  /* ---------- 画布交互 ---------- */

  function onCanvasMouseDown(e: ReactMouseEvent) {
    if (e.button !== 0) return // 只响应左键:右键留给菜单,不拖画布不清选中
    cancelPanAnimation()
    e.preventDefault() // 平移画布时不启动浏览器原生文字选择
    viewportRef.current.autoFit = false
    if (selectionMode || e.ctrlKey || e.metaKey) {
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
      // 单击（含轻微抖动）不平移、不切换合成层；缩小后整片画布重新栅格化会明显闪烁。
      // 超过拖动阈值才开始平移，paintCanvas 届时临时合成。
      if (!moved) return
      panRef.current = { x: ox + (ev.clientX - sx), y: oy + (ev.clientY - sy) }
      queueFrame('view', applyView)
    }
    function up() {
      flushFrame()
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (!moved) {
        if (insideSelection(worldPointOf(sx, sy))) return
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
  // 松开时保留选框及与其相交的任务，可右键批量分类，点击选区外取消
  function startMarqueeSelect(e: ReactMouseEvent) {
    flushEditorDrafts()
    setSettingsOpen(false)
    setInstrNodeId(null)
    setInputNodeId(null)
    const wrap = wrapElRef.current
    if (!wrap) return
    setSelecting(true)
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
      const hidden = collapsedGroupIndex(groupViews(workflowGraph.readGraph().groups, graphRef.current.nodes))
      const hit = selectNodesInRect([...posRef.current.keys()].filter(id => !hidden.has(id)), nodeGeometry, { left: x1, right: x2, top: y1, bottom: y2 })
      retainSelectionRect({ left: x1, right: x2, top: y1, bottom: y2 }, hit)
      setSelecting(false)
      setSelectionMode(false)
      setMultiSelected(hit)
      setSelected(null)
      setSelectedEdge(null)
      setSettingsOpen(false)
      if (hit.size > 0) showToast(`已框选 ${hit.size} 个任务块，右键选区可设置分类`)
    }
    // Escape、窗口失焦或被另一种画布拖拽打断时只清理选框，不改变已有选择。
    function cancel() {
      active = false
      setSelectionMode(false)
      setSelecting(false)
      repaintSelection()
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
    if (resultHistory.viewer?.inlineVideo) resultHistory.dismiss()
    if (selectionMode) { e.preventDefault(); cancelPanAnimation(); startMarqueeSelect(e); return }
    // 标题点击和拖动会阻止 blur，必须在改变选中块、卸载编辑器前提交草稿。
    flushEditorDrafts()
    cancelPanAnimation()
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
          }
          redrawCanvasEdges()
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
        if (multiSelected.has(id)) return
        if (selected !== id) {
          setSettingsOpen(false)
          setOutputExpanded(false)
        }
        setSelected(id)
        setSelectedEdge(null)
        setMultiSelected(new Set())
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
      }
      redrawCanvasEdges()
      clearAlignmentGuides()
    }
    trackDrag(mv, up, cancel)
  }

  // 两侧连接点均可拖出或接入；起点为上游，终点为下游。
  function onPortMouseDown(e: ReactMouseEvent, id: string, portId: string) {
    if (e.button !== 0) return
    cancelPanAnimation()
    e.stopPropagation()
    e.preventDefault()
    flushEditorDrafts()
    const from = posRef.current.get(id)
    const sourceNode = graphRef.current.nodes.find((node) => node.id === id)
    const fromSide = canvasSide(portId)
    if (!from || !sourceNode || !fromSide) return
    connectDragRef.current = { from: id, fromPort: portId }
    setConnecting(true)
    let hovered: CanvasDrop | null = null
    let previewPath = ''

    const clearGhost = () => {
      hovered?.port?.removeAttribute('data-connect-target')
      hovered = null
      const g = ghostElRef.current
      if (g) { g.setAttribute('d', ''); g.removeAttribute('data-connect-target') }
    }
    const mv = (ev: MouseEvent) => {
      if (!connectDragRef.current) return
      const p = worldPointOf(ev.clientX, ev.clientY)
      queueFrame('ghost', () => {
        const source = nodeGeometry(id)
        if (!connectDragRef.current || !source) return
        const drop = nearbyCanvasDropTarget(ev.clientX, ev.clientY, id, fromSide)
        if (drop?.id !== hovered?.id || drop?.side !== hovered?.side) {
          hovered?.port?.removeAttribute('data-connect-target')
          hovered = drop
          previewPath = ''
          if (drop) {
            const graph = workflowGraph.readGraph()
            const candidate = connectCanvasNodes(graph.nodes, graph.edges, id, drop.id, fromSide, drop.side)
            const state = candidate.error ? 'invalid' : 'valid'
            drop.port?.setAttribute('data-connect-target', state)
            ghostElRef.current?.setAttribute('data-connect-target', state)
            if (candidate.edges) {
              const boxes = new Map(graph.nodes.flatMap(node => { const box = nodeGeometry(node.id); return box ? [[node.id, box] as const] : [] }))
              previewPath = routeCanvasEdges(candidate.edges, boxes, graph.groups).at(-1)?.d ?? ''
            }
          } else ghostElRef.current?.removeAttribute('data-connect-target')
        }
        const target = drop ? nodeGeometry(drop.id) : undefined
        const path = previewPath || (target ? edgePath(source, target, undefined, undefined, fromSide, drop?.side) : edgePathTo(source, p.x, p.y, undefined, fromSide))
        ghostElRef.current?.setAttribute('d', path)
      })
    }
    const up = (ev: MouseEvent) => {
      flushFrame()
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      setConnecting(false)
      const drop = nearbyCanvasDropTarget(ev.clientX, ev.clientY, id, fromSide)
      clearGhost()
      const drag = connectDragRef.current
      connectDragRef.current = null
      if (!drag) return
      if (!drop) { showToast('请拖到目标任务块或连接点后松开'); return }
      const result = connectCanvasNodes(graphRef.current.nodes, graphRef.current.edges, drag.from, drop.id, fromSide, drop.side)
      if (result.error || !result.nodes || !result.edges) { showToast(result.error || '连接失败'); return }
      const target = result.nodes.find(node => node.id === drop.id)
      const source = result.nodes.find(node => node.id === drag.from)
      if (target?.role === 'image' && !target.imageDisplayOnly && source?.role === 'image') {
        const error = imageReferenceError(collectImageReferences(target, result.nodes, result.edges), currentImageReferenceLimits(target))
        if (error) { showToast(error); return }
      }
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
    const selectionAnchor = contextMenuAnchor(event)
    if (insideSelection(worldPointOf(selectionAnchor.x, selectionAnchor.y))) {
      if (action === 'menu') openSelectionMenu(selectionAnchor)
      return
    }
    const edge = workflowGraph.readGraph().edges[index]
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
    const exists = workflowGraph.readGraph().edges.includes(edge)
    if (exists) {
      flushEditorDrafts()
      setEdges(previous => previous.filter(item => item !== edge))
      showToast('已删除连线')
    }
    setSelectedEdge(null)
    setCtxMenu(null)
  })

  function disconnectReference(targetId: string, sourceId: string) {
    if (!loaded || !wfId || isAdminView() || legacyRunStatus === 'running' || imageTaskLocked(targetId) || referenceUploadRef.current || taskImageUploadsRef.current) return
    const target = workflowGraph.readGraph().nodes.find(node => node.id === targetId)
    if (!target || target.autoOutputFor || target.imageGeneration?.status === 'running') return
    flushEditorDrafts()
    workflowGraph.flush()
    const graph = workflowGraph.readGraph()
    const next = disconnectReferenceSource(graph, targetId, sourceId)
    if (next === graph) return
    graphRef.current = { ...graphRef.current, nodes: next.nodes, edges: next.edges }
    setNodes(next.nodes)
    setEdges(next.edges)
    setSelectedEdge(null)
    setMention(null)
    showToast('已断开连线')
  }

  function matchingPrompt(id: string) {
    const graph = workflowGraph.readGraph()
    const node = graph.nodes.find(item => item.id === id)
    if (!node || node.autoOutputFor || node.imageGeneration?.status === 'running') throw new Error('当前任务不可编辑。')
    const byId = new Map(graph.nodes.map(item => [item.id, item]))
    const upstream = upstreamNodeIndex(graph.edges)
    if (node.role === 'image') return imageReferencePrompt(node.image?.prompt ?? assembleAutomaticInput(node, byId, upstream, runStates), collectImageReferences(node, graph.nodes, graph.edges))
    return node.role === 'video' ? assembleEffectiveInput(node, byId, upstream, runStates) : standaloneInput(node)
  }

  function checkReferenceMatchEditable(id: string) {
    const target = workflowGraph.readGraph().nodes.find(node => node.id === id)
    const locked = target?.role === 'image' || target?.role === 'video' ? imageTaskLocked(id) : runStatus === 'running'
    if (!loaded || !wfId || isAdminView() || statePreview || locked || referenceUploadRef.current || taskImageUploadsRef.current) throw new Error('当前不可匹配，请等待任务运行或上传结束。')
  }

  function previewReferenceMatch(id: string) {
    checkReferenceMatchEditable(id)
    flushEditorDrafts()
    return { ...prepareReferenceMatch(workflowGraph.readGraph(), id, matchingPrompt(id)), workflowId: viewportRef.current.workflowId, opening: openingRef.current }
  }

  // subjectPatches 是核对弹窗里顺手修改的图片主体/形象，与匹配结果作为同一次修改提交。
  function confirmReferenceMatch(plan: ReferenceMatchPlan, subjectPatches?: ReadonlyMap<string, ImageSubjectPatch | null>) {
    if (plan.workflowId !== viewportRef.current.workflowId || plan.opening !== openingRef.current) throw new Error('画布已切换或重新载入，请重新匹配。')
    checkReferenceMatchEditable(plan.targetId)
    flushEditorDrafts()
    if (matchingPrompt(plan.targetId) !== plan.prompt) throw new Error('正文已变化，请重新匹配。')
    workflowGraph.flush()
    const graph = workflowGraph.readGraph(), target = graph.nodes.find(node => node.id === plan.targetId)
    const next = applyReferenceMatch(graph, plan, { model: videoModels.find(model => model.ref === target?.model), imageMax: currentImageReferenceLimits(target) })
    const committed = subjectPatches?.size ? applyImageSubjects(next.nodes, subjectPatches) : next.nodes
    if (next === graph && committed === graph.nodes) { showToast('已确认，本次不添加图片引用'); return }
    graphRef.current = { ...graphRef.current, nodes: committed, edges: next.edges }
    setNodes(committed)
    setEdges(next.edges)
    setMention(null)
    showToast('已匹配参考图并更新正文')
  }

  // Delete 删除选中连线/节点。
  // Escape 取消拖拽连线 / 关闭右键菜单与弹窗
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setSelectionMode(false)
        openingRef.current++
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
      if (statePreview) return
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, select, [contenteditable], [role="combobox"], [role="listbox"]')) return
      const historyAction = canvasHistoryShortcut(e)
      if (historyAction) {
        if (target.closest('[role="dialog"], dialog') || document.querySelector('[aria-modal="true"], dialog[open]')) return
        e.preventDefault()
        travelGraph(historyAction === 'redo')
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
  }, [selectedEdge, selected, multiSelected, showToast, removeEdge, statePreview, travelGraph])

  /* ---------- 右键菜单 ---------- */

  function openSelectionMenu(anchor: { x: number; y: number }) {
    const ids = [...multiSelected].filter(id => graphRef.current.nodes.some(node => node.id === id))
    if (!ids.length) return
    flushEditorDrafts()
    setSettingsOpen(false)
    setSelectedEdge(null)
    const p = worldPointOf(anchor.x, anchor.y)
    setCtxMenu({ ...anchor, kind: 'selection', title: `已选 ${ids.length} 个任务块`, nodeIds: ids, worldX: p.x, worldY: p.y })
  }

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
    const anchor = contextMenuAnchor(e)
    const p = worldPointOf(anchor.x, anchor.y)
    if (insideSelection(p)) { openSelectionMenu(anchor); return }
    flushEditorDrafts()
    setSelected(null)
    setSelectedEdge(null)
    setMultiSelected(new Set())
    setSettingsOpen(false)
    // 新节点以点击处为中心
    setCtxMenu({ ...anchor, kind: 'canvas', title: '画布操作', worldX: p.x - NODE_W / 2, worldY: p.y - NODE_H / 2 })
  }

  function onNodeContextMenu(e: ReactMouseEvent, id: string) {
    if (keepTextContextMenu(e)) return
    stopContextMenu(e)
    const anchor = contextMenuAnchor(e)
    if (multiSelected.has(id) || insideSelection(worldPointOf(anchor.x, anchor.y))) { openSelectionMenu(anchor); return }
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
    const anchor = contextMenuAnchor(e)
    if (multiSelected.has(id)) { openSelectionMenu(anchor); return }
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
    if (ctxMenu) addNodeAt(ROLE_SEEDS[kind], ctxMenu.worldX, ctxMenu.worldY, true)
    setCtxMenu(null)
  }

  function ctxAddImagePreset(id: string | null) {
    if (ctxMenu?.kind === 'canvas') addNodeAt(ROLE_SEEDS.image, ctxMenu.worldX, ctxMenu.worldY, true, id)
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
    cancelPanAnimation()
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
    const target = canvasDownloadTarget(ctxMenu?.nodeId)
    if (target) downloads.start(target)
    setCtxMenu(null)
  }
  function canvasDownloadTarget(id?: string) {
    const view = nodeViews.find(item => item.id === id)
    const node = graphRef.current.nodes.find(item => item.id === id)
    const target = view?.mediaItems[0] ?? (node?.mediaDisplayOnly ? node.attachments?.[0] : node && currentImage(node)?.attachment)
    return target ? taskMediaSaveTarget(target, node) : undefined
  }
  function downloadResult(result: NodeResult) {
    const node = graphRef.current.nodes.find(item => item.id === result.nodeId)
    if (result.assetId) downloads.start(taskMediaSaveTarget({ assetId: result.assetId, mime: result.mime, name: result.name || `${node?.title || '素材'} · 生成结果` }, node))
  }
  function downloadPreviewMedia(target: CanvasSaveTarget) {
    const node = graphRef.current.nodes.find(item => item.id === mediaPreviewNodeId)
    downloads.start(taskMediaSaveTarget(target, node))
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
    if (await doSave()) {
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
    if (ctxMenu?.nodeId) startRenameNode(ctxMenu.nodeId)
    setCtxMenu(null)
  }

  async function ctxSmartRename() {
    const id = ctxMenu?.nodeId
    setCtxMenu(null)
    if (!id || !loaded || !wfId || isAdminView()) return
    const node = flushEditorDrafts().find(item => item.id === id)
    if (!node || node.imageDisplayOnly || node.mediaDisplayOnly) return
    const graph = graphRef.current, active = activeRunRef.current, sequence = openingRef.current
    const stillCurrent = () => {
      const current = graphRef.current.nodes.find(item => item.id === id)
      return activeRunRef.current === active && openingRef.current === sequence && graphRef.current.edges === graph.edges && graphRef.current.nodes === graph.nodes &&
        current?.title === node.title && current?.image?.prompt === node.image?.prompt &&
        current?.input === node.input && current?.instr === node.instr && current?.videoInputOverride === node.videoInputOverride
    }
    try {
      let prompt: string
      if (node.role === 'image' && typeof node.image?.prompt === 'string') prompt = node.image.prompt
      else if (hasVideoInputOverride(node)) prompt = node.videoInputOverride!
      else if (canEditConnectedText(node) && standaloneInput(node).trim()) prompt = standaloneInput(node)
      else {
        const upstream = upstreamNodeIndex(graph.edges)
        if (node.autoOutputFor) upstream.set(id, [node.autoOutputFor])
        const ids = (upstream.get(id) ?? []).filter(sourceId => {
          const source = graph.nodes.find(item => item.id === sourceId)
          return source && source.role !== 'image' && !source.mediaDisplayOnly
        })
        const loadedStates = await ensureNodeOutputs(ids, false)
        if (!stillCurrent()) return
        let sourceNodes = graph.nodes
        // A selected historical result may differ from the current run. Only
        // fetch full history when that selected text is actually truncated.
        if (ids.some(sourceId => {
          const source = sourceNodes.find(item => item.id === sourceId)
          return source && selectedResultState(source, sourceNodes)?.outputTruncated
        })) {
          const full = await getWorkflow(wfId, true)
          if (!stillCurrent()) return
          const stored = new Map(full.workflow.nodes.map(item => [item.id, item]))
          sourceNodes = sourceNodes.map(item => ids.includes(item.id) && !item.resultHistory?.some(result => result.editBase !== undefined)
            ? { ...item, resultHistory: stored.get(item.id)?.resultHistory ?? item.resultHistory } : item)
        }
        if (ids.some(sourceId => {
          const source = sourceNodes.find(item => item.id === sourceId)
          return (source && selectedResultState(source, sourceNodes) || loadedStates[sourceId] || runStates[sourceId])?.outputTruncated
        })) throw new Error('任务正文尚未读取完整，请稍后重试智能命名')
        prompt = assembleAutomaticInput(node, new Map(sourceNodes.map(item => [item.id, item])), upstream, { ...runStates, ...loadedStates })
      }
      if (!stillCurrent()) return
      // Input may have changed in a still-open editor while upstream text loaded.
      flushEditorDrafts()
      if (!stillCurrent()) return
      const title = imagePromptTitle(prompt)
      if (!title) { showToast('未识别到场景、人物或道具名称，已保留原名'); return }
      if (title === node.title) { showToast('当前名称已符合提示词'); return }
      commitNodeFields(id, { title })
      const saved = await doSave()
      if (saved && activeRunRef.current === active) showToast(`已命名为「${title}」`)
    } catch (error) {
      if (stillCurrent()) showToast(errMsg(error, '智能命名失败，已保留原名'))
    }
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
    closeInstrDialog()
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
    if (action === 'download') { const target = canvasDownloadTarget(id); if (target) downloads.start(target); return }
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
    const node: FlowNode = { id:newNodeId(),title,role:'image',icon:'image',io:false,x,y,model:modelForNewTask({role:'image'}),instructions:'',instr:'',input:'',reads:[],writes:[],image:{prompt:IMAGE_ACTION_PROMPTS[action],references:[{...attachment}],resolution:action==='enhance'?'2K':source.image?.resolution,aspectRatio:action==='expand'?'16:9':source.image?.aspectRatio,quality:source.image?.quality} }
    posRef.current.set(node.id,{x,y})
    setNodes(previous=>[...previous,node])
    setSelected(node.id);setSelectedEdge(null);setSettingsOpen(true);setInputNodeId(node.id);setInstrNodeId(null)
    showToast(`已准备${title}任务，请确认提示词和参数后生成`)
  }
  function previewImage(id: string) {
    openingRef.current++
    setMediaPreviewNodeId(id)
  }

  function onNodeDoubleClick(id: string, centerViewport = true) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (!node) return
    if (centerViewport) {
      const wrap = wrapElRef.current
      const geometry = nodeGeometry(id)
      if (wrap && geometry) {
        viewportRef.current.autoFit = false
        flushFrame()
        animatePan({ ...panRef.current }, () => {
          const center = nodeCenter(nodeGeometry(id) ?? geometry)
          return { x: wrap.clientWidth / 2 - center.x * zoomRef.current, y: wrap.clientHeight / 2 - center.y * zoomRef.current }
        })
      }
    }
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
    // 两次松手已打开编辑器，双击保持打开；键盘激活仍沿用原来的切换行为。
    if (centerViewport) void openNodeDetails(id)
    else toggleNodeSettings(id)
  }

  // 删除运行中的视频/文字/豆包任务块前确认；确认后保存时由后端按原停止流程结束（图片继续出图，批次按批次规则）。
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmState | null>(null)
  function needsDeleteConfirm(ids: Iterable<string>) {
    return runningDeleteTitles(ids, graphRef.current.nodes, runStates, runStatus, batchActiveNodeIds(batch.batch, batch.locked))
  }
  function confirmDelete() {
    const pending = deleteConfirm
    setDeleteConfirm(null)
    if (!pending) return
    if (pending.multi) performRemoveNodes(new Set(pending.ids))
    else performRemoveNode(pending.ids[0])
  }

  // 批量删除 Ctrl+框选的任务块
  function removeMultiSelectedNodes() {
    const ids = multiSelected
    if (ids.size === 0) return
    const running = needsDeleteConfirm(ids)
    if (running.length) { setDeleteConfirm({ ids: [...ids], summary: deleteConfirmSummary(running), multi: true }); return }
    performRemoveNodes(ids)
  }

  function performRemoveNodes(ids: ReadonlySet<string>) {
    setNodes((prev) => prev.filter((n) => !ids.has(n.id)))
    setEdges((prev) => prev.filter((e) => !ids.has(e.from) && !ids.has(e.to)))
    ids.forEach((id) => posRef.current.delete(id))
    setMultiSelected(new Set())
    setSelected(null)
    setSettingsOpen(false)
    showToast(`已删除 ${ids.size} 个任务块`)
  }

  function removeNode(id: string) {
    const running = needsDeleteConfirm([id])
    if (running.length) { setDeleteConfirm({ ids: [id], summary: deleteConfirmSummary(running), multi: false }); return }
    performRemoveNode(id)
  }

  function performRemoveNode(id: string) {
    // 快照取自 graphRef(每次渲染同步),避免键盘监听闭包里的旧数据
    const g = graphRef.current
    const node = g.nodes.find((n) => n.id === id)
    deleteNode(id)
    setSettingsOpen(false)
    if (node) showToast(`已删除节点「${node.title}」`)
  }

  // 视频的连线输入独立保存在当前节点；不写回上游或其他分支。
  function updateInput(id: string, input: string) {
    const graph = graphRef.current
    const node = graph.nodes.find((item) => item.id === id)
    if (!node) return
    const patch = editableInputPatch(node, hasTextUpstream(id, graph.nodes, graph.edges), input)
    if (patch) commitNodeFields(id, patch)
  }

  function commitNodeFields(id: string, patch: Partial<FlowNode>, record = true) {
    const next = graphRef.current.nodes.map((n) => n.id === id ? { ...n, ...patch } : n)
    graphRef.current = { ...graphRef.current, nodes: next }
    if (record) setNodes(next)
    else workflowGraph.syncNodes(next)
  }

  function resetNodeInput(id: string) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (hasTextUpstream(id, graphRef.current.nodes, graphRef.current.edges) && (!node || !canEditConnectedText(node))) return
    updateInput(id, '')
    showToast('已清空输入')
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
    showToast(`已删除接口及 ${graph.edges.length - nextEdges.length} 条相关连线`)
  }

  // 提前建立图索引:运行轮询会频繁刷新视图,避免每个节点再反复扫描全部连线和节点。
  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const upstreamIdsByNode = useMemo(() => upstreamNodeIndex(edges), [edges])
  const videoInputIndex = useMemo(() => createVideoInputIndex(nodes, edges), [nodes, edges])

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
    try { if (await restoreVideoInput(inputSourceView.nodeId)) { setInputSourceView(null); void doSave() } }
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
    void doSave()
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
        workflowGraph.syncNodes(next)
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
    if (await doSave()) {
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
      updateVideoModelRef(target.nodeId, ref)
      const persisted = await doSave()
      if (activeRunRef.current.workflowId !== target.workflowId) return
      if (persisted) closeModelDialog()
      showToast(persisted ? `已绑定「${model.name}」。未发起生成，请运行视频任务块。` : '已选择模型，但绑定尚未保存，请稍后重新选择模型')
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
        updateVideoModelRef(target.nodeId, saved.ref, saved)
        const persisted = await doSave()
        closeModelDialog()
        showToast(persisted ? 'H3 配置已保存并绑定当前视频块。请运行视频任务块；仅运行输入不会重新生成视频。' : '模型已配置，节点绑定暂未保存，请稍后重新选择模型')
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
    const node = graphRef.current.nodes.find(node => node.id === nodeId)
    const imageNode = node?.role === 'image' ? node : undefined
    if (imageNode) {
      if (items.length !== 1 || items[0].kind !== 'img') { showToast('一个图片块每次只能选择一张图片'); return }
      const sizeError = imageReferenceSizeError(items)
      if (sizeError) { showToast(sizeError); return }
      if (imageTaskLocked(nodeId)) { showToast('请等待当前图片任务完成后切换图片'); return }
      commitNodeFields(nodeId, appendImage(imageNode, items[0], 'asset', newNodeId(), new Date().toISOString()))
      return
    }
    if (items.length === 0) return
    const model = videoModels.find(model => model.ref === node?.model)
    if (node?.role === 'video' && isCanvasVideoModel(model) && items.some(item => ['img', 'video', 'audio'].includes(item.kind))) {
      const refs = collectVideoReferences(nodeId, graphRef.current.nodes, graphRef.current.edges)
      const media = composerMedia(nodeId, graphRef.current.nodes, graphRef.current.edges, refs, 'all')
      const error = canvasVideoMediaError(model, canvasVideoReferenceMode(model), [...refs, ...media.extras, ...items])
      if (error) { showToast(error); return false }
      const seen = new Set((node.attachments ?? []).map(item => item.assetId))
      const fresh = items.filter(item => !seen.has(item.assetId))
      const omni = canvasVideoReferenceMode(model)
      const video = omni && currentVideoMode(model, node.video ?? {})?.id === 'text' ? fillVideoDefaults(changeVideoMode(node.video ?? {}, omni), model) : node.video
      if (fresh.length) commitNodeFields(nodeId, { attachments: [...node.attachments ?? [], ...fresh], video })
      return true
    }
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
  const pickerImageReferenceRef = useRef(false)
  const pickerMentionRef = useRef<{ accept: (items: NodeAttachment[]) => boolean; cancel: () => void } | null>(null)
  const [pickerForMention, setPickerForMention] = useState(false)
  const [pickerForMatch, setPickerForMatch] = useState(false)
  const pickerSingleRef = useRef(false)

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
      thumb: a.kind === 'img' ? assetPreviewUrl(a.assetId) : '',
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
      const selectedImage = up.role === 'image' ? imageNodeReference(up) : undefined
      for (const a of up.role === 'image' ? selectedImage ? [selectedImage] : [] : up.attachments ?? []) {
        if (a.kind !== 'img' || seen.has(a.assetId)) continue
        seen.add(a.assetId)
        ups.push({
          assetId: a.assetId,
          name: up.role === 'image' ? imageNodeName(up) : a.name,
          kind: a.kind,
          thumb: assetPreviewUrl(a.assetId),
          token: up.role === 'image' ? imageNodeToken(upId, a.name) : `{{图片:${upId}:${a.name}}}`,
          nodeId: up.role === 'image' ? upId : undefined,
          source: up.title,
          alsoMatch: [currentImage(up)?.attachment.name ?? a.name],
        })
      }
    }
    const chars: MentionCandidate[] = characters.map((c) => {
      const primary = c.images.find((im) => im.isPrimary) ?? c.images[0]
      return {
        assetId: primary?.assetId ?? `char:${c.id}`,
        name: c.name,
        kind: '角色',
        thumb: primary ? assetPreviewUrl(primary.assetId) : '',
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
    const metas = refMetasFor(node)
    if (previous?.id === node.id) refreshReferenceChips(el, metas)
    if (previous?.id === node.id && (el.dataset.imagePasting || previous.text === text || editorDirtyRef.current.has(target) || document.activeElement === el)) return
    editorSourcesRef.current.set(el, { id: node.id, text })
    el.innerHTML = refTextToHtml(text, metas)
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
  const flushTaskDrafts = useStableEvent((nodeIds?: ReadonlySet<string>) => {
    document.dispatchEvent(nodeIds ? new CustomEvent('flowflushdrafts', { detail: { nodeIds: [...nodeIds] } }) : new Event('flowflushdrafts'))
    let next = graphRef.current.nodes
    for (const target of editorDirtyRef.current) {
      const el = editorFor(target)
      const node = dialogNodeFor(target)
      if (nodeIds && (!node || !nodeIds.has(node.id))) continue
      editorDirtyRef.current.delete(target)
      if (!el || !node) continue
      if (target === 'input' && graphRef.current.edges.some((edge) => edge.to === node.id && edge.kind !== 'version') && !canEditConnectedText(node)) continue
      const text = refHtmlToText(el)
      next = next.map((n) => n.id === node.id ? { ...n, ...(target === 'input' ? inputPatch(text) : { [target]: text }) } : n)
    }
    if (!nodeIds) editorDirtyRef.current.clear()
    if (next !== graphRef.current.nodes) {
      graphRef.current = { ...graphRef.current, nodes: next }
      setNodes(next)
    }
    return next
  })

  const flushEditorDrafts = useStableEvent(() => flushTaskDrafts())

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

  function insertConnectedImageRef(nodeId: string, assetId: string) {
    const node = graphRef.current.nodes.find(item => item.id === nodeId)
    if (!node) return
    const candidate = mentionCandidatesFor(node, '').find(item => item.assetId === assetId && item.kind === 'img' && item.token)
    if (candidate) insertMentionCandidate('input', nodeId, candidate)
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
  function openAssetPickerFor(nodeId: string, kind: '' | 'img' | 'video' | 'audio' = '', frame?: 'firstFrameAssetId' | 'lastFrameAssetId', asImageReference = false) {
    void openAssetPickerInto(nodeId, kind, frame, asImageReference)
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
    let lockedCanvasUpload = false
    try {
      const node = graphRef.current.nodes.find(node => node.id === nodeId)
      const model = videoModels.find(model => model.ref === node?.model)
      if (node?.role === 'video' && isCanvasVideoModel(model)) {
        if (referenceUploadRef.current) throw new Error('参考素材正在上传，请稍候。')
        const refs = collectVideoReferences(nodeId, graphRef.current.nodes, graphRef.current.edges)
        const media = composerMedia(nodeId, graphRef.current.nodes, graphRef.current.edges, refs, 'all')
        const error = canvasVideoFileError(model, files, [...refs, ...media.extras])
        if (error) throw new Error(error)
        referenceUploadRef.current = true
        lockedCanvasUpload = true
        setReferenceUploadNodeId(nodeId)
        setReferenceUploading(true)
      }
      const assets = await uploadAssets(ATTACH_DIR, files, files.map((f) => f.name), 'rename')
      if (addAttachments(nodeId, uploadedAttachmentNames(assets, files)) === false) return
      showToast(`已上传 ${assets.length} 个附件(存入资产库「${ATTACH_DIR}」)`)
    } catch (err) {
      showToast(errMsg(err, '上传附件失败'))
    } finally {
      if (lockedCanvasUpload) { referenceUploadRef.current = false; setReferenceUploading(false); setReferenceUploadNodeId('') }
    }
  }

  function cacheImageModelCatalog(list: ApiImageModel[]) {
    if (userId) imageModelCatalogs.current.set(userId, list)
  }
  function imageTaskLocked(id: string) {
    return isAdminView() || runStarting || runStartPendingRef.current
      || videoRuns.isSubmitting(id) || videoRuns.get(id)?.status === 'running'
      || workflowGraph.readGraph().nodes.find(node => node.id === id)?.imageGeneration?.status === 'running'
      || nodeRunActive(id, { status: runStatus, states: runStates })
  }
  function updateImageModel(id: string, model: string, selectedModel?: ApiImageModel) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (!node || imageTaskLocked(id)) return
    rememberTaskModel(id, model, node.image ?? {}, selectedModel)
    commitNodeFields(id, { model })
  }
  function prepareImageGeneration(id: string, prompt: string) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (!node) return
    rememberTaskModel(id, node.model, node.image ?? {})
    const title = imageTaskTitle(node, prompt)
    if (title && title !== node.title) commitNodeFields(id, { title })
  }
  const imageWatchers = useRef(new Map<string, { timer?: ReturnType<typeof setTimeout> }>())
  const imageRequestGate = useRef(createImageGenerationRequestGate())
  useEffect(() => { const watchers = imageWatchers.current; return () => { for (const watcher of watchers.values()) clearTimeout(watcher.timer); watchers.clear() } }, [])
  const imageStates = useRef(createImageStateReader(fetchImageStates))
  useEffect(() => { const reader = imageStates.current; return () => reader.cancel() }, [])
  // 只读状态投影：合并查询所跟踪的图片块；完成时仅按原 img_ 读取新增的一条历史，不读取整张画布。
  async function readImageGeneration(workflowId: string, nodeId: string, remoteNode = false): Promise<ApiWfNode | undefined> {
    const sequence = openingRef.current
    const active = () => viewportRef.current.workflowId === workflowId && openingRef.current === sequence
      && (remoteNode || workflowGraph.readGraph().nodes.some(node => node.id === nodeId && node.role === 'image'))
    // 新建/复制节点会立即打开编辑器，自动保存或独立提交可能尚未确认。
    // 仅查询服务器已确认保存的节点；undefined 让现有轮询稍后再检查。
    // remoteNode 仅用于工作流详情已确认存在、但当前页尚未载入的外部任务。
    if (!active() || (!remoteNode && !lastSavedRef.current?.nodes.some(node => node.id === nodeId && node.role === 'image'))) return undefined
    const key = `${workflowId}:${nodeId}`
    const revision = imageRequestGate.current.read(key)
    if (revision == null) return undefined
    const current = () => active() && imageRequestGate.current.current(key, revision)
    try {
      const state = await imageStates.current.read(workflowId, nodeId)
      if (!current()) return undefined
      if (!state || state.missing) throw new ApiError(60012, 404, '任务节点不存在')
      const result: ApiWfNode = { id: nodeId, title: '', icon: '', io: true, x: 0, y: 0, model: '', instructions: '', instr: '', input: '', reads: [], writes: [], role: 'image',
        imageGeneration: state.imageGeneration, imageCurrentId: state.imageCurrentId, taskRevision: state.taskRevision }
      const generation = state.imageGeneration
      const local = workflowGraph.readGraph().nodes.find(node => node.id === nodeId)
      if (generation?.status === 'succeeded' && !(local?.imageHistory ?? []).some(version => version.id === generation.id)) {
        const detail = await fetchImageResult(workflowId, nodeId, generation.id, AbortSignal.timeout(10000))
        if (!current()) return undefined
        Object.assign(result, { imageHistory: detail.version ? [detail.version] : [], imageCurrentId: detail.imageCurrentId, attachments: detail.attachments, taskRevision: detail.taskRevision, imageGeneration: detail.imageGeneration ?? generation })
      }
      return result
    } catch (error) {
      if (!current()) return undefined
      throw error
    }
  }
  function watchGeneratedImage(nodeId: string, remoteNode = false) {
    const workflowId = viewportRef.current.workflowId
    const key = `${workflowId}:${nodeId}`
    if (imageWatchers.current.has(key)) return
    const watcher: { timer?: ReturnType<typeof setTimeout> } = {}
    const active = () => imageWatchers.current.get(key) === watcher
    const check = async () => {
      if (!active()) return
      if (viewportRef.current.workflowId !== workflowId || (!remoteNode && !workflowGraph.readGraph().nodes.some(node => node.id === nodeId && node.role === 'image'))) { imageWatchers.current.delete(key); return }
      try {
        const result = await readImageGeneration(workflowId, nodeId, remoteNode)
        if (!active()) return
        if (!result) { watcher.timer = setTimeout(() => void check(), 4000); return }
        setImageGenerationState(workflowId, nodeId, result.imageGeneration)
        if (imageRunActive(result)) { watcher.timer = setTimeout(() => void check(), 4000); return }
        imageWatchers.current.delete(key)
        if (result.imageGeneration?.status === 'succeeded') applyGeneratedImage(workflowId, result)
        else if (result.imageGeneration?.error) showToast(result.imageGeneration.error)
      } catch (error) {
        if (!active()) return
        if (error instanceof ApiError && (error.code === 60001 || error.code === 60012)) {
          imageWatchers.current.delete(key)
          setImageGenerationState(workflowId, nodeId, undefined)
        } else watcher.timer = setTimeout(() => void check(), 4000)
      }
    }
    imageWatchers.current.set(key, watcher)
    watcher.timer = setTimeout(() => void check(), 1000)
  }
  async function controlImageGeneration(nodeId: string, generationId: string, action: 'pause' | 'resume') {
    const workflowId = viewportRef.current.workflowId
    const node = graphRef.current.nodes.find(item => item.id === nodeId)
    if (isAdminView() || node?.imageGeneration?.id !== generationId || node.imageGeneration.status !== 'running') throw new Error('图片任务状态已变化，请刷新后重试')
    const key = `${workflowId}:${nodeId}`
    const finish = imageRequestGate.current.begin(key)
    clearTimeout(imageWatchers.current.get(key)?.timer)
    imageWatchers.current.delete(key)
    try {
      const result = await controlImageGenerationRequest(workflowId, nodeId, generationId, action)
      if (result.id !== nodeId || result.imageGeneration?.id !== generationId) throw new Error('图片任务状态已变化，请刷新后确认')
      if (viewportRef.current.workflowId === workflowId && graphRef.current.nodes.find(item => item.id === nodeId)?.imageGeneration?.id === generationId) {
        setImageGenerationState(workflowId, nodeId, result.imageGeneration)
        if (result.imageGeneration.status === 'succeeded') applyGeneratedImage(workflowId, result)
      }
      return result
    } finally {
      finish()
      // One authoritative read also reconciles an action whose response was lost.
      if (viewportRef.current.workflowId === workflowId) watchGeneratedImage(nodeId)
    }
  }
  function setImageGenerationState(workflowId: string, nodeId: string, state: FlowNode['imageGeneration']) {
    if (viewportRef.current.workflowId !== workflowId) return
    setRemoteRunImages(previous => {
      if (previous.workflowId !== workflowId || !previous.nodes.some(node => node.id === nodeId && JSON.stringify(node.imageGeneration) !== JSON.stringify(state))) return previous
      return { ...previous, nodes: previous.nodes.map(node => node.id === nodeId ? { ...node, imageGeneration: state } : node) }
    })
    const current = graphRef.current.nodes.find(item => item.id === nodeId)
    if (!current || JSON.stringify(current.imageGeneration) === JSON.stringify(state)) return
    // Live server feedback is not a user edit. Queue movement must not trigger
    // full-canvas autosaves; keep any unrelated unsaved edits dirty.
    const next = graphRef.current.nodes.map(node => node.id === nodeId ? { ...node, imageGeneration: state } : node)
    const saved = lastSavedRef.current
    if (saved?.nodes === graphRef.current.nodes) lastSavedRef.current = { ...saved, nodes: next }
    graphRef.current = { ...graphRef.current, nodes: next }
    workflowGraph.syncNodes(next)
  }
  const imageAcceptedRevisions = useRef(new Map<string, string>())
  function applyGeneratedImage(workflowId: string, result: import('../../../api/workflow').ApiWfNode) {
    if (viewportRef.current.workflowId !== workflowId) return
    const current = graphRef.current.nodes.find(item => item.id === result.id)
    if (!current) return
    const patch = generatedImagePatch(current, result)
    if (!patch) return
    // 服务端只在原任务上追加结果；本块草稿自受理后未变时，结果即是服务器版本，
    // 继承其内容版本并视为已保存，不再为一张结果触发整图保存。
    const key = `${workflowId}:${result.id}`
    const accepted = imageAcceptedRevisions.current.get(key)
    const unchanged = !!result.taskRevision && !!accepted && current.taskRevision === accepted
    const clean = lastSavedRef.current?.nodes === graphRef.current.nodes
    commitNodeFields(result.id, unchanged ? { ...patch, taskRevision: result.taskRevision } : patch, false)
    if (!unchanged) return
    imageAcceptedRevisions.current.delete(key)
    if (clean && lastSavedRef.current) lastSavedRef.current = { ...lastSavedRef.current, nodes: graphRef.current.nodes }
  }
  function updateImageConfig(id: string, patch: Partial<NonNullable<FlowNode['image']>>, selectedModel?: ApiImageModel) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (node && !imageTaskLocked(id)) {
      const image = { ...node.image, ...patch }
      if (['aspectRatio', 'resolution', 'quality'].some(key => Object.hasOwn(patch, key))) rememberTaskModel(id, node.model, image, selectedModel)
      commitNodeFields(id, { image })
    }
  }
  async function selectImageVersion(id: string, versionId: string) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (!node || resultVersionLocked(id)) return
    const version = node.imageHistory?.find(item => item.id === versionId)
    if (!version) return
    const workflowId = viewportRef.current.workflowId, session = saveSessionRef.current, sequence = (imageVersionSelection.current.get(id) ?? 0) + 1
    imageVersionSelection.current.set(id, sequence)
    try {
      const stored = version.snapshotTruncated ? await fetchNodeResult(workflowId, id, versionId, AbortSignal.timeout(10000)) : undefined
      const full = stored?.imageHistory?.find(item => item.id === versionId && item.attachment.assetId === version.attachment.assetId) ?? (stored ? undefined : version)
      if (!full || full.snapshotTruncated) throw new Error('此版本的完整记录暂不可用，请在图片版本窗口重试。')
      const current = graphRef.current.nodes.find(item => item.id === id)
      if (saveSessionRef.current !== session || imageVersionSelection.current.get(id) !== sequence || !current || current.imageCurrentId !== node.imageCurrentId || resultVersionLocked(id)) return
      adoptNodeResult(id, { id: full.id, nodeId: id, createdAt: full.createdAt, output: '', assetId: full.attachment.assetId, imageVersion: full })
    } catch (error) { if (saveSessionRef.current === session && imageVersionSelection.current.get(id) === sequence) showToast(error instanceof Error ? error.message : '图片版本暂不可用，请重试。') }
  }
  function addImageReferences(id: string, items: NodeAttachment[]) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (!node || imageTaskLocked(id)) return false
    const references = [...new Map([...(node.image?.references ?? []), ...items].map(item => [item.assetId, item])).values()]
    const sizeError = imageReferenceError(collectImageReferences({ ...node, image: { ...node.image, references } }, graphRef.current.nodes, graphRef.current.edges), currentImageReferenceLimits(node))
    if (sizeError) { showToast(sizeError); return false }
    updateImageConfig(id, { references })
    return true
  }
  function currentImageReferenceLimits(node: FlowNode | undefined) {
    const model = userId ? imageModelCatalogs.current.get(userId)?.find(item => item.ref === node?.model) : undefined
    return imageReferenceLimits(model?.capabilities)
  }
  async function uploadImageFiles(id: string, files: File[], asReference = false): Promise<NodeAttachment[]> {
    if (imageTaskLocked(id)) throw new Error('当前图片任务正在执行，请完成后再修改素材。')
    const currentNode = graphRef.current.nodes.find(node => node.id === id)
    const currentRefs = asReference && currentNode ? collectImageReferences(currentNode, graphRef.current.nodes, graphRef.current.edges) : []
    const limits = asReference ? currentImageReferenceLimits(currentNode) : undefined
    const error = imageFileError(files, !asReference, limits) || (asReference ? imageReferenceError([...currentRefs, ...files], limits) : imageReferenceSizeError(files))
    if (error) throw new Error(error)
    const workflowId = viewportRef.current.workflowId, opening = openingRef.current
    taskImageUploadsRef.current++
    try {
      const uploaded: NodeAttachment[] = []
      for (const batch of asReference ? imageReferenceUploadBatches(files) : [files]) {
        const assets = await uploadAssets(ATTACH_DIR, batch, batch.map(file => file.name), 'rename')
        uploaded.push(...uploadedAttachmentNames(assets, batch))
        if (viewportRef.current.workflowId !== workflowId || opening !== openingRef.current) return []
      }
      const node = graphRef.current.nodes.find(item => item.id === id)
      if (!node || node.role !== 'image') return []
      const items = [...new Map(uploaded.map(item => [item.assetId, item])).values()]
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
      const added = uploadedAttachmentNames(assets, files)
      const seen = new Set((node.attachments ?? []).map((item) => item.assetId))
      commitNodeFields(id, { attachments: [...node.attachments ?? [], ...added.filter((item) => !seen.has(item.assetId))] })
      return added
    } finally { taskImageUploadsRef.current-- }
  }

  async function openAssetPicker() {
    await openAssetPickerInto(instrNodeId ?? inputNodeId)
  }

  async function openAssetPickerInto(nodeId: string | null, kind: '' | 'img' | 'video' | 'audio' = '', frame?: 'firstFrameAssetId' | 'lastFrameAssetId', asImageReference = false) {
    closeAssetPicker()
    pickerFrameRef.current = frame
    pickerImageReferenceRef.current = asImageReference
    attachForRef.current = nodeId
    pickerWorkflowRef.current = viewportRef.current.workflowId
    setPickerSel(new Map())
    picker.data.open(kind)
  }

  function closeAssetPicker() {
    const pending = pickerMentionRef.current
    pickerMentionRef.current = null
    setPickerForMention(false)
    setPickerForMatch(false)
    pickerSingleRef.current = false
    picker.data.close()
    pending?.cancel()
  }

  function openMentionAssetPicker(nodeId: string, accept: (items: NodeAttachment[]) => boolean, cancel: () => void, mode?: 'match') {
    void openAssetPickerInto(nodeId, 'img', undefined, true)
    pickerMentionRef.current = { accept, cancel }
    setPickerForMention(true)
    setPickerForMatch(mode === 'match')
    pickerSingleRef.current = mode === 'match'
  }

  function acceptMentionAssets(items: NodeAttachment[]) {
    const pending = pickerMentionRef.current
    if (!pending) return false
    if (pickerWorkflowRef.current !== viewportRef.current.workflowId) { closeAssetPicker(); return true }
    if (pending.accept(items)) {
      pickerMentionRef.current = null
      closeAssetPicker()
    }
    return true
  }

  function onPickerOverlayClick(e: ReactMouseEvent) {
    if (e.target === e.currentTarget) closeAssetPicker()
  }

  const onPickerDirChange = picker.data.changeDir
  const onPickerQChange = picker.data.changeQuery

  // 已选项存完整资产对象:切目录/搜索后仍保留之前的勾选
  function togglePickerItem(id: string) {
    setPickerSel((prev) => {
      const next = new Map(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        const item = pickerItems.find((a) => a.id === id)
        if (item) {
          if (pickerSingleRef.current || pickerFrameRef.current || !pickerImageReferenceRef.current && graphRef.current.nodes.find(node => node.id === attachForRef.current)?.role === 'image') next.clear()
          next.set(id, item)
        }
      }
      return next
    })
  }

  function attachPickerSelection(nodeId: string, items: NodeAttachment[]) {
    if (pickerImageReferenceRef.current) { addImageReferences(nodeId, items); return }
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
    if (acceptMentionAssets([...pickerSel.values()].map(attachmentOf))) return
    closeAssetPicker()
    if (!nodeId || pickerSel.size === 0 || pickerWorkflowRef.current !== viewportRef.current.workflowId) return
    attachPickerSelection(nodeId, [...pickerSel.values()].map(attachmentOf))
    showToast(`已从资产库添加 ${pickerSel.size} 个附件`)
  }

  // 双击某项 = 选中该项并立即确认(连同已勾选的其他项一起添加)。
  // 双击前的两次单击已把该项的勾选切换回原样,这里显式并入,不依赖勾选态。
  function confirmPickerItemNow(id: string) {
    const nodeId = attachForRef.current
    const item = pickerItems.find((a) => a.id === id)
    if (pickerMentionRef.current) {
      const chosen = pickerSingleRef.current ? new Map<string, ApiAsset>() : new Map(pickerSel)
      if (item) chosen.set(id, item)
      acceptMentionAssets([...chosen.values()].map(attachmentOf))
      return
    }
    closeAssetPicker()
    if (!nodeId || pickerWorkflowRef.current !== viewportRef.current.workflowId) return
    const chosen = pickerFrameRef.current || !pickerImageReferenceRef.current && graphRef.current.nodes.find(node => node.id === nodeId)?.role === 'image' ? new Map<string, ApiAsset>() : new Map(pickerSel)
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
        model: modelForNewTask({ role: 'work' }),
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
          ...settingsForNewTask({ role }),
          instructions: spec.instructions?.trim() ?? '',
          instr: '',
          input: spec.prompt.trim(),
          reads: [],
          writes: [],
          role,
        }
        if (role === 'image') node.image = { ...node.image, prompt: spec.prompt.trim(), references: [] }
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

  function modelForNewTask(seed: Partial<NodeSeed>) {
    return newTaskModel(seed, graphRef.current.nodes, isAdminView() ? {} : modelPreferences.current.read(userId), defaultModelRef)
  }

  function settingsForNewTask(seed: Partial<FlowNode>) {
    return newTaskSettings(seed, graphRef.current.nodes, isAdminView() ? {} : modelPreferences.current.read(userId), defaultModelRef, videoModels, userId ? imageModelCatalogs.current.get(userId) : undefined)
  }

  function rememberTaskModel(id: string, model: string, params?: FlowNode['image'] | VideoParams, imageModel?: ApiImageModel) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    const kind = node && taskModelKind(node)
    const selectedImage = imageModel?.ref === model ? imageModel : userId ? imageModelCatalogs.current.get(userId)?.find(item => item.ref === model) : undefined
    if (kind && !isAdminView()) modelPreferences.current.remember(userId, kind, model, params, selectedImage)
  }

  function addNodeAt(seed: NodeSeed, x: number, y: number, initialize = false, imagePresetId?: string | null) {
    if (initialize && !taskDefaults.ready) { showToast(taskDefaults.error || '正在读取初始化模板，请稍后再试'); return }
    const imagePreset = imagePresetId ? imageTaskPresets(taskDefaults.value).find(preset => preset.id === imagePresetId) : undefined
    if (imagePresetId && !imagePreset) { showToast('此图片分类已删除，请重新选择'); return }
    const io = seed.io ?? false
    let node: FlowNode = {
      id: newNodeId(),
      title: seed.title,
      titleSource: seed.titleSource ?? (seed === BLANK_SEED || Object.values(ROLE_SEEDS).includes(seed) ? 'auto' : 'user'),
      icon: seed.icon ?? 'custom',
      io,
      x,
      y,
      // 按用户和任务类型沿用最近使用的模型与参数，显式模板配置优先。
      ...settingsForNewTask(seed),
      // 任务指令是隐藏的 system/project context，和正文输入分开保存。
      instructions: seed.instructions ?? '',
      // 模板/旧数据仍可能把正文放在 instr；standaloneInput 会在 input 为空时兼容回落。
      instr: seed.instr ?? '',
      input: '',
      reads: [],
      writes: [],
      role: seed.role,
    }
    if (initialize && taskDefaults.value) node = applyTaskDefaults(node, taskDefaults.value)
    if (node.role === 'image' && imagePreset) node = applyImageTaskPreset(node, imagePreset, seed.title)
    if (node.role === 'image' && imagePresetId === null) node = clearImageTaskPrompt(node, seed.title)
    if (node.role === 'video') Object.assign(node, videoNodeDefaults(node, videoModels))
    posRef.current.set(node.id, { x, y })
    setNodes((prev) => [...prev, node])
    setSelected(node.id)
    setSelectedEdge(null)
    if (seed.role === 'image') {
      showToast(`已添加「${node.title}」图片块，可编辑提示词或添加参考图`)
      setSettingsOpen(true)
    } else if (seed.role === 'video') {
      showToast(`已添加「${seed.title}」块，请连接上游任务或填写输入`)
    } else {
      showToast(io ? `已添加「${seed.title}」直通块,单击可粘贴/查看内容` : `已添加节点「${seed.title}」，请连接上游任务或填写输入`)
    }
    return node.id
  }

  function addNode(seed: NodeSeed, initialize = false, imagePresetId?: string | null) {
    const wrap = wrapElRef.current
    const cx = wrap ? Math.round((-panRef.current.x + wrap.clientWidth / 2) / zoomRef.current) - 102 : 400
    const cy = wrap ? Math.round((-panRef.current.y + wrap.clientHeight / 2) / zoomRef.current) - 61 : 300
    addNodeAt(seed, cx, cy, initialize, imagePresetId)
  }

  function addCanvasNode(kind: NodeRole) { addNode(ROLE_SEEDS[kind], true) }
  function addCanvasImagePreset(id: string | null) { addNode(ROLE_SEEDS.image, true, id) }

  // 右键画布新建批量视频任务，落点取右键位置。
  function openCanvasBatch() {
    const position = ctxMenu?.kind === 'canvas' ? ctxMenu : canvasCenterPosition()
    setCtxMenu(null)
    batch.open({ worldX: position.worldX, worldY: position.worldY })
  }

  function openCanvasImageUpload() {
    if (!loaded || legacyRunStatus === 'running' || canvasUploads.isBusy()) {
      showToast('请等待画布载入、运行或上传完成')
      return
    }
    const position = ctxMenu?.kind === 'canvas' ? ctxMenu : canvasCenterPosition()
    canvasUploadTarget.current = { workflowId: wfId, sequence: canvasUploadEpoch.current, worldX: position.worldX, worldY: position.worldY }
    setCtxMenu(null)
    document.getElementById('wfCanvasImages')?.click()
  }

  function onCanvasImageInput(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    const target = canvasUploadTarget.current
    canvasUploadTarget.current = null
    if (files.length && target) canvasUploads.start(files, target)
  }

  function onCanvasImageDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = loaded && legacyRunStatus !== 'running' && !canvasUploads.isBusy() ? 'copy' : 'none'
  }

  function onCanvasImageDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.stopPropagation()
    const point = worldPointOf(event.clientX, event.clientY)
    canvasUploads.start(Array.from(event.dataTransfer.files), { workflowId: wfId, sequence: canvasUploadEpoch.current, worldX: point.x - NODE_W / 2, worldY: point.y - NODE_H / 2 })
  }

  function beginCanvasUploadMove(id: string) {
    if (isAdminView() || statePreview) return
    viewportRef.current.autoFit = false
    cancelPanAnimation()
    cancelDrag()
    return canvasUploads.beginMove(id)
  }

  function addBlankNode() {
    addNode(BLANK_SEED, true)
  }

  function updateTitle(id: string, title: string) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (node && (node.title !== title || node.titleSource !== 'user')) commitNodeFields(id, { title, titleSource: 'user' })
  }

  /* ---------- 画布上直接重命名任务块(双击标题 / 右键菜单触发) ---------- */

  function startRenameNode(id: string) {
    flushEditorDrafts()
    cancelPanAnimation()
    setSelected(id)
    setSelectedEdge(null)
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
    rememberTaskModel(id, model)
    commitNodeFields(id, { model })
  }

  // 视频块选择视频模型:与文本模型共用节点的 model 字段存引用,
  // 最近手选的模型按任务类型分别记录，不串入图片或文本任务。
  function updateVideoModelRef(id: string, model: string, suppliedModel?: ApiVideoModel) {
    const node = graphRef.current.nodes.find(item => item.id === id)
    if (!node) return
    const selectedModel = suppliedModel?.ref === model ? suppliedModel : videoModels.find(item => item.ref === model)
    const capabilities = videoModes(selectedModel)
    const capability = capabilities.find(mode => mode.id === node?.video?.mode) || capabilities.find(mode => mode.id === selectedModel?.defaultMode) || capabilities[0]
    const params = capability ? changeVideoMode(node?.video ?? {}, capability) : node?.video ?? {}
    const video = fillVideoDefaults(params, selectedModel)
    rememberTaskModel(id, model, video)
    commitNodeFields(id, { model, video })
  }

  // 更新视频生成参数(时长/宽高比/分辨率);全部清空时移除 video 字段
  function updateVideoParams(id: string, patch: Partial<VideoParams>) {
    const n = graphRef.current.nodes.find((n) => n.id === id)
    if (n) {
      const video = fillVideoDefaults({ ...n.video, ...patch }, videoModels.find(model => model.ref === n.model))
      if (Object.keys(patch).some(key => key !== 'firstFrameAssetId' && key !== 'lastFrameAssetId')) rememberTaskModel(id, n.model, video)
      commitNodeFields(id, { video })
    }
  }

  function setVideoMode(id: string, modeId: string) {
    const node = graphRef.current.nodes.find((n) => n.id === id)
    const mode = videoModes(videoModels.find((m) => m.ref === node?.model)).find((m) => m.id === modeId)
    if (!node || !mode) return
    flushEditorDrafts()
    const video = fillVideoDefaults(changeVideoMode(node.video ?? {}, mode), videoModels.find(model => model.ref === node.model))
    rememberTaskModel(id, node.model, video)
    commitNodeFields(id, { video })
  }

  function addMentionReferences(nodeId: string, items: NodeAttachment[], sourceId?: string) {
    const graph = graphRef.current
    const node = graph.nodes.find(item => item.id === nodeId)
    if (!node || !loaded || isAdminView() || statePreview || imageTaskLocked(nodeId) || referenceUploadRef.current) return false
    if (sourceId) {
      const source = graph.nodes.find(item => item.id === sourceId && item.id !== nodeId && item.role === 'image')
      if (!source || items.length !== 1 || currentImage(source)?.attachment.assetId !== items[0].assetId) {
        showToast('这张画布图片已变化，请重新选择。'); return false
      }
      return addCanvasReference(nodeId, sourceId)
    }
    try {
      const model = videoModels.find(item => item.ref === node.model)
      const patch = mentionReferencePatch(node, graph.nodes, graph.edges, items, model, currentImageReferenceLimits(node))
      if (Object.keys(patch).length) commitNodeFields(nodeId, patch)
      return true
    } catch (error) { showToast(error instanceof Error ? error.message : '参考图添加失败，请重试。'); return false }
  }

  function addCanvasReference(nodeId: string, sourceId: string, frame?: 'firstFrameAssetId' | 'lastFrameAssetId') {
    if (referenceUploadRef.current) return false
    const graph = graphRef.current
    const source = graph.nodes.find(n => n.id === sourceId && n.role === 'image')
    const target = graph.nodes.find(n => n.id === nodeId)
    const image = source && imageNodeReference(source)
    if (!target || !image || nodeId === sourceId) return false
    if (legacyRunStatus === 'running' || imageTaskLocked(nodeId)) return false
    try {
      if (target.role === 'image' || target.role === 'video') mentionReferencePatch(target, graph.nodes, graph.edges, [image], videoModels.find(model => model.ref === target.model), currentImageReferenceLimits(target))
      const linked = graph.edges.some(edge => edge.from === sourceId && edge.to === nodeId && edge.kind !== 'version')
      const connection = linked ? { nodes: graph.nodes, edges: graph.edges } : connectCanvasNodes(graph.nodes, graph.edges, sourceId, nodeId, 'right', 'left')
      if (!connection.nodes || !connection.edges) throw new Error(connection.error)
      const next = frame ? connection.nodes.map(node => node.id === nodeId ? { ...node, video: { ...node.video, [frame]: image.assetId } } : node) : connection.nodes
      workflowGraph.flush()
      graphRef.current = { nodes: next, edges: connection.edges }
      setNodes(next); setEdges(connection.edges); workflowGraph.flush()
      return true
    } catch (error) { showToast(error instanceof Error ? error.message : '参考图添加失败，请重试。'); return false }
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
    const model = videoModels.find(m => m.ref === graphRef.current.nodes.find(n => n.id === id)?.model)
    const canvasError = canvasVideoFileError(model, files)
    if (canvasError) throw new Error(canvasError)
    const limits = videoReferenceLimits(model)
    const error = referenceFileError(files, limits)
    if (error) throw new Error(error)
    const graph = graphRef.current
    if (collectVideoReferences(id, graph.nodes, graph.edges).length + files.length > limits.count) throw new Error(`参考图总数最多 ${limits.count} 张，请先移除多余图片。`)
    referenceUploadRef.current = true
    setReferenceUploadNodeId(id)
    setReferenceUploading(true)
    const workflowId = viewportRef.current.workflowId
    try {
      const uploaded = await uploadAssets(ATTACH_DIR, files, files.map((file) => file.name), 'rename')
      if (viewportRef.current.workflowId !== workflowId) return []
      const node = graphRef.current.nodes.find((n) => n.id === id)
      if (!node) return []
      const added = uploadedAttachmentNames(uploaded, files)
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
      setReferenceUploadNodeId('')
    }
  }

  function deleteNode(id: string) {
    setNodes((prev) => prev.filter((n) => n.id !== id))
    setEdges((prev) => prev.filter((e) => e.from !== id && e.to !== id))
    posRef.current.delete(id)
    setSelected(null)
  }

  /* ---------- 保存 / 运行 / 停止 ---------- */

  async function doSave(flushDrafts = true, explicit = true, timeout?: number) {
    if (!wfId || isAdminView() || statePreview) return false
    const session = saveSessionRef.current
    if (session.workflowId !== wfId) return false
    const snap = { name: wfName, nodes: flushDrafts ? flushEditorDrafts() : graphRef.current.nodes, edges: graphRef.current.edges, groups: workflowGraph.readGraph().groups }
    const saved = lastSavedRef.current
    const nodeVersions = savedNodeVersions(saved?.nodes ?? [])
    if (!saveInFlightRef.current && sameCanvasSaveSnapshot(saved, snap)) {
      savedSuccessfully(wfId)
      return true
    }
    if (!explicit && !saveInFlightRef.current && !session.canSubmit(snap, false)) return false
    const persist = async () => {
      if (saveSessionRef.current !== session) return false
      const saved = lastSavedRef.current
      if (sameCanvasSaveSnapshot(saved, snap)) {
        savedSuccessfully(wfId)
        return true
      }
      if (!session.canSubmit(snap, explicit)) return false
      try {
        const imageMerges = imageMerge.saveRequests({ nodes: snap.nodes, edges: snap.edges, groups: snap.groups ?? [] }, saved?.nodes ?? [])
        const saveVersions = { ...imageMerge.sourceVersions(imageMerges), ...queuedSaveNodeVersions(nodeVersions, snap.nodes, graphRef.current.nodes, saved?.nodes ?? [], snap.edges, graphRef.current.edges) }
        const persisted = await saveCanvasWithImageRecovery(snap, {
          save: snapshot => saveWorkflow(wfId, { ...snapshot, nodeVersions: saveVersions, ...(imageMerges.length ? { imageMerges } : {}), resultEdits: resultTextEdits(snapshot.nodes, saved?.nodes ?? []), deletedNodeIds: (saved?.nodes ?? []).filter(node => !snapshot.nodes.some(current => current.id === node.id)).map(node => node.id) }, timeout ? AbortSignal.timeout(timeout) : undefined),
          read: async () => {
            const detail = await getWorkflow(wfId, false, AbortSignal.timeout(10000))
            if (detail.workflow.id !== wfId) throw new Error('画布状态已变化')
            return detail.workflow.nodes
          },
          current: () => saveSessionRef.current === session && graphRef.current.nodes === snap.nodes,
        })
        if (saveSessionRef.current !== session) return true
        const next = mergeSavedNodeRevisions(mergeSavedImageSelections(graphRef.current.nodes, snap.nodes, persisted.nodes), snap.nodes, persisted.nodes)
        if (next !== graphRef.current.nodes) {
          graphRef.current = { ...graphRef.current, nodes: next }
          workflowGraph.syncNodes(next)
        }
        session.succeeded()
        lastSavedRef.current = mergeCanvasSavedBaseline(lastSavedRef.current, persisted, saveVersions)
        savedSuccessfully(wfId)
        setWfList((prev) => prev.map((w) => w.id === wfId ? { ...w, name: snap.name, nodeCount: snap.nodes.length, updatedAt: new Date().toISOString() } : w))
        return true
      } catch (err) {
        if (saveSessionRef.current === session) {
          session.rejected(snap, err instanceof ApiError ? err.code : undefined)
          reportSaveFailure(wfId, err, err instanceof ApiError && err.code === 60023 ? imageSaveIssueHint(snap.nodes) : '')
        } else showToast(`画布「${snap.name}」的修改未能保存`)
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
  const autosaveRef = useRef<{ dirty: () => boolean; save: () => void }>({ dirty: () => false, save: () => {} })
  useEffect(() => {
    graphRef.current = { nodes, edges }
    autosaveRef.current = {
      dirty: () => !statePreview && !isAdminView() && loaded && lastSavedRef.current !== null &&
        (editorDirtyRef.current.size > 0 || lastSavedRef.current.name !== wfName || lastSavedRef.current.nodes !== nodes || lastSavedRef.current.edges !== edges || lastSavedRef.current.groups !== groups),
      save: () => {
        if (!saving && canvasLeave.phase === 'idle') void doSave(true, false)
      },
    }
  })

  const saveBeforeLeave = useStableEvent(async () => {
    if (!loaded || !wfId || statePreview || isAdminView()) return true
    // 保存队列串行；等待期间仍可能有上传/草稿提交，退出前再次检查。
    for (let attempt = 0; attempt < 4; attempt++) {
      if (referenceUploadRef.current || taskImageUploadsRef.current || canvasUploads.isBusy()) {
        reportSaveFailure(wfId, new Error('素材仍在上传，请等待完成后重试保存'))
        return false
      }
      if (!await doSave()) return false
      await new Promise<void>(resolve => window.setTimeout(resolve, 0))
      if (!autosaveRef.current.dirty()) return true
    }
    reportSaveFailure(wfId, new Error('画布仍有新的修改，请重试保存'))
    return false
  })
  const canvasLeave = useCanvasLeaveGuard(saveBeforeLeave, saving)
  function retrySave() { revealSaveFailure(); void doSave() }

  // 自动保存:定时对比快照,有改动即静默落盘;关闭/刷新页面时若有未保存改动给出提醒
  useEffect(() => {
    const t = window.setInterval(() => {
      autosaveRef.current.save()
    }, AUTOSAVE_MS)
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (autosaveRef.current.dirty()) { e.preventDefault(); e.returnValue = '' }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      window.clearInterval(t)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [])

  function completedIndependentVideo(workflowId: string, nodeId: string, runId: string) {
    if (!videoRuns.isCurrent(workflowId) || videoRuns.get(nodeId)?.id !== runId || videoRuns.get(nodeId)?.status !== 'done') return
    const reads = videoResultReads.current
    reads.workflowId = workflowId; reads.nodes.add(nodeId)
    if (reads.timer) return
    const context = videoRuns.capture()
    reads.timer = setTimeout(() => {
      reads.timer = undefined
      const ids = new Set(reads.nodes); reads.nodes.clear()
      if (!videoRuns.matches(context)) return
      const saved = new Map(lastSavedRef.current?.nodes.map(node => [node.id, node.resultCurrentId]))
      const selections = new Map(workflowGraph.readGraph().nodes.filter(node => ids.has(node.id) && saved.has(node.id) && node.resultCurrentId === saved.get(node.id)).map(node => [node.id, node.resultCurrentId]))
      const requests = [...ids].flatMap(id => {
        const original = videoRuns.get(id)
        if (!original || original.status !== 'done') return []
        return [fetchVideoNodeResult(workflowId, id, original.id, AbortSignal.timeout(10000)).then(node =>
          videoRuns.matches(context) && videoRuns.get(id)?.id === original.id && node.id === id ? node : undefined)]
      })
      void Promise.allSettled(requests).then(results => {
        if (!videoRuns.matches(context)) return
        const remote = results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : [])
        if (!remote.length) return
        const graph = workflowGraph.readGraph()
        const next = mergeVideoResults(graph.nodes, remote, ids, selections)
        graphRef.current = { nodes: next, edges: graph.edges }
        workflowGraph.syncNodes(next)
      })
    }, 40)
  }

  function videoSubmissionJournal() {
    if (!userId) throw new Error('请登录后再提交视频任务。')
    try { return createVideoSubmissionJournal(userId, window.sessionStorage) }
    catch { throw new VideoSubmissionPendingError('浏览器无法保存提交编号，任务尚未发送。请检查浏览器存储后重试。') }
  }

  function acceptVideoSubmission(workflowId: string, nodeId: string, submissionId: string, receipt: ApiVideoSubmission, input?: IndependentVideoInput) {
    if (receipt.submissionId !== submissionId) throw new VideoSubmissionPendingError('提交回执编号不匹配，已保留原提交等待核对。')
    if (receipt.status === 'accepted' || receipt.status === 'failed') {
      if (input && videoRuns.isCurrent(workflowId)) {
        const versions = { ...receipt.revisions, ...(receipt.nodeRevision ? { [nodeId]: receipt.nodeRevision } : {}) }
        const next = mergeSavedNodeRevisions(graphRef.current.nodes, input.nodes, applySavedNodeRevisions(input.nodes, versions))
        if (next !== graphRef.current.nodes) { graphRef.current = { ...graphRef.current, nodes: next }; workflowGraph.syncNodes(next) }
        lastSavedRef.current = acknowledgeVideoInput(lastSavedRef.current, input, receipt)
      }
    }
    if (receipt.status === 'accepted' && receipt.runId) {
      try { videoSubmissionJournal().clear(workflowId, nodeId, submissionId) } catch { /* 已确认的原运行继续跟踪，清理失败仍保留原编号保护后续提交。 */ }
      return receipt.runId
    }
    if (receipt.status === 'failed') {
      videoSubmissionJournal().clear(workflowId, nodeId, submissionId)
      throw new Error(receipt.message || '此任务未受理，请检查设置后重新发送。')
    }
    throw new VideoSubmissionPendingError(receipt.message || VIDEO_SUBMISSION_REVIEW_MESSAGE)
  }

  function imageSubmissionJournal() {
    if (!userId) throw new Error('请登录后再提交图片任务。')
    try { return createImageSubmissionJournal(userId, window.sessionStorage) }
    catch { throw new VideoSubmissionPendingError('浏览器无法保存提交编号，任务尚未发送。请检查浏览器存储后重试。') }
  }

  // 本站受理编号只用于去重与核对；accepted 后按原 img_ 跟踪执行、费用与结果。
  function acceptImageSubmission(workflowId: string, nodeId: string, submissionId: string, receipt: ApiImageSubmission, input?: IndependentImageInput) {
    if (receipt.submissionId !== submissionId) throw new VideoSubmissionPendingError('提交回执编号不匹配，已保留原提交等待核对。')
    const versions: Record<string, string> = { ...receipt.revisions, ...(receipt.nodeRevision ? { [nodeId]: receipt.nodeRevision } : {}) }
    if ((receipt.status === 'accepted' || receipt.status === 'failed') && input?.node && viewportRef.current.workflowId === workflowId) {
      const sent = [input.node, ...input.sources]
      const graph = workflowGraph.readGraph()
      const clean = cleanAfterAcknowledge(lastSavedRef.current, { nodes: graphRef.current.nodes, edges: graphRef.current.edges, groups: graph.groups }, sent, nodeId, input.edges)
      const next = mergeSavedNodeRevisions(graphRef.current.nodes, sent, applySavedNodeRevisions(sent, versions))
      if (next !== graphRef.current.nodes) { graphRef.current = { ...graphRef.current, nodes: next }; workflowGraph.syncNodes(next) }
      lastSavedRef.current = acknowledgeVideoInput(lastSavedRef.current, { node: input.node, nodes: sent, edges: input.edges, expanded: new Set([nodeId]) }, receipt)
      if (clean && lastSavedRef.current) lastSavedRef.current = { ...lastSavedRef.current, nodes: graphRef.current.nodes, edges: graphRef.current.edges }
    }
    if (receipt.status === 'accepted' && receipt.generationId) {
      try { imageSubmissionJournal().clear(workflowId, nodeId, submissionId) } catch { /* 原任务继续按 img_ 跟踪。 */ }
      if (versions[nodeId]) imageAcceptedRevisions.current.set(`${workflowId}:${nodeId}`, versions[nodeId])
      return receipt.generationId
    }
    if (receipt.status === 'failed') {
      imageSubmissionJournal().clear(workflowId, nodeId, submissionId)
      throw new Error(receipt.message || '此任务未受理，请检查设置后重新发送。')
    }
    throw new VideoSubmissionPendingError(receipt.message || undefined)
  }

  // 普通单图片独立提交：只保存当前块与直接参考来源草稿，不整图保存、不读取或检查整张画布。
  // 丢失回执只按原编号核对，绝不自动换新编号再次发送。
  async function submitIndependentImage(nodeId: string): Promise<string> {
    const workflowId = viewportRef.current.workflowId
    if (!loaded || !workflowId || isAdminView() || statePreview) throw new Error('当前画布暂不能提交图片任务。')
    const journal = imageSubmissionJournal(), previous = journal.read(workflowId, nodeId)
    if (previous) {
      try {
        const receipt = await getNodeImageSubmission(workflowId, nodeId, previous.submissionId, AbortSignal.timeout(10000))
        return acceptImageSubmission(workflowId, nodeId, previous.submissionId, receipt)
      } catch (error) {
        if (journal.read(workflowId, nodeId)) throw new VideoSubmissionPendingError(error instanceof VideoSubmissionPendingError ? error.message : undefined)
        throw error
      }
    }
    const scope = independentImageInput(nodeId, graphRef.current.nodes, graphRef.current.edges)
    flushTaskDrafts(new Set([nodeId, ...scope.sources.map(source => source.id)]))
    const input = independentImageInput(nodeId, graphRef.current.nodes, graphRef.current.edges)
    if (!input.node) throw new Error('要生成的图片任务已被删除或类型已变化，请重新选择。')
    const submissionId = crypto.randomUUID(), body = imageSubmissionRequest(submissionId, input)
    journal.begin(workflowId, nodeId, submissionId)
    try {
      const receipt = await submitNodeImage(workflowId, nodeId, body, AbortSignal.timeout(30000))
      return acceptImageSubmission(workflowId, nodeId, submissionId, receipt, input)
    } catch (error) {
      if (error instanceof ApiError && definiteVideoSubmissionRejection(error.code, error.status)) {
        journal.clear(workflowId, nodeId, submissionId)
        throw error
      }
      if (!journal.read(workflowId, nodeId)) throw error
      try {
        const receipt = await getNodeImageSubmission(workflowId, nodeId, submissionId, AbortSignal.timeout(10000))
        return acceptImageSubmission(workflowId, nodeId, submissionId, receipt, input)
      } catch (reviewError) {
        if (!journal.read(workflowId, nodeId)) throw reviewError
        throw new VideoSubmissionPendingError(reviewError instanceof VideoSubmissionPendingError ? reviewError.message : undefined)
      }
    }
  }

  // 刷新后只读核对本账号、本画布的未决图片编号；受理即跟踪原任务，不重新发送。
  async function recoverImageSubmissions(workflowId: string) {
    if (!userId || viewportRef.current.workflowId !== workflowId) return
    let records: ReturnType<ReturnType<typeof createImageSubmissionJournal>['list']>
    try { records = imageSubmissionJournal().list(workflowId) } catch { return }
    for (let offset = 0; offset < records.length; offset += 4) {
      if (viewportRef.current.workflowId !== workflowId) return
      await Promise.allSettled(records.slice(offset, offset + 4).map(async record => {
        const receipt = await getNodeImageSubmission(workflowId, record.nodeId, record.submissionId, AbortSignal.timeout(10000))
        if (viewportRef.current.workflowId !== workflowId) return
        if (acceptImageSubmission(workflowId, record.nodeId, record.submissionId, receipt)) watchGeneratedImage(record.nodeId)
      }))
    }
  }

  async function recoverVideoSubmissions(workflowId: string) {
    if (!userId || !videoRuns.isCurrent(workflowId)) return
    let records: ReturnType<ReturnType<typeof createVideoSubmissionJournal>['list']>
    try { records = videoSubmissionJournal().list(workflowId) } catch { return }
    for (let offset = 0; offset < records.length; offset += 4) {
      if (!videoRuns.isCurrent(workflowId)) return
      await Promise.allSettled(records.slice(offset, offset + 4).map(async record => {
        const context = videoRuns.capture()
        try {
          const receipt = await getNodeVideoSubmission(workflowId, record.nodeId, record.submissionId, AbortSignal.timeout(10000))
          if (!videoRuns.matches(context)) return
          const runId = acceptVideoSubmission(workflowId, record.nodeId, record.submissionId, receipt)
          if (runId) videoRuns.watch(record.nodeId, runId, true)
        } catch (error) {
          if (!videoRuns.matches(context)) return
          let unresolved = true
          try { unresolved = !!videoSubmissionJournal().read(workflowId, record.nodeId) } catch { /* 本机记录异常继续保留核对状态。 */ }
          videoRuns.report(record.nodeId, unresolved
            ? { label: '提交待核对', message: error instanceof VideoSubmissionPendingError ? error.message : VIDEO_SUBMISSION_REVIEW_MESSAGE, tone: 'paused' }
            : { label: '提交失败', message: errMsg(error, '此任务未受理，请检查设置后重新发送。'), tone: 'error' })
        }
      }))
    }
  }

  async function submitIndependentVideo(nodeId: string, current: () => boolean, retryRunId?: string): Promise<string | undefined> {
    const workflowId = viewportRef.current.workflowId
    if (!current() || !loaded || !workflowId || isAdminView() || statePreview) return
    if (legacyRunStatus === 'running' || runStartPendingRef.current) throw new Error('当前分支正在运行，请完成后再提交视频。')
    const journal = videoSubmissionJournal(), previous = journal.read(workflowId, nodeId)
    if (previous) {
      try {
        const outcome = await resolvePreviousVideoSubmission({ submissionId: previous.submissionId, current,
          read: () => getNodeVideoSubmission(workflowId, nodeId, previous.submissionId, AbortSignal.timeout(10000)),
          resolve: () => resolveNodeVideoSubmission(workflowId, nodeId, previous.submissionId, AbortSignal.timeout(10000)),
          clear: () => journal.clear(workflowId, nodeId, previous.submissionId),
          hasPending: () => !!journal.read(workflowId, nodeId) })
        if (!current()) return
        if (outcome.kind === 'stale') return
        if (outcome.kind === 'receipt') return acceptVideoSubmission(workflowId, nodeId, previous.submissionId, outcome.submission)
      } catch (error) {
        if (!current()) return
        if (journal.read(workflowId, nodeId)) throw new VideoSubmissionPendingError(error instanceof VideoSubmissionPendingError ? error.message : VIDEO_SUBMISSION_REVIEW_MESSAGE)
        throw error
      }
    }
    // 原节点重试只使用原任务快照；不保存新草稿或重传参考素材。
    if (retryRunId) {
      const before = videoRuns.get(nodeId)?.id
      try {
        const signal = AbortSignal.timeout(30000)
        const receipt = await (isCanvasVideoRun(retryRunId) ? retryCanvasVideo(workflowId, retryRunId, signal) : retryBrowserVideo(workflowId, retryRunId, signal))
        return receipt.runId
      } catch (error) {
        if (!current()) return
        try {
          const accepted = await fetchVideoRuns(workflowId, AbortSignal.timeout(10000), [nodeId])
          if (!current()) return
          const original = accepted.find(run => run.videoNodeId === nodeId && run.id !== before)
          if (original) return original.id
        } catch { /* 未知的原节点重试不自动再次派发。 */ }
        throw new Error(errMsg(error, '原任务重试回执尚待核对'), { cause: error })
      }
    }
    if (referenceUploadRef.current && (!referenceUploadNodeId || referenceUploadNodeId === nodeId)) throw new Error('此任务的参考素材仍在上传，请等待完成。')
    let input = independentVideoInput(nodeId, videoInputIndex, runStates)
    flushTaskDrafts(new Set(input.nodes.map(node => node.id)))
    const graph = graphRef.current
    input = independentVideoInput(nodeId, graph.nodes === nodes && graph.edges === edges ? videoInputIndex : createVideoInputIndex(graph.nodes, graph.edges), runStates)
    const check = checkIndependentVideo(input, videoModels)
    if (check.issues.length) { setRunCheck(check); throw new Error('此任务仍有未完成的配置，请查看检查结果。') }
    if (!input.node || !current()) return
    rememberTaskModel(nodeId, input.node.model, input.node.video ?? {})
    const submissionId = crypto.randomUUID(), body = videoSubmissionRequest(submissionId, input)
    journal.begin(workflowId, nodeId, submissionId)
    try {
      const receipt = await submitNodeVideo(workflowId, nodeId, body, AbortSignal.timeout(30000))
      if (!current()) return
      return acceptVideoSubmission(workflowId, nodeId, submissionId, receipt, input)
    } catch (error) {
      if (!current()) return
      if (error instanceof ApiError && definiteVideoSubmissionRejection(error.code, error.status)) {
        journal.clear(workflowId, nodeId, submissionId)
        throw error
      }
      // 只核对原受理编号，查询失败或不存在仍保留未知记录，禁止第二次 POST。
      if (!journal.read(workflowId, nodeId)) throw error
      try {
        const receipt = await getNodeVideoSubmission(workflowId, nodeId, submissionId, AbortSignal.timeout(10000))
        if (!current()) return
        return acceptVideoSubmission(workflowId, nodeId, submissionId, receipt, input)
      } catch (reviewError) {
        if (!current()) return
        if (!journal.read(workflowId, nodeId)) throw reviewError
        throw new VideoSubmissionPendingError(reviewError instanceof VideoSubmissionPendingError ? reviewError.message : VIDEO_SUBMISSION_REVIEW_MESSAGE)
      }
    }
  }

  // 轮询运行状态。wfIdArg 必须显式传入:applyDetail 恢复轮询时 state 里的 wfId 还是旧值,
  // 定时器闭包一旦捕获旧 id 会永远查错工作流。
  function startPolling(wfIdArg: string, rid: string, preserveLocalDefinition = false) {
    cancelPollRef.current()
    cancelPollRef.current = pollRun(wfIdArg, rid, (dto) => {
      for (const [id, state] of Object.entries(dto.states)) {
        if (state.status === 'done' && state.generationId === `${rid}:${id}` && graphRef.current.nodes.some(n => n.id === id && n.resultCurrentId)) commitNodeFields(id, { resultCurrentId: '' }, false)
      }
      if (dto.reset) setRunStates(dto.states)
      else if (Object.keys(dto.states).length) setRunStates((prev) => ({ ...prev, ...dto.states }))
      void hydrateOpenOutput(dto.states)
      setRunStatus(dto.status as RunStatus)
      if (dto.status !== 'running') {
        // A text task may have planned image blocks while the run was finishing.
        // Reload only the definition so live run states stay intact.
        const expected = activeRunRef.current
        const graphAtRead = workflowGraph.readGraph()
        const savedAtRead = lastSavedRef.current
        const dirtyAtRead = editorDirtyRef.current.size > 0 || saveInFlightRef.current != null
          || savedAtRead?.nodes !== graphAtRead.nodes || savedAtRead?.edges !== graphAtRead.edges || savedAtRead?.groups !== graphAtRead.groups
        if (!preserveLocalDefinition) void getWorkflow(wfIdArg).then((detail) => {
          if (activeRunRef.current !== expected) return
          const current = workflowGraph.readGraph()
          if (!dirtyAtRead && current === graphAtRead && lastSavedRef.current === savedAtRead && !saveInFlightRef.current && !editorDirtyRef.current.size) {
            syncWorkflowDefinition(detail)
            return
          }
          // Completion must not replace image drafts/parameters/results saved or
          // edited while the video was running. Only append newly planned nodes;
          // nodes deleted locally are excluded using both saved snapshots.
          const known = new Set([...current.nodes, ...(savedAtRead?.nodes ?? []), ...(lastSavedRef.current?.nodes ?? [])].map(node => node.id))
          const added = detail.workflow.nodes.filter(node => !known.has(node.id))
          if (!added.length) return
          const addedIds = new Set(added.map(node => node.id))
          const ids = new Set([...current.nodes, ...added].map(node => node.id))
          const nextEdges = detail.workflow.edges.filter(edge => (addedIds.has(edge.from) || addedIds.has(edge.to)) && ids.has(edge.from) && ids.has(edge.to))
          graphRef.current = { nodes: [...current.nodes, ...added], edges: [...current.edges, ...nextEdges] }
          workflowGraph.resetGraph({ ...graphRef.current, groups: current.groups })
          for (const node of added) if (node.imageGeneration?.status === 'running') watchGeneratedImage(node.id, true)
        }).catch(() => undefined)
        showToast(dto.status === 'done' ? '本次运行已完成' : dto.status === 'failed' ? '本次运行结束:存在失败任务' : '已停止')
      }
    })
  }
  // Read only activity fields: another tab's definition must not overwrite the
  // current editor draft, node positions, parameters or reference selection.
  async function refreshRunAvailability(workflowId: string, from: string, mode: 'downstream' | 'single') {
    const videoTicket = videoRuns.capture()
    const context = activeRunRef.current
    const before = new Map(graphRef.current.nodes.map(node => [node.id, node.imageGeneration]))
    const detail = await getWorkflow(workflowId)
    if (activeRunRef.current !== context || context.workflowId !== workflowId) return undefined
    const localIds = new Set(graphRef.current.nodes.map(node => node.id))
    setRemoteRunImages({ workflowId, nodes: detail.workflow.nodes.filter(node => !localIds.has(node.id) && imageRunActive(node)).map(node => ({ id: node.id, title: node.title, role: node.role, imageGeneration: node.imageGeneration })) })
    for (const node of detail.workflow.nodes) {
      if (node.role !== 'image') continue
      const local = graphRef.current.nodes.find(item => item.id === node.id)
      // Ignore a stale read when this page started/updated a job during GET.
      if (local && local.imageGeneration !== before.get(node.id)) continue
      setImageGenerationState(workflowId, node.id, node.imageGeneration)
      if (node.imageGeneration?.status === 'succeeded') applyGeneratedImage(workflowId, node)
      if (imageRunActive(node)) watchGeneratedImage(node.id, !local)
    }
    videoRuns.reconcile(videoRunSnapshots(detail), videoTicket)
    const run = singleVideoLastRun(detail) ? undefined : detail.lastRun
    if (run?.status === 'running') {
      activeRunRef.current = { workflowId, runId: run.id }
      setRunId(run.id); setRunStatus('running'); setRunStates(run.states)
      startPolling(workflowId, run.id, true)
    }
    const scope = executionNodeIds(graphRef.current.nodes, graphRef.current.edges, from, mode)
    const activeVideo = videoRunSnapshots(detail).find(value => value.status === 'running')
    return (activeVideo ? `视频任务正在运行，请完成后再运行其他分支。` : '') || runActivityReason(detail.workflow.nodes, run, scope) || runActivityReason(graphRef.current.nodes, undefined, scope)
  }

  // 必须从明确的任务启动，只运行当前任务或当前及下游。
  async function startRunFlow(from: string, mode: 'downstream' | 'single' = 'downstream', retryRunId?: string) {
    if (!from.trim()) return
    const candidate = graphRef.current.nodes.find(node => node.id === from)
    if (mode === 'single' && candidate?.role === 'video' && !candidate.mediaDisplayOnly) {
      if (!loaded || isAdminView() || statePreview || legacyRunStatus === 'running' || runStartPendingRef.current) return
      const originalRetry = !!retryRunId && isCanvasVideoRun(retryRunId)
      if (!originalRetry && referenceUploadRef.current && (!referenceUploadNodeId || referenceUploadNodeId === from)) { showToast('此任务的参考素材仍在上传'); return }
      setRunCheck(null)
      videoRuns.submit(from, retryRunId)
      return
    }
    if (referenceUploadRef.current) { showToast('请等待参考图上传完成'); return }
    if (taskImageUploadsRef.current) { showToast('请等待粘贴图片上传完成'); return }
    if (!wfId || runStatus === 'running' || runStartPendingRef.current || videoRuns.isSubmitting()) return
    flushEditorDrafts()
    const busyReason = runActivityReason(graphRef.current.nodes, undefined, executionNodeIds(graphRef.current.nodes, graphRef.current.edges, from, mode))
    if (busyReason) { showToast(busyReason); return }
    const check = checkWorkflow(graphRef.current.nodes, graphRef.current.edges, runStates, models, videoModels, { from, mode, retryRunId })
    if (check.issues.length) { setRunCheck(check); return }
    setRunCheck(null)
    runStartPendingRef.current = true
    setRunStarting(true)
    const workflowId = wfId
    const context = activeRunRef.current
    try {
      setRunFeedback({ workflowId, nodeId: from, message: { label: '正在提交', message: '正在保存提示词并提交任务。' } })
      if (!(await doSave())) {
        if (activeRunRef.current === context) setRunFeedback({ workflowId, nodeId: from, message: { label: '提交失败', message: '保存未成功，任务尚未提交，请重试。', tone: 'error' } })
        return
      }
      // 保存期间切走时不再启动旧工作流，防止异步请求串入新画布。
      if (activeRunRef.current !== context) return
      const waiting = await refreshRunAvailability(workflowId, from, mode)
      if (waiting === undefined) return
      if (waiting) { setRunFeedback(null); showToast(waiting); return }
      const execute = executionNodeIds(graphRef.current.nodes, graphRef.current.edges, from, mode)
      const lastVideo = graphRef.current.nodes.findLast(node => execute.has(node.id) && taskModelKind(node) === 'video')
      if (lastVideo) rememberTaskModel(lastVideo.id, lastVideo.model, lastVideo.video ?? {})
      const { runId: rid } = await (retryRunId ? retryBrowserVideo(workflowId, retryRunId) : runWorkflow(workflowId, from, mode))
      if (activeRunRef.current !== context) return
      // 同步服务端定义后，再按本次明确的执行范围初始化状态。
      try {
        const latest = await getWorkflow(workflowId)
        if (activeRunRef.current !== context) return
        syncWorkflowDefinition(latest)
      } catch {
        // 运行已启动；暂时沿用本地图并继续轮询。
      }
      activeRunRef.current = { workflowId, runId: rid }
      videoRuns.reset(workflowId)
      setRunFeedback(null)
      openingRef.current++
      const queued = initialRunStates(graphRef.current.nodes, graphRef.current.edges, runStates, from, mode)
      setRunId(rid)
      setRunStatus('running')
      setRunStates(queued)
      if (from && mode === 'single') showToast(graphRef.current.nodes.find(node => node.id === from)?.role === 'video' ? '在当前视频块生成，已有结果保留，可从右上角查看' : '仅运行当前任务，上下游任务保留原结果')
      startPolling(workflowId, rid)
    } catch (err) {
      if (activeRunRef.current !== context) return
      if (err instanceof ApiError && err.code === 60004) {
        setRunFeedback(null)
        try {
          const waiting = await refreshRunAvailability(workflowId, from, mode)
          if (waiting !== undefined) showToast(waiting || '任务状态已更新，请稍后再次点击生成。')
        } catch { if (activeRunRef.current.workflowId === workflowId) showToast('当前画布仍有任务在运行，暂未获取到最新状态，请稍后再试。') }
      } else setRunFeedback({ workflowId, nodeId: from, message: { label: '提交失败', message: errMsg(err, '启动运行失败'), tone: 'error' } })
    } finally {
      runStartPendingRef.current = false
      setRunStarting(false)
      setRunFeedback(previous => previous?.workflowId === workflowId && previous.nodeId === from && previous.message.label === '正在提交' ? null : previous)
    }
  }

  function closeRunCheck() { runCheckRefreshSequence.current++; setRunCheck(null) }
  async function refreshRunCheck() {
    if (!runCheck || runCheck.refreshing) return
    const sequence = ++runCheckRefreshSequence.current
    const workflowId = wfId, intent = runCheck.intent
    const candidate = graphRef.current.nodes.find(node => node.id === intent.from)
    if (intent.mode === 'single' && candidate?.role === 'video' && !candidate.mediaDisplayOnly) {
      flushTaskDrafts(new Set(independentVideoInput(candidate.id, videoInputIndex, runStates).nodes.map(node => node.id)))
      setRunCheck({ ...runCheck, refreshing: true, feedback: '正在核对此任务的模型和参考素材…' })
      try {
        const nextVideoModels = await listVideoModels()
        if (sequence !== runCheckRefreshSequence.current || viewportRef.current.workflowId !== workflowId) return
        setVideoModels(nextVideoModels.list)
        const graph = graphRef.current
        const input = independentVideoInput(candidate.id, createVideoInputIndex(graph.nodes, graph.edges), runStates)
        const result = checkIndependentVideo(input, nextVideoModels.list)
        setRunCheck({ ...result, feedback: result.issues.length ? `已重新检查，仍有 ${result.issues.length} 项需要处理；请按下方提示定位任务。` : '已重新检查，所有问题已解决。' })
      } catch (error) {
        if (sequence === runCheckRefreshSequence.current) setRunCheck(previous => previous ? { ...previous, refreshing: false, feedback: errMsg(error, '重新检查失败，请重试') } : null)
      }
      return
    }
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
          commitNodeFields(node.id, { attachments: node.attachments, imageHistory: node.imageHistory, imageCurrentId: node.imageCurrentId }, false)
        }
        if (node.imageGeneration?.status === 'running') watchGeneratedImage(node.id, !local)
      }
      setModels(nextModels)
      setVideoModels(nextVideoModels.list)
      const result = checkWorkflow(graphRef.current.nodes, graphRef.current.edges, runStates, nextModels, nextVideoModels.list, intent)
      setRunCheck({ ...result, feedback: result.issues.length ? `已重新检查，仍有 ${result.issues.length} 项需要处理；请按下方提示定位任务。` : '已重新检查，所有问题已解决。' })
    } catch (error) {
      if (sequence === runCheckRefreshSequence.current) setRunCheck(previous => previous ? { ...previous, refreshing: false, feedback: errMsg(error, '重新检查失败，请重试') } : null)
    }
  }
  function runAfterCheck() { if (runCheck) void startRunFlow(runCheck.intent.from, runCheck.intent.mode, runCheck.intent.retryRunId) }
  function locateRunIssue(id: string) { closeRunCheck(); setInstrNodeId(null); setInputNodeId(null); focusTask(id); void openNodeDetails(id) }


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

  const canvasRetryChoice = useCanvasRetryChoice(wfId, () => viewportRef.current.workflowId, (nodeId, sourceRunId) => { void startRunFlow(nodeId, 'single', sourceRunId) })

  // Confirmed canvas review failures offer an explicit choice, never auto-retry.
  function rerunOnlyNode(id: string) {
    const candidate = graphRef.current.nodes.find(node => node.id === id)
    if (!id || !candidate) return
    if (candidate.role === 'video' && !candidate.mediaDisplayOnly) {
      let pending = true
      try { pending = !!videoSubmissionJournal().read(viewportRef.current.workflowId, id) } catch { /* 交给独立入口显示本机记录保护，不能改用旧审核任务操作。 */ }
      if (pending) { void startRunFlow(id, 'single'); return }
    }
    const owned = videoRuns.get(id)
    const sourceRunId = owned?.id ?? activeRunRef.current.runId
    if (!isAdminView() && !statePreview && isCanvasVideoRun(sourceRunId) && isCanvasReviewFailure(owned?.states[id] ?? runStates[id])) {
      void canvasRetryChoice.open(id, sourceRunId)
      return
    }
    void startRunFlow(id, 'single')
  }

  function onNodeResumeClick(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    resumeFromNode(id)
  }

  // 文本卡片运行当前及已有连线下游；视频仅在当前节点追加生成结果。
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

  /* ---------- 产出落地 ---------- */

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



  async function stopPausedVideo(nodeId: string) {
    if(batch.locked&&batch.batch?.items.some(item=>item.nodeId===nodeId)&&['doubao_prepare_all','canvas_protocol_batch'].includes(batch.batch.mode??'')&&!isAdminView()&&loaded){
      const item=batch.batch.items.find(i=>i.nodeId===nodeId)
      if(!item)throw Error('任务不属于当前批次，请刷新状态后重试。')
      if(['done','cancelled'].includes(item.status))return
      await batch.stopItem(nodeId);return
    }
    const tracked = videoRuns.get(nodeId)
    if (tracked?.status === 'running' && !isAdminView() && loaded) {
      const workflowId = viewportRef.current.workflowId
      flushEditorDrafts()
      await stopRun(workflowId, tracked.id)
      if (videoRuns.isCurrent(workflowId) && videoRuns.get(nodeId)?.id === tracked.id) videoRuns.wake(nodeId)
      return
    }
    const active = activeRunRef.current
    const canvasActive = isCanvasVideoRun(active.runId) && runStatus === 'running' && ['queued', 'running'].includes(runStates[nodeId]?.status ?? '')
    if (isAdminView() || !loaded || !active.workflowId || !(active.runId.startsWith('br_') || isCanvasVideoRun(active.runId)) || !(canvasActive || videoTaskPaused(runStates[nodeId], runStatus))) {
      throw new Error('任务状态已变化，请刷新后重试。')
    }
    // Stop only this recorded run. Keep local edits while the terminal status
    // arrives; ending a browser wait never resubmits or discards the draft.
    flushEditorDrafts()
    cancelPollRef.current()
    try { await stopRun(active.workflowId, active.runId) }
    finally {
      if (activeRunRef.current === active) startPolling(active.workflowId, active.runId, true)
    }
  }

  async function retryRejectedVideo(nodeId: string, sourceRunId: string) {
    const active = activeRunRef.current
    if (isCanvasVideoRun(sourceRunId)) {
      const tracked = videoRuns.get(nodeId)
      if (!isAdminView() && loaded && !statePreview && isCanvasReviewFailure(tracked?.id === sourceRunId ? tracked.states[nodeId] : active.runId === sourceRunId ? runStates[nodeId] : undefined)) {
        await canvasRetryChoice.open(nodeId, sourceRunId)
        return
      }
      if (tracked?.id === sourceRunId && tracked.status === 'running') {
        if (isAdminView() || !loaded || !canvasVideoPaused(tracked.states[nodeId]?.videoProgress?.phase)) throw new Error('任务状态已变化，请刷新后重试。')
        await resumeCanvasVideo(sourceRunId)
        if (videoRuns.get(nodeId)?.id === sourceRunId) videoRuns.wake(nodeId)
        return
      }
      if (isAdminView() || !loaded || active.runId !== sourceRunId || !canvasVideoPaused(runStates[nodeId]?.videoProgress?.phase) || !videoTaskPaused(runStates[nodeId], runStatus)) throw new Error('任务状态已变化，请刷新后重试。')
      await resumeCanvasVideo(sourceRunId)
      if (activeRunRef.current === active) startPolling(active.workflowId, active.runId, true)
      return
    }
    const state = runStates[nodeId]
    if (isAdminView() || !loaded || state?.status !== 'failed' || state.videoFailureCode !== 'content_review' || state.videoRetryRunId !== sourceRunId) {
      throw new Error('任务状态已变化，请刷新后重试。')
    }
    await startRunFlow(nodeId, 'single', sourceRunId)
  }

  /* ---------- 派生视图数据 ---------- */

  const modelNames = useMemo(() => new Map(models.map((m) => [m.ref, m.name])), [models])
  const videoModelNames = useMemo(() => new Map(videoModels.map((m) => [m.ref, m.name])), [videoModels])
  function adoptNodeResult(id: string, item: NodeResult) {
    if (!loaded || isAdminView() || statePreview || legacyRunStatus === 'running' || resultVersionLocked(id)) return false
    flushEditorDrafts()
    const node = graphRef.current.nodes.find(n => n.id === id)
    if (!node) return false
    commitNodeFields(id, resultAdoption(node, item))
    if (item.state) setRunStates(previous => node.role === 'video' && previous[id]?.status === 'failed' ? previous : ({ ...previous, [id]: item.state! }))
    if (node.role !== 'video') showToast(node.role === 'image' && item.imageVersion?.prompt === undefined ? '已采用此图片版本' : '已采用此结果，提示词与生成参数已恢复')
    return true
  }
  function resultVersionLocked(id: string) {
    if (imageTaskLocked(id)) return true
    try { return !!videoSubmissionJournal().read(viewportRef.current.workflowId, id) || !!imageSubmissionJournal().read(viewportRef.current.workflowId, id) }
    catch { return true }
  }
  function addResultToCanvas(id: string, item: NodeResult) {
    if (legacyRunStatus === 'running' || !item.assetId) return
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
  function batchSeed():FlowNode {
    let node:FlowNode={id:'',title:'',icon:ROLE_SEEDS.video.icon??'custom',io:ROLE_SEEDS.video.io??false,x:0,y:0,...settingsForNewTask(ROLE_SEEDS.video),instructions:'',instr:'',input:'',reads:[],writes:[],role:'video'}
    if(taskDefaults.value)node=applyTaskDefaults(node,taskDefaults.value)
    return node
  }
  function appendVideoBatch(created:FlowNode[],group:import('./types').FlowGroup){
    created.forEach(n=>posRef.current.set(n.id,{x:n.x,y:n.y}))
    setNodes(previous=>[...previous,...created]);setGroups(previous=>[...previous,group])
    // 分组框已标出整批任务，不再叠加多选框；整批移动使用分组标题栏。
    setMultiSelected(new Set());setSelected(null);setInputNodeId(null)
    requestAnimationFrame(()=>focusTask(created[0].id))
  }
  const batchVisual=useRef<{workflowId:string;id:string;completed:string;loading:boolean;tracking:boolean}>({workflowId:'',id:'',completed:'',loading:false,tracking:false})
  const acceptVideoBatch=useStableEvent((value:VideoBatch)=>{
    if(!wfId||activeRunRef.current.workflowId!==wfId)return
    if(batchVisual.current.workflowId!==wfId||batchVisual.current.id!==value.id)batchVisual.current={workflowId:wfId,id:value.id,completed:'',loading:false,tracking:false}
    const ticket=batchVisual.current
    const terminalKey=(item:VideoBatch['items'][number])=>`${item.nodeId}:${item.runId??''}:${item.status}`
    const completed=value.items.filter(i=>['done','failed','cancelled'].includes(i.status)).map(terminalKey).join(',')
    const running=value.items.find(i=>i.status==='running'&&i.runId)
    // 只有批次真正在派发/执行时画布才处于运行中；暂停或只剩待核对项时不锁编辑栏，也不显示无效的停止按钮。
    const tracking=batchOccupiesCanvas(value)
    setBatchRunActive(tracking)
    ticket.tracking=tracking
    for (const item of value.items) if(item.runId && ['running','dispatching','submitting','pending'].includes(item.status)) videoRuns.watch(item.nodeId,item.runId)
    if(!completed||ticket.completed===completed||ticket.loading)return
    ticket.loading=true
    const context=activeRunRef.current
    const selections=new Map(graphRef.current.nodes.map(n=>[n.id,n.resultCurrentId]))
    const videoTicket=videoRuns.capture()
    const applied=new Set(ticket.completed.split(','))
    void getWorkflow(wfId).then(detail=>{
      if(activeRunRef.current!==context||activeRunRef.current.workflowId!==wfId||batchVisual.current!==ticket)return
      const ids=new Set(value.items.filter(i=>['done','failed','cancelled'].includes(i.status)&&!applied.has(terminalKey(i))).map(i=>i.nodeId))
      videoRuns.reconcile(videoRunSnapshots(detail),videoTicket)
      const states={...currentResultStates(detail.workflow.nodes,detail.lastRun?.states??{}),...batchFailureStates(value,detail.workflow.nodes,detail.lastRun??undefined)}
      setRunStates(previous=>({...previous,...Object.fromEntries(Object.entries(states).filter(([id])=>ids.has(id)))}))
      // 仅合并服务端产物；保留本地提示词、布局、参数、素材及其他节点。
      workflowGraph.syncNodes(previous=>mergeVideoResults(previous,detail.workflow.nodes,ids,selections))
      ticket.completed=completed
      if(activeRunRef.current===context&&!running&&detail.lastRun?.status!=='running'&&!singleVideoLastRun(detail))setRunStatus((detail.lastRun?.status??'idle') as RunStatus)
    }).catch(()=>undefined).finally(()=>{ticket.loading=false})
  })
  const batch=useCanvasBatch({workflowId:wfId,userId,enabled:loaded&&!isAdminView()&&!statePreview,nodes,edges,groups,models:videoModels,readGraph:workflowGraph.readGraph,seed:batchSeed,makeId:newNodeId,center:canvasCenterPosition,append:appendVideoBatch,update:setNodes,save:doSave,flush:flushEditorDrafts,onBatch:acceptVideoBatch,locate:focusTask})
  function imageMergeBlocked(ids: readonly string[]) {
    if (!loaded || !wfId || !userId || isAdminView() || statePreview) return '当前画布不能合并图片。'
    if (legacyRunStatus === 'running' || runStarting || runStartPendingRef.current || saving || saveInFlightRef.current) return '请等待当前提交或保存完成后再合并图片。'
    if (referenceUploadRef.current || taskImageUploadsRef.current || canvasUploads.isBusy() || canvasUploads.previews.some(preview => preview.status === 'ready')) return '素材仍在上传或等待放置，请完成素材操作后再合并图片。'
    const graph = workflowGraph.readGraph(), activeBatch = batchActiveNodeIds(batch.batch, batch.locked)
    try {
      const videoJournal = videoSubmissionJournal(), imageJournal = imageSubmissionJournal()
      for (const id of ids) {
        const node = graph.nodes.find(item => item.id === id), run = videoRuns.get(id)
        if (!node) return '参与合并或受影响的任务已不存在，请重新核对。'
        if (['running', 'queued'].includes(runStates[id]?.status ?? '') || node.imageGeneration?.status === 'running' || run?.status === 'running' || videoRuns.isSubmitting(id) || activeBatch.has(id)
          || videoJournal.read(wfId, id) || imageJournal.read(wfId, id)) return `任务「${node.title}」正在处理或提交结果待核对，请先完成核对后再合并。`
      }
    } catch { return '相关任务的本机提交记录无法核对，请保留记录并稍后重试。' }
    return ''
  }
  async function applyImageMerge(plan: ImageMergePlan) {
    workflowGraph.flush()
    graphRef.current = { nodes: plan.graph.nodes, edges: plan.graph.edges }
    setNodes(plan.graph.nodes); setEdges(plan.graph.edges); setGroups(plan.graph.groups); workflowGraph.flush()
    posRef.current = new Map(plan.graph.nodes.map(node => [node.id, { x: node.x, y: node.y }]))
    openingRef.current++; inspectionSequence.current++
    setSelected(plan.targetIds[0] ?? null); setMultiSelected(new Set(plan.targetIds.length > 1 ? plan.targetIds : [])); setSelectedEdge(null)
    setCtxMenu(null); setSettingsOpen(false); setInputNodeId(null); setInstrNodeId(null); setMention(null); setMediaPreviewNodeId(null)
    return doSave(false)
  }
  const imageMerge = useImageMerge({ scope: `${userId ?? 0}:${wfId}`, entry: canvasEntry, readGeneration: () => saveSessionRef.current, readScope: () => loaded && viewportRef.current.workflowId && userId && !isAdminView() && !statePreview ? `${userId}:${viewportRef.current.workflowId}` : '',
    readGraph: workflowGraph.readGraph, prepare: () => doSave(), flushDrafts: flushEditorDrafts, blocked: imageMergeBlocked, apply: applyImageMerge, makeId: newNodeId,
    notify: showToast, videoModels, imageLimits: currentImageReferenceLimits })
  function mergeSelectedImages() {
    const graph = workflowGraph.readGraph(), ids = multiSelected.size ? [...multiSelected] : selected ? [selected] : []
    imageMerge.openSelection(selectedImages(graph.nodes, new Set(ids)).map(node => node.id), selected ?? undefined)
  }
  function mergeContextImages() {
    const menu = ctxMenu
    setCtxMenu(null)
    if (menu?.kind === 'node' && menu.nodeRole === 'image') imageMerge.openSameName(menu.nodeId)
    else mergeSelectedImages()
  }
  const videoRunIds = useMemo(() => new Map([...videoRuns.runs].map(([id, run]) => [id, run.id])), [videoRuns.runs])
  const resultHistory = useNodeResults(wfId, nodes, edges, runId, runStates, legacyRunStatus, { adopt: adoptNodeResult, add: addResultToCanvas, canAdopt: loaded && !isAdminView() && !statePreview && !runStarting, isLocked: resultVersionLocked }, historyIndexed, videoRunIds)
  function viewContextImageVersions(event: ReactMouseEvent<HTMLButtonElement>) {
    const id = ctxMenu?.nodeId
    setCtxMenu(null)
    if (id && graphRef.current.nodes.some(node => node.id === id && node.role === 'image')) resultHistory.open(event, id)
  }
  const selectCanvasSearchSource = useMemo(createCanvasSearchSource, [])
  const canvasSearchIndex = useMemo(() => selectCanvasSearchSource(wfId, nodes, upstreamIdsByNode, runStates, runId), [selectCanvasSearchSource, wfId, nodes, upstreamIdsByNode, runStates, runId])
  const loadCanvasSearchDetails = useStableEvent(() => loadCanvasSearchIndex(wfId, nodes, nodeById, upstreamIdsByNode, runStates, runId))
  const agentScope = useStableEvent(() => `${userId}:${viewportRef.current.workflowId}:${canvasEntry}`)
  const agentSnapshot = useStableEvent(() => ({ name: wfName, graph: workflowGraph.readGraph(), states: runStates,
    selected: [...new Set([...(selected ? [selected] : []), ...multiSelected])],
    visible: workflowGraph.readGraph().nodes.filter(node => { const box = nodeGeometry(node.id); if (!box) return false; const z = zoomRef.current, p = panRef.current, size = viewportRef.current.size; return box.x*z+p.x < size.width && (box.x+box.width)*z+p.x > 0 && box.y*z+p.y < size.height && (box.y+box.height)*z+p.y > 0 }).slice(0,50).map(node => node.id),
  }))
  const agentSummarize = useStableEvent(() => summarizeCanvas(agentSnapshot()))
  const agentSelectedTitles = [...new Set([...(selected ? [selected] : []), ...multiSelected])].map(id => nodeById.get(id)?.title).filter(Boolean)
  const agentBlocked = useStableEvent(() => !loaded || !wfId || isAdminView() || statePreview ? '当前画布只读或尚未打开，不能应用操作' : canvasLeave.phase!=='idle' || batch.opened || canvasMutationRef.current || runStarting || runStartPendingRef.current || runStatus === 'running' || referenceUploadRef.current || taskImageUploadsRef.current || canvasUploads.isBusy() ? '请等待画布切换、提交、生成或上传结束后再修改画布' : '')
  const agentSeed = useStableEvent((kind: NodeRole, id: string): FlowNode => {
    const seed = ROLE_SEEDS[kind]
    return { id, role: kind, title: seed.title, icon: seed.icon ?? 'custom', io: seed.io ?? false, x:0, y:0, ...settingsForNewTask(seed), instructions: seed.instructions ?? '', instr: seed.instr ?? '', input:'', reads:[], writes:[] }
  })
  const agentValidateNode = useStableEvent((node: FlowNode, command: Extract<CanvasCommand, {type:'create_node'|'update_node'}>) => validateCanvasParameters(node, command, { text:models, video:videoModels, image:userId ? imageModelCatalogs.current.get(userId) ?? [] : [] }))
  const agentExecuteCommand = useStableEvent((command: CanvasCommand, aliases: Map<string,string>) => {
    const resolve = (id: string) => aliases.get(id) ?? id
    const graph = workflowGraph.readGraph(); graphRef.current = { nodes:graph.nodes, edges:graph.edges }
    switch(command.type) {
      case 'create_node': {
        const kind = command.kind === 'text' ? 'work' : command.kind, center = canvasCenterPosition(), position = command.position ?? {x:center.worldX,y:center.worldY}
        const id = addNodeAt(ROLE_SEEDS[kind],position.x,position.y)
        if (!id) throw new Error('创建任务失败')
        if(agentHistorySelection.current)agentHistorySelection.current={...agentHistorySelection.current,node:id,edge:null}
        if (command.id) aliases.set(command.id,id)
        graphRef.current = { nodes:workflowGraph.readGraph().nodes, edges:workflowGraph.readGraph().edges }
        agentExecuteCommand({ type:'update_node',id,title:command.title,input:command.input,model:command.model,params:command.params },aliases)
        break
      }
      case 'update_node': {
        const id = resolve(command.id), node = graph.nodes.find(item=>item.id===id); if (!node) throw new Error('任务已不存在')
        if (command.title !== undefined) updateTitle(id,command.title)
        if (command.model !== undefined) { if (node.role==='video') updateVideoModelRef(id,command.model); else if (node.role==='image') updateImageModel(id,command.model); else updateModel(id,command.model) }
        if (command.input !== undefined) { if (node.role==='image') updateImageConfig(id,{prompt:command.input}); else updateInput(id,command.input) }
        if (command.params) { if (node.role==='video') updateVideoParams(id,command.params); else if (node.role==='image') updateImageConfig(id,command.params) }
        break
      }
      case 'connect': { const connected=connectCanvasNodes(graph.nodes,graph.edges,resolve(command.from),resolve(command.to),'right','left'); if (!connected.nodes || !connected.edges) throw new Error(connected.error); setNodes(connected.nodes); setEdges(connected.edges); break }
      case 'disconnect': disconnectReference(resolve(command.to),resolve(command.from)); break
      case 'delete_nodes': performRemoveNodes(new Set(command.ids.map(resolve))); if(agentHistorySelection.current)agentHistorySelection.current={...agentHistorySelection.current,node:null,nodes:[]}; break
      case 'group': createGroupFor(command.ids.map(resolve),command.name); break
      case 'arrange': arrangeNodes(); break
      case 'focus': focusTask(resolve(command.id)); if(agentHistorySelection.current)agentHistorySelection.current={...agentHistorySelection.current,node:resolve(command.id),edge:null}; break
      case 'select': { const ids=command.ids.map(resolve);setSelected(null);setSelectedEdge(null);setMultiSelected(new Set(ids));if(agentHistorySelection.current)agentHistorySelection.current={node:null,edge:null,nodes:ids};break }
    }
  })
  const agentTransaction = useStableEvent((apply:()=>void) => {
    workflowGraph.flush()
    const beforeSelection={node:selected,edge:selectedEdge,nodes:[...multiSelected]},beforeView=snapshotViewport(panRef.current,zoomRef.current,viewportRef.current.size)
    agentHistorySelection.current=beforeSelection
    try { return workflowGraph.transact(apply,{viewport:()=>snapshotViewport(panRef.current,zoomRef.current,viewportRef.current.size),selection:()=>agentHistorySelection.current??beforeSelection}) }
    catch(error){const restored=restoreViewport(beforeView,viewportRef.current.size);panRef.current=restored.pan;zoomRef.current=restored.zoom;setSelected(beforeSelection.node);setSelectedEdge(beforeSelection.edge);setMultiSelected(new Set(beforeSelection.nodes));applyView();throw error}
    finally {
      agentHistorySelection.current=null
      const graph = workflowGraph.readGraph(); graphRef.current={nodes:graph.nodes,edges:graph.edges}; edgesRef.current=graph.edges
      posRef.current=new Map(graph.nodes.map(node=>[node.id,{x:node.x,y:node.y}]))
      for (const node of graph.nodes) positionNode(node.id)
      redrawCanvasEdges(); setSettingsOpen(false);setInputNodeId(null);setInstrNodeId(null);setMention(null)
    }
  })
  const agentUndo = useStableEvent((id:string) => { const blocked=agentBlocked();if(blocked)throw new Error(blocked); if(!id)throw new Error('此组只包含视图操作，没有可撤销的内容修改');travelGraph(false,id) })
  // 助手预览“在画布上定位”：只移动视图到这些任务，不改选中、分组折叠和画布内容。
  // 助手面板覆盖在画布上层，任务放进未被面板遮住的最大空白区域。
  const agentLocate = useStableEvent((ids: string[], avoid?: ScreenRect) => {
    const wrap = wrapElRef.current, wanted = new Set(ids)
    const targets = graphRef.current.nodes.filter(node => wanted.has(node.id))
    if (!wrap || !targets.length) return
    cancelPanAnimation()
    viewportRef.current.autoFit = false
    const region = freeCanvasRegion(wrap.getBoundingClientRect(), avoid)
    const fitted = fitViewportNodes(targets, { width: region.width, height: region.height }, [], [])
    panRef.current = { x: fitted.pan.x + region.x, y: fitted.pan.y + region.y }
    zoomRef.current = fitted.zoom
    applyView()
  })
  // 切换画布或离开页面时清除助手留下的任务描边。
  useEffect(() => () => highlightCanvasNodes(null), [wfId])
  const agentExecute = useStableEvent(async (call: import('../../../api/agent').AgentCall) => {
    if (call.name !== 'canvas.apply_commands') return executeCanvasRead(call, { snapshot: agentSnapshot, scope: agentScope, searchIndex: loadCanvasSearchDetails })
    const scope=agentScope()
    if (userId && !imageModelCatalogs.current.has(userId)) { const models=await listImageModels(); if(scope!==agentScope())throw new Error('画布已切换'); imageModelCatalogs.current.set(userId,models.list) }
    flushEditorDrafts(); workflowGraph.flush()
    const host:CommandHost={scope:agentScope,graph:workflowGraph.readGraph,blocked:agentBlocked,locked:resultVersionLocked,seed:agentSeed,validateNode:agentValidateNode,flushDrafts:flushEditorDrafts,transact:agentTransaction,execute:agentExecuteCommand,undo:agentUndo,save:()=>doSave()}
    return createCanvasCommandBus(host).preview(call.arguments.commands)
  })
  const scopedVideoHint = runActivityReason(nodes, { status: legacyRunStatus, states: workflowRunStates })
  const baseNodeViews = useMemo(() => buildNodeViews({ nodes, nodeById, upstreamIdsByNode, runStates, runStatus, runId, videoRuns: videoRuns.runs, videoSubmitting: videoRuns.submitting, exclusiveRunStatus: legacyRunStatus, videoActivityHint: scopedVideoHint, referenceUploadingNodeId: referenceUploading ? referenceUploadNodeId : '', selected, multiSelected, settingsOpen, instrNodeId, inputNodeId, renamingNodeId, modelNames, videoModelNames, imageSizes, edges }), [nodes, nodeById, upstreamIdsByNode, runStates, runStatus, runId, videoRuns.runs, videoRuns.submitting, legacyRunStatus, scopedVideoHint, referenceUploading, referenceUploadNodeId, selected, multiSelected, settingsOpen, instrNodeId, inputNodeId, renamingNodeId, modelNames, videoModelNames, imageSizes, edges])
  const liveNodeViews = useMemo(() => baseNodeViews.map(node => withVideoSubmissionFeedback({...node,resultCount:resultHistory.ready || node.role === 'image' || node.role === 'video' ? (resultHistory.results.get(node.id)?.length ?? 0) : undefined}, videoRuns.feedback.get(node.id) ?? (runFeedback?.workflowId === wfId && runFeedback.nodeId === node.id ? runFeedback.message : undefined))), [baseNodeViews,resultHistory.results,resultHistory.ready,runFeedback,wfId,videoRuns.feedback])
  const nodeViews = useMemo(() => {
    if(statePreview)return taskStatePreviewViews(liveNodeViews)
    return batchNodeViews(liveNodeViews,batch.batch,batch.locked)
  }, [statePreview, liveNodeViews,batch.locked,batch.batch])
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
  const outlineIds = useMemo(() => new Set([...multiSelected].filter(id => nodeViewById.has(id) && !foldedNodes.has(id))), [multiSelected, nodeViewById, foldedNodes])
  const { setSelectionEl, repaintSelection, setSelecting, retainSelectionRect, insideSelection } = useSelectionOutline(outlineIds, nodeGeometry)
  const ctxImageIds = new Set(ctxMenu?.kind === 'selection' ? ctxMenu.nodeIds : ctxMenu?.kind === 'node' && ctxMenu.nodeId ? [ctxMenu.nodeId] : [])
  const ctxImages = selectedImages(nodes, ctxImageIds)


  // 资产库选择器的展示数据(缩略图地址在这里拼好,组件不碰网络层)
  const pickerViews = pickerItems.map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    dir: a.dir,
    thumb: a.kind === 'img' ? assetPreviewUrl(a.id, 256) : '',
    version: a.previewVersion ?? a.updatedAt,
    selected: pickerSel.has(a.id),
  }))

  const routingBoxes = useMemo(() => canvasNodeBoxes(nodes, imageSizes), [nodes, imageSizes])
  const routedEdges = useMemo(() => routeCanvasEdges(edges, routingBoxes, groups), [edges, routingBoxes, groups])
  const edgeViews: EdgeView[] = useMemo(() => edges.map((e, index) => {
    const fromSt = runStates[e.from]?.status
    const toSt = runStates[e.to]?.status
    let kind: EdgeView['kind'] = ''
    if (toSt === 'running' && !videoTaskPaused(runStates[e.to], runStatus)) kind = 'active'
    else if (fromSt === 'done' && (toSt === 'done' || toSt === 'running')) kind = 'done'
    return {
      ...routedEdges[index], kind, version: e.kind === 'version', selected: selectedEdge === e,
      inputHighlighted: e.kind !== 'version' && (selected === e.to || multiSelected.has(e.to)),
    }
  }), [edges, routedEdges, runStates, runStatus, selectedEdge, selected, multiSelected])

  const doneCount = nodes.filter((n) => runStates[n.id]?.status === 'done').length
  const wfStateText =
    runStatus === 'running'
      ? nodeViews.some(node => node.videoPaused) ? '已暂停 · 等待处理' : `运行中 · ${doneCount}/${nodes.length}`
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
      thumb: a.kind === 'img' ? assetPreviewUrl(a.assetId) : '',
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
    batch,
    imageMerge,
    canMergeImages: loaded && !!wfId && !!userId && !isAdminView() && !statePreview && legacyRunStatus !== 'running',
    mergeSelectedImages,
    mergeContextImages,
    viewContextImageVersions,
    agentRegistration: { page: 'storyboard-flow', scope: `${userId}:${wfId}:${canvasEntry}`, canvasId: wfId,
      label: `当前画布「${wfName}」${agentSelectedTitles.length ? ` · 已选 ${agentSelectedTitles.length} 个任务：${agentSelectedTitles.slice(0,3).join('、')}` : ''}`, readOnlyReason: isAdminView() ? '只读代看仅可问答；模型费用和聊天记录均归管理员本人，不能修改被查看用户的画布' : statePreview ? '样式示例只支持问答' : '',
      launcherPanelKey: [settingsNodeView?.id, instrNodeId, resultHistory.viewer?.inlineVideo ? '' : resultHistory.viewer?.nodeId].filter(Boolean).join('|'),
      summarize: agentSummarize, execute: agentExecute, mentions: () => workflowGraph.readGraph().nodes.map(node => ({ id: node.id, title: node.title })),
      selectionCount: agentSelectedTitles.length, locate: agentLocate, highlight: highlightCanvasNodes,
      openCanvas: isAdminView() || statePreview ? undefined : (id: string) => { void switchWorkflow(id) },
      requestLeave: isAdminView() || statePreview ? undefined : canvasLeave.request,
    } satisfies AgentRegistration,
    saveFailure: isAdminView() || statePreview ? '' : saveFailure,
    unsavedReason: isAdminView() || statePreview ? '' : unsavedReason,
    dismissSaveFailure, revealSaveFailure, retrySave, canvasLeave,
    browserVideoOpen, openBrowserVideo, closeBrowserVideo,
    canvasVideoOpen, openCanvasVideo, closeCanvasVideo,
    taskDefaultsOpen, openTaskDefaults, closeTaskDefaults, savedTaskDefaults, loadedTaskDefaults: taskDefaults.accept, canSetTaskDefaults: !!userId && !isAdminView(),
    taskDefaultsValue: taskDefaults.value, loadedTaskDefaultsCatalog: taskDefaults.acceptCatalog,
    taskDefaultsCatalog: { ...(loaded ? { text: { items: models, loadedAt: 0 }, video: { items: videoModels, loadedAt: 0 } } : {}), ...taskDefaults.catalog },
    userId,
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
    runCheckRunning: runCheck?.intent.mode === 'single' && nodeById.get(runCheck.intent.from)?.role === 'video' ? legacyRunStatus === 'running' || imageTaskLocked(runCheck.intent.from) : runStatus === 'running',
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
    canvasUploadBlocked: legacyRunStatus === 'running',
    saving,
    runStarting,
    runActivityHint: runActivityReason([...nodes, ...(remoteRunImages.workflowId === wfId ? remoteRunImages.nodes.filter(node => !nodeById.has(node.id)) : [])], { status: runStatus, states: runStates }),
    arrangeNodes,
    deleteConfirm,
    confirmDelete,
    cancelDelete: () => setDeleteConfirm(null),
    stopPausedVideo,
    retryRejectedVideo,
    canvasRetryChoice,
    canRetryVideo: loaded && !!wfId && !isAdminView(),
    canStopVideo: loaded && !!wfId && !isAdminView() && ([...videoRuns.runs.values()].some(run=>run.status==='running')||runId.startsWith('br_')||isCanvasVideoRun(runId)||['doubao_prepare_all','canvas_protocol_batch'].includes(batch.batch?.mode??'')),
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
    insertConnectedImageRef,
    insertUpstreamRef,
    removeAttachment,
    disconnectReference,
    previewReferenceMatch,
    confirmReferenceMatch,
    imageSubjectSuggestions,
    imageSubjectEditor: subjectEditorIds ? nodes.filter(node => subjectEditorIds.includes(node.id)) : null,
    closeImageSubjectEditor: () => setSubjectEditorIds(null),
    saveImageSubjects,
    canDisconnectReferences: loaded && !!wfId && !isAdminView() && legacyRunStatus !== 'running' && !referenceUploading,
    mentionOpenFor,
    mentionItems,
    mentionActive,
    setMentionMenuEl,
    setInstrEditorEl,
    resultTextSources,
    updateResultText,
    saveResultText: () => doSave(),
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
    cacheImageModelCatalog,
    updateImageModel,
    prepareImageGeneration,
    applyGeneratedImage,
    setImageGenerationState,
    watchGeneratedImage,
    readImageGeneration,
    submitImage: submitIndependentImage,
    controlImageGeneration,
    imageTaskLocked,
    saveImageDraft: () => doSave(),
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
    pickerLoadingMore: picker.loadingMore,
    pickerNext: picker.next,
    pickerTotal: picker.total,
    pickerError: picker.error,
    pickerViewKey: picker.viewKey,
    pickerPreviews: picker.previews,
    loadMorePicker: picker.data.loadMore,
    retryPicker: picker.data.retry,
    refreshPicker: picker.data.refresh,
    pickerSelCount: pickerSel.size,
    pickerForMention,
    pickerForMatch,
    openMentionAssetPicker,
    addMentionReferences,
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
    canvasSearchIndex,
    loadCanvasSearchDetails,
    canvasGroups,
    groups,
    selectionCount: multiSelected.size || (selected ? 1 : 0),
    selectionTools: {
      enabled: loaded && !!wfId && !isAdminView() && runStatus !== 'running',
      mode: selectionMode,
      imageCount: selectedImages(nodes, multiSelected.size ? multiSelected : new Set(selected ? [selected] : [])).length,
      category: selectionImageCategory(selectedImages(nodes, multiSelected.size ? multiSelected : new Set(selected ? [selected] : []))),
      onToggle: toggleSelectionMode,
      onCategory: setSelectedImageCategory,
      onSubject: openImageSubjectEditor,
      onMerge: mergeSelectedImages,
      mergeEnabled: loaded && !!wfId && !isAdminView() && !statePreview && legacyRunStatus !== 'running' && !imageMerge.busy,
    } satisfies CanvasSelectionTools,
    ctxClassification: {
      enabled: loaded && !!wfId && !isAdminView() && runStatus !== 'running',
      imageCount: ctxImages.length,
      category: selectionImageCategory(ctxImages),
      onCategory: setSelectedImageCategory,
      onSubject: openImageSubjectEditor,
    },
    createGroup,
    renameGroup,
    toggleGroup,
    dissolveGroup,
    onGroupMouseDown,
    edgeViews,
    connecting,
    zoomIn,
    zoomOut,
    zoomReset,
    statePreview, previewSection, focusPreviewSection, selectPreviewNode,
    setWrapEl,
    setWorldEl,
    setGhostEl,
    setAlignmentEl,
    setMarqueeEl,
    setSelectionEl,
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
    ctxCanRun: contextNodeView?.role === 'video' ? !contextNodeView.runDisabled && !contextNodeView.videoActivityHint : runStatus !== 'running',
    ctxCanSmartRename: loaded && !!wfId && !isAdminView(),
    ctxCanViewMedia: nodeViews.some((node) => node.id === ctxMenu?.nodeId && node.mediaItems.length > 0),
    ctxCanDownloadMedia: !!canvasDownloadTarget(ctxMenu?.nodeId),
    ctxDownloadAssetId: canvasDownloadTarget(ctxMenu?.nodeId)?.assetId,
    downloads,
    downloadResult,
    downloadPreviewMedia,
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
    ctxAddImagePreset, addCanvasImagePreset, imagePresets: imageTaskPresets(taskDefaults.value),
    addCanvasNode,
    ctxSaveTemplate,
    openCanvasImageUpload,
    openCanvasBatch,
    onCanvasImageInput,
    onCanvasImageDragOver,
    onCanvasImageDrop,
    canvasImageUploading: canvasUploads.uploading,
    canvasUploadPreviews: canvasUploads.previews,
    retryCanvasUpload: canvasUploads.retry,
    dismissCanvasUpload: canvasUploads.dismiss,
    cancelCanvasUpload: canvasUploads.cancel,
    canvasUploadDrag: { begin: beginCanvasUploadMove, move: canvasUploads.move, end: canvasUploads.endMove, point: worldPointOf },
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
    ctxSmartRename,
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
    // 多工作流管理
    wfList,
    canvasMenuBusy,
    refreshCanvasList: setWfList,
    restoredCanvas,
    trashCanvas,
    createNewWorkflow,
    workflowChoices: workflowSelectOptions(wfList),
    onWfSelect,
    // 续跑与产出落地
    resumeFromNode,
    rerunOnlyNode,
    runNodeBranch,
    onNodeRunClick,
    onNodeResumeClick,
    ctxResume,
    saveOutputToAsset,
    nodes,
    // 提示词引用编辑器
    setPromptEditorEl,
    onPromptEditorInput,
    stripInputBlankLines,
    formatInputSentences,
    preserveInputSelection,
    // 提示
    toast,
    showToast,
  }
}
