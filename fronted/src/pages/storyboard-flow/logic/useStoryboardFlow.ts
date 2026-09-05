// storyboard-flow 页面主 hook:集中管理工作流定义、画布交互、运行轮询与弹层状态。
// 画布的几何写入(节点位移、世界变换、拖拽中的连线重绘)全部走回调式 ref + 命令式 DOM,
// 不经过 React 渲染,以满足本项目的 React Compiler lint 约束并保证拖拽流畅。
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ChangeEvent as ReactChangeEvent,
  ClipboardEvent as ReactClipboardEvent,
	DragEvent as ReactDragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react'
import {
  caretRectIn,
  chipHtml,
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
  fetchRun,
  fetchRunHistory,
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
import type { ApiModel, ApiRun, ApiTemplate, ApiVideoModel, ApiWfListItem, ApiWorkflowDetail } from '../../../api/workflow'
import { usePanelResize } from '../../../hooks/usePanelResize'
import { NODE_H, NODE_W, edgePath, edgePathTo, fmtDuration, fmtTokens, wouldCycle } from './graph'
import { BLANK_SEED, DEFAULT_WORKFLOW_NAME, ROLE_SEEDS, STATE_TEXT } from './library'
import type { NodeSeed } from './library'
import type {
  AiDialogState,
  CtxMenuState,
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
  NodeView,
  RunStatus,
  VideoModelForm,
  VideoParams,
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


const SIDEBAR_W_KEY = 'mojian-flow-sidebar-w'
const DRAWER_H_KEY = 'mojian-flow-drawer-h'
const LAST_WF_KEY = 'mojian-flow-last-wf'
const AUTOSAVE_MS = 4000 // 自动保存的快照对比间隔

// 引用编辑器的目标字段:任务指令 / 提示词 / 输入
type RefTarget = 'instructions' | 'instr' | 'input'

// 文件名里不能出现的字符统一替换为 -(产出落盘用)
function sanitizeName(s: string): string {
  return s.replaceAll(/[\\/:*?"<>|]/g, '-').trim() || '未命名'
}

// 卡片只展示紧凑摘要,完整内容仍可在输入/输出区域查看。
function compactPreview(text: string, max = 180): string {
  // 只清理有限长度的头部,避免画布每次渲染都扫描数万字的完整提示词。
  const sample = text.slice(0, Math.max(max * 4, 320))
  const value = sample.replace(/\s+/g, ' ').trim()
  if (text.length <= sample.length && value.length <= max) return value
  return `${value.slice(0, max)}…`
}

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

const POLL_MS = 900
const TOAST_MS = 2400

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return `${fallback}:${err.message}`
  return fallback
}

function statusClsOf(status: string): NodeView['statusCls'] {
  switch (status) {
    case 'queued':
      return 'stQueued'
    case 'running':
      return 'stRunning'
    case 'done':
      return 'stDone'
    case 'failed':
      return 'stFailed'
    default:
      return 'stIdle'
  }
}

export type FlowController = ReturnType<typeof useStoryboardFlow>

export function useStoryboardFlow() {
  // ---------- 工作流定义 ----------
  const [wfId, setWfId] = useState('')
  const [wfName, setWfName] = useState('')
  const [nodes, setNodes] = useState<FlowNode[]>([])
  const [edges, setEdges] = useState<FlowEdge[]>([])
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)

  // ---------- 运行状态 ----------
  const [runId, setRunId] = useState('')
  const [runStatus, setRunStatus] = useState<RunStatus>('idle')
  const [runStates, setRunStates] = useState<Record<string, NodeRun>>({})
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [memory, setMemory] = useState<MemoryEntry[]>([])

  // ---------- 画布与界面 ----------
  const [zoomPct, setZoomPct] = useState(100)
  const [selected, setSelected] = useState<string | null>(null)
  const [selectedEdge, setSelectedEdge] = useState<number | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [outputExpanded, setOutputExpanded] = useState(false) // 设置面板中输出区是否展开全文
  const [instrNodeId, setInstrNodeId] = useState<string | null>(null) // 任务指令弹窗对应的节点

  // ---------- 多工作流 / 自动保存 / 撤销删除 ----------
  const [wfList, setWfList] = useState<ApiWfListItem[]>([])
  const [delArmed, setDelArmed] = useState(false) // 删除工作流的两段式确认态
  const delArmTimerRef = useRef(0)
  const lastSavedRef = useRef('') // 最近一次落盘的快照,用于脏检测与自动保存
  const undoRef = useRef<{ nodes: FlowNode[]; edges: FlowEdge[] } | null>(null) // 最近一次删除前的快照
  const graphRef = useRef<{ nodes: FlowNode[]; edges: FlowEdge[] }>({ nodes: [], edges: [] })
  const lastModelRef = useRef('') // 最近一次手选的模型,新建节点默认继承
  const [history, setHistory] = useState<ApiRun[]>([]) // 运行历史(抽屉「历史」标签)
  const [memKey, setMemKey] = useState('') // 记忆池手动编辑表单
  const [memValue, setMemValue] = useState('')

  // ---------- 资产库选择器(为任务指令弹窗中的节点挑附件) ----------
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerDirs, setPickerDirs] = useState<{ path: string; label: string }[]>([])
  const [pickerDir, setPickerDir] = useState('')
  const [pickerQ, setPickerQ] = useState('')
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
  const refPreviewElRef = useRef<HTMLDivElement | null>(null) // 引用卡片的悬浮放大预览
  const [inputNodeId, setInputNodeId] = useState<string | null>(null) // 输入内容弹窗对应的节点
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
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('mem')
  const [drawerOpen, setDrawerOpen] = useState(true)
  const [drawerVisible, setDrawerVisible] = useState(true)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const sidebarResize = usePanelResize({
    storageKey: SIDEBAR_W_KEY,
    defaultWidth: 224,
    minWidth: 180,
    maxWidth: 440,
  })
  const drawerElRef = useRef<HTMLDivElement | null>(null)
  const drawerHRef = useRef(readStoredSize(DRAWER_H_KEY, 190, 120, 560))
  const [toast, setToast] = useState<string | null>(null)
  const [ctxMenu, setCtxMenu] = useState<CtxMenuState | null>(null)
  const [aiDialog, setAiDialog] = useState<AiDialogState | null>(null)
  const [aiPrompt, setAiPrompt] = useState('')

  // ---------- refs(画布几何、轮询、计时器) ----------
  const wrapElRef = useRef<HTMLDivElement | null>(null)
  const worldElRef = useRef<HTMLDivElement | null>(null)
  const nodeEls = useRef(new Map<string, HTMLDivElement>())
  const edgeEls = useRef(new Map<number, SVGGElement>())
  const posRef = useRef(new Map<string, { x: number; y: number }>())
  const panRef = useRef({ x: -10, y: -60 })
  const zoomRef = useRef(1)
  const edgesRef = useRef<FlowEdge[]>([])
  const ctxMenuElRef = useRef<HTMLDivElement | null>(null)
  const ghostElRef = useRef<SVGPathElement | null>(null)
  const marqueeElRef = useRef<HTMLDivElement | null>(null) // Ctrl+框选的选框(世界坐标下的 div)
  const connectDragRef = useRef<{ from: string } | null>(null)
  const overlayDownRef = useRef(false)
  const pollRef = useRef(0)
  const lastPollRef = useRef('') // 上次轮询结果快照:结果不变时跳过重渲染,避免画布闪烁
  const toastTimerRef = useRef(0)

  useEffect(() => {
    edgesRef.current = edges
  })

  const showToast = useCallback((message: string) => {
    setToast(message)
    window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), TOAST_MS)
  }, [])

  /* ---------- 画布几何(命令式) ---------- */

  function applyView() {
    const el = worldElRef.current
    if (el) {
      el.style.transform = `translate(${panRef.current.x}px, ${panRef.current.y}px) scale(${zoomRef.current})`
    }
    // 点阵背景画在视口层并随视图同步偏移/缩放,平移到任何区域都不会消失
    const wrap = wrapElRef.current
    if (wrap) {
      const size = 22 * zoomRef.current
      wrap.style.backgroundSize = `${size}px ${size}px`
      wrap.style.backgroundPosition = `${panRef.current.x}px ${panRef.current.y}px`
    }
  }

  function positionNode(id: string) {
    const el = nodeEls.current.get(id)
    const pos = posRef.current.get(id)
    if (el && pos) {
      el.style.left = `${pos.x}px`
      el.style.top = `${pos.y}px`
    }
  }

  // 以画布上 (cx, cy) 为锚点缩放:保持光标(或中心)下的世界坐标不动
  function zoomAt(cx: number, cy: number, z: number) {
    const next = Math.min(1.6, Math.max(0.4, z))
    const cur = zoomRef.current
    const wx = (cx - panRef.current.x) / cur
    const wy = (cy - panRef.current.y) / cur
    panRef.current = { x: cx - wx * next, y: cy - wy * next }
    zoomRef.current = next
    applyView()
    setZoomPct(Math.round(next * 100))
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
    panRef.current = { x: -10, y: -60 }
    zoomRef.current = 1
    applyView()
    setZoomPct(100)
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

  function setWrapEl(el: HTMLDivElement | null) {
    const prev = wrapElRef.current
    if (prev) prev.removeEventListener('wheel', wheelListenerRef.current)
    wrapElRef.current = el
    if (el) {
      el.addEventListener('wheel', wheelListenerRef.current, { passive: false })
      applyView()
    }
  }

  function setWorldEl(el: HTMLDivElement | null) {
    worldElRef.current = el
    applyView()
  }

  function nodeElRef(id: string) {
    return (el: HTMLDivElement | null) => {
      if (el) {
        nodeEls.current.set(id, el)
        positionNode(id)
      } else {
        nodeEls.current.delete(id)
      }
    }
  }

  function edgeElRef(i: number) {
    return (el: SVGGElement | null) => {
      if (el) edgeEls.current.set(i, el)
      else edgeEls.current.delete(i)
    }
  }

  function setGhostEl(el: SVGPathElement | null) {
    ghostElRef.current = el
  }

  function setMarqueeEl(el: HTMLDivElement | null) {
    marqueeElRef.current = el
  }

  // 拖拽中重绘与被拖节点相连的连线(直接改 path 的 d 属性)
  function redrawEdgesFor(nodeId: string) {
    edgesRef.current.forEach((e, i) => {
      if (e.from !== nodeId && e.to !== nodeId) return
      const g = edgeEls.current.get(i)
      if (!g) return
      const d = edgePath(posRef.current.get(e.from), posRef.current.get(e.to))
      g.querySelectorAll('path').forEach((p) => p.setAttribute('d', d))
    })
  }

  /* ---------- 初始载入与多工作流管理 ---------- */

  // applyDetail 把一份工作流详情装载到画布(初始载入/切换/新建共用)。
  // 上次运行仍是 running(比如运行中刷新了页面)时恢复轮询,进度不丢。
  function applyDetail(detail: ApiWorkflowDetail) {
    const wf = detail.workflow
    posRef.current = new Map(wf.nodes.map((n) => [n.id, { x: n.x, y: n.y }]))
    setWfId(wf.id)
    setWfName(wf.name)
    setNodes(wf.nodes)
    setEdges(wf.edges)
    setMemory(detail.memory)
    setSelected(null)
    setSelectedEdge(null)
    setSettingsOpen(false)
    setHistory([])
    window.clearInterval(pollRef.current)
    if (detail.lastRun) {
      setRunStates(detail.lastRun.states)
      setLogs(detail.lastRun.logs)
      if (detail.lastRun.status === 'running') {
        setRunId(detail.lastRun.id)
        setRunStatus('running')
        startPolling(wf.id, detail.lastRun.id)
      } else {
        setRunStatus(detail.lastRun.status as RunStatus)
      }
    } else {
      setRunStates({})
      setLogs([])
      setRunStatus('idle')
    }
    lastSavedRef.current = JSON.stringify({ name: wf.name, nodes: wf.nodes, edges: wf.edges })
    try {
      localStorage.setItem(LAST_WF_KEY, wf.id)
    } catch {
      // 忽略
    }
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
        let pick = ''
        try {
          pick = localStorage.getItem(LAST_WF_KEY) ?? ''
        } catch {
          // 忽略
        }
        const chosen = list.find((w) => w.id === pick) ?? list[0]
        const detail = chosen ? await getWorkflow(chosen.id) : await createWorkflow(DEFAULT_WORKFLOW_NAME)
        if (cancelled) return
        setModels(modelList)
        setVideoModels(videoModelResp.list)
        setVideoProtocols(videoModelResp.protocols)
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
      window.clearInterval(pollRef.current)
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
    if (id === '__new__') void createNewWorkflow()
    else void switchWorkflow(id)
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
      delArmTimerRef.current = window.setTimeout(() => setDelArmed(false), 3000)
      return
    }
    setDelArmed(false)
    window.clearTimeout(delArmTimerRef.current)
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
    if (e.ctrlKey || e.metaKey) {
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
      applyView()
    }
    function up() {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (!moved) {
        setSelected(null)
        setSelectedEdge(null)
        setSettingsOpen(false)
        setMultiSelected(new Set())
      }
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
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
    const box = marqueeElRef.current
    function draw() {
      if (!box) return
      box.style.display = 'block'
      box.style.left = `${Math.min(start.x, cur.x)}px`
      box.style.top = `${Math.min(start.y, cur.y)}px`
      box.style.width = `${Math.abs(start.x - cur.x)}px`
      box.style.height = `${Math.abs(start.y - cur.y)}px`
    }
    function mv(ev: MouseEvent) {
      cur = toWorld(ev.clientX, ev.clientY)
      draw()
    }
    function up(ev: MouseEvent) {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (box) box.style.display = 'none'
      cur = toWorld(ev.clientX, ev.clientY)
      const x1 = Math.min(start.x, cur.x)
      const y1 = Math.min(start.y, cur.y)
      const x2 = Math.max(start.x, cur.x)
      const y2 = Math.max(start.y, cur.y)
      const hit = new Set<string>()
      posRef.current.forEach((p, id) => {
        if (p.x < x2 && p.x + NODE_W > x1 && p.y < y2 && p.y + NODE_H > y1) hit.add(id)
      })
      setMultiSelected(hit)
      setSelected(null)
      setSelectedEdge(null)
      setSettingsOpen(false)
      if (hit.size > 0) showToast(`已框选 ${hit.size} 个任务块,按 Delete 可批量删除`)
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  function onNodeMouseDown(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    if (e.button !== 0) return // 只响应左键:右键只弹菜单,不选中也不弹输入窗
    // 点在标题上只选中不弹窗:标题区域的双击留给重命名,避免第一击就弹出内容弹窗
    const fromTitle = !!(e.target as HTMLElement).closest('[data-node-title]')
    const start = posRef.current.get(id)
    if (!start) return
    const sx = e.clientX
    const sy = e.clientY
    const ox = start.x
    const oy = start.y
    let moved = false
    function mv(ev: MouseEvent) {
      const dx = (ev.clientX - sx) / zoomRef.current
      const dy = (ev.clientY - sy) / zoomRef.current
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true
      if (moved) {
        posRef.current.set(id, { x: Math.round(ox + dx), y: Math.round(oy + dy) })
        positionNode(id)
        redrawEdgesFor(id)
      }
    }
    function up() {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (moved) {
        // 拖拽结束才把坐标写回 state(触发一次渲染,连线随之重算)
        setNodes((prev) => prev.map((n) => ({ ...n, ...(posRef.current.get(n.id) ?? { x: n.x, y: n.y }) })))
      } else {
        if (selected !== id) {
          setSettingsOpen(false)
          setOutputExpanded(false)
        }
        setSelected(id)
        setSelectedEdge(null)
        setMultiSelected(new Set())
        // 单击任务弹出内容弹窗;视频块中该弹窗以「提示词」呈现(上游内容即提示词)。
        // 点在标题上的单击不弹窗(双击标题=重命名)
        if (!fromTitle) setInputNodeId(id)
      }
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  // 从输出圆点按住左键拖出连线,拖到目标节点上松开即完成连接
  function onPortMouseDown(e: ReactMouseEvent, id: string) {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const from = posRef.current.get(id)
    if (!from) return
    connectDragRef.current = { from: id }
    setConnecting(true)

    const clearGhost = () => {
      const g = ghostElRef.current
      if (g) g.setAttribute('d', '')
    }
    const mv = (ev: MouseEvent) => {
      if (!connectDragRef.current) return
      const p = worldPointOf(ev.clientX, ev.clientY)
      const g = ghostElRef.current
      if (g) g.setAttribute('d', edgePathTo(from, p.x, p.y))
    }
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      setConnecting(false)
      clearGhost()
      const drag = connectDragRef.current
      connectDragRef.current = null
      if (!drag) return
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)
      const nodeEl = hit ? (hit.closest('[data-node-id]') as HTMLElement | null) : null
      const targetId = nodeEl?.dataset.nodeId
      if (!targetId || targetId === drag.from) return
      if (edgesRef.current.some((x) => x.from === drag.from && x.to === targetId)) {
        showToast('这条连线已存在')
        return
      }
      if (wouldCycle(edgesRef.current, drag.from, targetId)) {
        showToast('不能连接:会形成环路')
        return
      }
      setEdges((prev) => [...prev, { from: drag.from, to: targetId }])
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  function onEdgeClick(i: number) {
    setSelectedEdge(i)
    setSelected(null)
  }

  // Delete 删除选中连线/节点;Ctrl+S 保存;Ctrl+Z 撤销最近一次删除;
  // Escape 取消拖拽连线 / 关闭右键菜单与弹窗
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        connectDragRef.current = null
        ghostElRef.current?.setAttribute('d', '')
        setConnecting(false)
        setCtxMenu(null)
        setAiDialog(null)
        setSettingsOpen(false)
        setInstrNodeId(null)
        setInputNodeId(null)
        setModelDlgOpen(false)
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        autosaveRef.current.save()
        showToast('工作流已保存')
        return
      }
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, select, [contenteditable]')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (!undoRef.current) return
        e.preventDefault()
        const snap = undoRef.current
        undoRef.current = null
        posRef.current = new Map(snap.nodes.map((n) => [n.id, { x: n.x, y: n.y }]))
        setNodes(snap.nodes)
        setEdges(snap.edges)
        setSelectedEdge(null)
        showToast('已撤销删除')
        return
      }
      if (e.key === 'Delete') {
        if (multiSelected.size > 0) {
          removeMultiSelectedNodes()
        } else if (selectedEdge !== null) {
          undoRef.current = { nodes: graphRef.current.nodes, edges: graphRef.current.edges }
          setEdges((prev) => prev.filter((_, i) => i !== selectedEdge))
          setSelectedEdge(null)
          showToast('已删除连线,Ctrl+Z 可撤销')
        } else if (selected) {
          removeNode(selected)
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
    // removeNode 每次渲染重建(内部经 graphRef/函数式 setState 取最新数据),不进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEdge, selected, multiSelected, showToast])

  /* ---------- 右键菜单 ---------- */

  function setCtxMenuEl(el: HTMLDivElement | null) {
    ctxMenuElRef.current = el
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
    e.preventDefault()
    const p = worldPointOf(e.clientX, e.clientY)
    // 新节点以点击处为中心
    setCtxMenu({ x: e.clientX, y: e.clientY, kind: 'canvas', worldX: p.x - 102, worldY: p.y - 61 })
  }

  function onNodeContextMenu(e: ReactMouseEvent, id: string) {
    e.preventDefault()
    e.stopPropagation()
    setSelected(id)
    setSelectedEdge(null)
    const p = worldPointOf(e.clientX, e.clientY)
    setCtxMenu({ x: e.clientX, y: e.clientY, kind: 'node', nodeId: id, worldX: p.x, worldY: p.y })
  }

  // 菜单出现后:限制在视口内,并在任意左键点击时关闭
  useEffect(() => {
    if (!ctxMenu) return
    const el = ctxMenuElRef.current
    if (el) {
      const rect = el.getBoundingClientRect()
      el.style.left = `${Math.min(ctxMenu.x, window.innerWidth - rect.width - 8)}px`
      el.style.top = `${Math.min(ctxMenu.y, window.innerHeight - rect.height - 8)}px`
    }
    const close = () => setCtxMenu(null)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [ctxMenu])

  function ctxAddTemplate(tpl: NodeSeed) {
    if (ctxMenu) addNodeAt(tpl, ctxMenu.worldX, ctxMenu.worldY)
    setCtxMenu(null)
  }

  // 右键按块类型创建:输入/输出直通块、工作块(AI)、万能块(输入 + AI + 输出全能力)
  function ctxAddBlank(kind: NodeRole) {
    if (ctxMenu) addNodeAt(ROLE_SEEDS[kind], ctxMenu.worldX, ctxMenu.worldY)
    setCtxMenu(null)
  }

  // 把节点存为任务模板(节点库条目),指令与提示词随模板一起沉淀
  async function saveNodeAsTemplate(id: string) {
    const node = nodes.find((n) => n.id === id)
    if (!node) return
    try {
      await createTemplate({
        title: node.title,
        icon: node.icon,
        model: node.model,
        instructions: node.instructions,
        instr: node.instr,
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
    const pos = posRef.current.get(id)
    const wrap = wrapElRef.current
    if (!pos || !wrap) return
    const z = zoomRef.current
    panRef.current = {
      x: Math.round(wrap.clientWidth / 2 - (pos.x + NODE_W / 2) * z),
      y: Math.round(wrap.clientHeight / 2 - (pos.y + NODE_H / 2) * z),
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

  function ctxOpenAiCreate() {
    if (ctxMenu) {
      setAiPrompt('')
      setAiDialog({ mode: 'node', worldX: ctxMenu.worldX, worldY: ctxMenu.worldY, loading: false, result: null })
    }
    setCtxMenu(null)
  }

  function ctxOpenAiPolish() {
    if (ctxMenu?.nodeId) openAiPolishFor(ctxMenu.nodeId)
    setCtxMenu(null)
  }

  function ctxEditNode() {
    if (ctxMenu?.nodeId) {
      setSelected(ctxMenu.nodeId)
      setSelectedEdge(null)
      setSettingsOpen(true)
    }
    setCtxMenu(null)
  }

  function ctxRename() {
    if (ctxMenu?.nodeId) startRenameNode(ctxMenu.nodeId)
    setCtxMenu(null)
  }

  function ctxDuplicate() {
    const src = ctxMenu?.nodeId ? nodes.find((n) => n.id === ctxMenu.nodeId) : undefined
    if (src) {
      const copy: FlowNode = { ...src, id: newNodeId(), io: false, title: `${src.title} 副本`, x: src.x + 26, y: src.y + 26 }
      posRef.current.set(copy.id, { x: copy.x, y: copy.y })
      setNodes((prev) => [...prev, copy])
      setSelected(copy.id)
    }
    setCtxMenu(null)
  }

  function ctxDelete() {
    if (ctxMenu?.nodeId) removeNode(ctxMenu.nodeId)
    setCtxMenu(null)
  }

  /* ---------- 节点内联输入条与设置面板 ---------- */

  // 选中节点即显示下方输入条;设置面板(提示词/模型/指令)由节点 ⚙ 按钮或双击展开
  function toggleNodeSettings(id: string) {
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
    setSettingsOpen(false)
    setOutputExpanded(false)
  }

  function toggleOutputExpanded() {
    setOutputExpanded((v) => !v)
  }

  async function copyNodeOutput(id: string) {
    const text = runStates[id]?.output ?? ''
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
    if (overlayClickedOutside(e)) setSettingsOpen(false)
  }

  // 节点卡片右下角按钮(需要拦截事件,避免触发节点拖拽/选中)
  function onNodeSettingsClick(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    toggleNodeSettings(id)
  }

  function onNodeDeleteClick(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    removeNode(id)
  }

  function onNodeDoubleClick(id: string) {
    toggleNodeSettings(id)
  }

  // 批量删除 Ctrl+框选的任务块(整体一次快照,Ctrl+Z 一次全部撤销)
  function removeMultiSelectedNodes() {
    const ids = multiSelected
    if (ids.size === 0) return
    const g = graphRef.current
    undoRef.current = { nodes: g.nodes, edges: g.edges }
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
    undoRef.current = { nodes: g.nodes, edges: g.edges }
    deleteNode(id)
    setSettingsOpen(false)
    if (node) showToast(`已删除节点「${node.title}」,Ctrl+Z 可撤销`)
  }

  // 编辑「当前输入」后切到 override:此时文本已包含用户想保留的上游产出,
  // 后端运行时不再自动叠加上游,避免同一份输入重复。
  function updateInput(id: string, input: string) {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, input, inputMode: 'override' } : n)))
  }

  function resetNodeInput(id: string) {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, input: '', inputMode: 'auto' } : n)))
    showToast('已恢复自动输入,运行时将重新读取上游任务输出')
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

  // 提前建立图索引:运行轮询会频繁刷新视图,避免每个节点再反复扫描全部连线和节点。
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const upstreamIdsByNode = new Map<string, string[]>()
  for (const edge of edges) {
    const ids = upstreamIdsByNode.get(edge.to)
    if (ids) ids.push(edge.from)
    else upstreamIdsByNode.set(edge.to, [edge.from])
  }

  // 与后端 runNode 保持同样的上游输入组装格式,让用户看到并编辑的就是实际输入。
  function automaticInputOf(node: FlowNode): string {
    const parts: string[] = []
    // override 的 Input 是已经展开的完整输入;恢复自动时应舍弃它,只重新汇聚上游。
    if (node.inputMode !== 'override' && node.input.trim()) parts.push(node.input)
    for (const upstreamId of upstreamIdsByNode.get(node.id) ?? []) {
      const output = runStates[upstreamId]?.output ?? ''
      if (!output) continue
      const upstream = nodeById.get(upstreamId)
      parts.push(`【来自 ${upstream?.title ?? upstreamId}】\n${output}`)
    }
    return parts.join('\n\n----\n\n')
  }

  function effectiveInputOf(node: FlowNode): string {
    return node.inputMode === 'override' ? node.input : automaticInputOf(node)
  }

  /* ---------- 输入内容弹窗(单击任务打开) ---------- */

  function closeInputDialog() {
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
    setAiPrompt('')
    setAiDialog({ mode: 'polish', nodeId: id, loading: false, result: null })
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
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  /* ---------- 模型管理 ---------- */

  const defaultModelRef = models.find((m) => m.source === 'platform')?.ref ?? 'mock'

  async function refreshModels() {
    try {
      setModels(await listModels())
    } catch {
      // 刷新失败保留旧列表
    }
  }

  function openModelDialog() {
    setModelForm(EMPTY_MODEL_FORM)
    setVideoModelForm(EMPTY_VIDEO_MODEL_FORM)
    setModelDlgOpen(true)
  }

  function closeModelDialog() {
    setModelDlgOpen(false)
  }

  function onModelOverlayClick(e: ReactMouseEvent) {
    if (overlayClickedOutside(e)) setModelDlgOpen(false)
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
      setVideoModels(resp.list)
      setVideoProtocols(resp.protocols)
    } catch {
      // 刷新失败保留旧列表
    }
  }

  function setVideoModelFormField(field: 'name' | 'protocol' | 'base' | 'model' | 'key', value: string) {
    setVideoModelForm((f) => ({ ...f, [field]: value }))
  }

  function startEditVideoModel(m: ApiVideoModel) {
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
  }

  async function submitVideoModelForm() {
    const f = videoModelForm
    if (!f.name.trim() || !f.protocol.trim() || !f.model.trim()) {
      showToast('名称、厂商协议与模型 ID 都要填写')
      return
    }
    try {
      const body = { name: f.name, protocol: f.protocol, base: f.base, model: f.model, key: f.key }
      if (f.id) await apiUpdateVideoModel(f.id, body)
      else await createVideoModel(body)
      await refreshVideoModels()
      setVideoModelForm(EMPTY_VIDEO_MODEL_FORM)
      showToast(f.id ? '视频模型已更新' : '视频模型已添加,视频块的模型下拉里可以选到它了')
    } catch (err) {
      showToast(errMsg(err, '保存视频模型失败'))
    }
  }

  async function deleteUserVideoModel(id: string) {
    try {
      await deleteVideoModel(id)
      await refreshVideoModels()
      if (videoModelForm.id === id) setVideoModelForm(EMPTY_VIDEO_MODEL_FORM)
      showToast('已删除视频模型配置')
    } catch (err) {
      showToast(errMsg(err, '删除视频模型失败'))
    }
  }

  /* ---------- 任务指令弹窗(指令是节点级的,只对该任务生效) ---------- */

  function openInstrDialog(id: string) {
    setInstrNodeId(id)
  }

  function closeInstrDialog() {
    setInstrNodeId(null)
    setMention(null)
  }

  function onInstrOverlayClick(e: ReactMouseEvent) {
    if (overlayClickedOutside(e)) closeInstrDialog()
  }

  function updateInstructions(id: string, instructions: string) {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, instructions } : n)))
  }

  /* ---------- 节点附件(上传进资产库 / 从资产库挑选,运行时由后端注入) ---------- */

  function addAttachments(nodeId: string, items: NodeAttachment[]) {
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
          ? { ...n, attachments: (n.attachments ?? []).filter((a) => a.assetId !== assetId) }
          : n,
      ),
    )
  }

  // 附件挂到哪个节点:任务指令弹窗或输入内容弹窗,谁开着算谁(两者互斥)
  const attachForRef = useRef<string | null>(null)

  /* ---------- @ 提及(输入 @ 弹出菜单,插入 {{附件:名称}} / {{图片:节点ID:名称}} / {{角色:名字}} 引用) ---------- */

  // 一个可 @ 的候选:本节点附件(token 缺省)、上游节点的图片或角色卡(带完整记号与来源标注)
  interface MentionCandidate {
    assetId: string
    name: string
    kind: string
    thumb: string
    token?: string
    source: string // 菜单里的来源标注:本任务附件 / 上游节点标题 / 角色卡
    alsoMatch?: string[] // 额外参与 @ 过滤的检索词(角色别名)
  }

  // mentionCandidatesFor 汇总某节点可 @ 的引用:自己的附件 + 全部上游节点的图片附件 + 角色卡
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
      for (const a of up.attachments ?? []) {
        if (a.kind !== 'img' || seen.has(a.assetId)) continue
        seen.add(a.assetId)
        ups.push({
          assetId: a.assetId,
          name: a.name,
          kind: a.kind,
          thumb: assetRawUrl(a.assetId),
          token: `{{图片:${upId}:${a.name}}}`,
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
    return id ? (nodes.find((n) => n.id === id) ?? null) : null
  }

  function fieldTextOf(node: FlowNode, target: RefTarget) {
    if (target === 'instructions') return node.instructions
    if (target === 'instr') return node.instr
    return effectiveInputOf(node)
  }

  // 回调式 ref:编辑器挂载时把存储文本(含 {{附件:名称}} 记号)渲染为带卡片的内容。
  // 回调 ref 每次渲染都会触发,只在 DOM 还是空的(全新挂载)时初始化,避免打断输入。
  function initRefEditor(target: RefTarget, el: HTMLDivElement | null) {
    if (target === 'instructions') instrEdRef.current = el
    else if (target === 'instr') promptEdRef.current = el
    else inputEdRef.current = el
    const node = dialogNodeFor(target)
    if (!el || !node || el.innerHTML !== '') return
    const text = fieldTextOf(node, target)
    if (text === '') return
    el.innerHTML = refTextToHtml(text, refMetasFor(node))
    placeCaretAtEnd(el)
  }

  // refMetasFor 编辑器渲染引用卡片所需的全部 meta:本节点附件 + 上游图片 + 角色卡(带记号)
  function refMetasFor(node: FlowNode) {
    return [
      ...toAttachViews(node),
      ...mentionCandidatesFor(node, '')
        .filter((c) => c.token)
        .map((c) => ({ name: c.name, kind: c.kind, thumb: c.thumb, token: c.token })),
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
  function serializeRefEditor(target: RefTarget) {
    const el = editorFor(target)
    const node = dialogNodeFor(target)
    if (!el || !node) return
    const text = refHtmlToText(el)
    if (target === 'instructions') updateInstructions(node.id, text)
    else if (target === 'instr') updateInstr(node.id, text)
    else updateInput(node.id, text)
  }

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

  // 一键去除空行:清掉编辑器里全为空白的行(引用卡片不受影响),并回写节点字段
  function stripInputBlankLines() {
    const el = inputEdRef.current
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
    if (!mention) return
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

  // pickMention 把「@过滤词」整体替换为所选引用卡片(附件或上游图片),光标落在卡片之后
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
    document.execCommand('insertHTML', false, chipHtml(c.name, { name: c.name, kind: c.kind, thumb: c.thumb, token: c.token }) + '&nbsp;')
    serializeRefEditor(m.target)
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
    document.execCommand('insertHTML', false, chipHtml(name, meta) + '&nbsp;')
    serializeRefEditor(target)
  }

  // 「上传文件」:触发页面根部的隐藏文件框(任务指令弹窗与输入弹窗共用)
  function pickAttachFiles() {
    attachForRef.current = instrNodeId ?? inputNodeId
    document.getElementById('wfAttachInput')?.click()
  }

  // 指定节点上传附件(图片块/视频块在任务编辑器面板里直接管理附件)
  function pickAttachFilesFor(nodeId: string) {
    attachForRef.current = nodeId
    document.getElementById('wfAttachInput')?.click()
  }

  // 指定节点打开资产库选择器
  function openAssetPickerFor(nodeId: string) {
    void openAssetPickerInto(nodeId)
  }

  async function onAttachFilesInput(e: ReactChangeEvent<HTMLInputElement>) {
    const nodeId = attachForRef.current
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!nodeId || files.length === 0) return
    try {
      const assets = await uploadAssets(ATTACH_DIR, files, files.map((f) => f.name))
      addAttachments(nodeId, assets.map(attachmentOf))
      showToast(`已上传 ${assets.length} 个附件(存入资产库「${ATTACH_DIR}」)`)
    } catch (err) {
      showToast(errMsg(err, '上传附件失败'))
    }
  }

  async function loadPickerList(dir: string, q: string) {
    setPickerLoading(true)
    try {
      setPickerItems(await listAssets({ dir, q }))
    } catch (err) {
      showToast(errMsg(err, '读取资产库失败'))
    } finally {
      setPickerLoading(false)
    }
  }

  async function openAssetPicker() {
    await openAssetPickerInto(instrNodeId ?? inputNodeId)
  }

  async function openAssetPickerInto(nodeId: string | null) {
    attachForRef.current = nodeId
    setPickerOpen(true)
    setPickerSel(new Map())
    setPickerQ('')
    setPickerDir('*') // dir="*" 为全库视图(后端约定),否则只列目录直接子项
    setPickerLoading(true)
    try {
      const [tree, items] = await Promise.all([fetchAssetTree(), listAssets({ dir: '*' })])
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
        if (item) next.set(id, item)
      }
      return next
    })
  }

  function confirmAssetPicker() {
    const nodeId = attachForRef.current
    setPickerOpen(false)
    if (!nodeId || pickerSel.size === 0) return
    addAttachments(nodeId, [...pickerSel.values()].map(attachmentOf))
    showToast(`已从资产库添加 ${pickerSel.size} 个附件`)
  }

  // 双击某项 = 选中该项并立即确认(连同已勾选的其他项一起添加)。
  // 双击前的两次单击已把该项的勾选切换回原样,这里显式并入,不依赖勾选态。
  function confirmPickerItemNow(id: string) {
    const nodeId = attachForRef.current
    const item = pickerItems.find((a) => a.id === id)
    setPickerOpen(false)
    if (!nodeId) return
    const chosen = new Map(pickerSel)
    if (item) chosen.set(id, item)
    if (chosen.size === 0) return
    addAttachments(nodeId, [...chosen.values()].map(attachmentOf))
    showToast(`已从资产库添加 ${chosen.size} 个附件`)
  }

  /* ---------- AI 提示框 ---------- */

  async function aiSubmit() {
    if (!aiDialog || aiDialog.loading) return
    const prompt = aiPrompt.trim()
    if (aiDialog.mode === 'node' && prompt === '') {
      showToast('请先描述要生成的任务')
      return
    }
    const node = aiDialog.nodeId ? nodes.find((n) => n.id === aiDialog.nodeId) : undefined
    setAiDialog({ ...aiDialog, loading: true })
    try {
      const resp = await assistWorkflow({ mode: aiDialog.mode, prompt, instr: node?.instr ?? '' })
      setAiDialog((prev) => (prev ? { ...prev, loading: false, result: resp } : prev))
    } catch (err) {
      setAiDialog((prev) => (prev ? { ...prev, loading: false } : prev))
      showToast(errMsg(err, 'AI 生成失败'))
    }
  }

  function aiApply() {
    if (!aiDialog?.result) return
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
        instr: r.instr,
        input: '',
        reads: [],
        writes: [],
      }
      posRef.current.set(node.id, { x: node.x, y: node.y })
      setNodes((prev) => [...prev, node])
      setSelected(node.id)
      showToast(`已插入 AI 生成的节点「${node.title}」,请连线接入流程`)
    } else if (aiDialog.nodeId) {
      updateInstr(aiDialog.nodeId, aiDialog.result.instr)
      setSelected(aiDialog.nodeId)
      showToast('已应用润色后的指令')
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
      model: io || seed.role === 'video' ? '' : seed.model || lastModelRef.current || defaultModelRef,
      instructions: seed.instructions ?? '',
      instr:
        seed.instr ??
        (seed.role === 'video'
          ? '(视频生成)在这里描述画面与运镜;连线上游图片块后输入 @ 可引用参考图…'
          : '(新任务)点击节点 ⚙ 按钮,在设置面板里编写提示词…'),
      input: '',
      reads: [],
      writes: [],
      role: seed.role,
    }
    posRef.current.set(node.id, { x, y })
    setNodes((prev) => [...prev, node])
    setSelected(node.id)
    setSelectedEdge(null)
    if (seed.role === 'image') {
      showToast(`已添加「${seed.title}」图片块,打开任务编辑器上传/选择图片`)
      setSettingsOpen(true)
    } else if (seed.role === 'video') {
      showToast(`已添加「${seed.title}」块,连线参考图片块并编写提示词`)
    } else {
      showToast(io ? `已添加「${seed.title}」直通块,单击可粘贴/查看内容` : `已添加节点「${seed.title}」,请连线并编写提示词`)
    }
  }

  function addNode(seed: NodeSeed) {
    const wrap = wrapElRef.current
    const cx = wrap ? Math.round((-panRef.current.x + wrap.clientWidth / 2) / zoomRef.current) - 102 : 400
    const cy = wrap ? Math.round((-panRef.current.y + wrap.clientHeight / 2) / zoomRef.current) - 61 : 300
    addNodeAt(seed, cx, cy)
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
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, instr } : n)))
  }

  function updateModel(id: string, model: string) {
    lastModelRef.current = model // 新建节点默认继承最近手选的模型
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, model } : n)))
  }

  // 视频块选择视频模型:与文本模型共用节点的 model 字段存引用,
  // 但不写入 lastModelRef,避免新建 AI 任务默认继承视频模型
  function updateVideoModelRef(id: string, model: string) {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, model } : n)))
  }

  // 更新视频生成参数(时长/宽高比/分辨率);全部清空时移除 video 字段
  function updateVideoParams(id: string, patch: Partial<VideoParams>) {
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== id) return n
        const video: VideoParams = { ...n.video, ...patch }
        if (!video.durationSec && !video.aspectRatio && !video.resolution) {
          const rest = { ...n }
          delete rest.video
          return rest
        }
        return { ...n, video }
      }),
    )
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
    const snap = JSON.stringify({ name: wfName, nodes, edges })
    if (snap === lastSavedRef.current) return true // 没有改动,无需落盘
    setSaving(true)
    try {
      await saveWorkflow(wfId, { name: wfName, nodes, edges })
      lastSavedRef.current = snap
      setWfList((prev) => prev.map((w) => (w.id === wfId ? { ...w, name: wfName, nodeCount: nodes.length } : w)))
      if (!silent) showToast('工作流已保存')
      return true
    } catch (err) {
      showToast(errMsg(err, '保存失败'))
      return false
    } finally {
      setSaving(false)
    }
  }

  // 供定时器/全局监听调用的最新引用(effect 只做赋值,不触发渲染)
  const autosaveRef = useRef({ dirty: (): boolean => false, save: () => {} })
  useEffect(() => {
    graphRef.current = { nodes, edges }
    autosaveRef.current = {
      dirty: () =>
        loaded && lastSavedRef.current !== '' && lastSavedRef.current !== JSON.stringify({ name: wfName, nodes, edges }),
      save: () => {
        if (!saving) void doSave(true)
      },
    }
  })

  // 自动保存:定时对比快照,有改动即静默落盘;关闭/刷新页面时若有未保存改动给出提醒
  useEffect(() => {
    const t = window.setInterval(() => {
      if (autosaveRef.current.dirty()) autosaveRef.current.save()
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
    window.clearInterval(pollRef.current)
    lastPollRef.current = ''
    pollRef.current = window.setInterval(async () => {
      try {
        const dto = await fetchRun(wfIdArg, rid)
        // 与上次结果完全相同时跳过更新:避免长任务执行期间每秒整画布重渲染,
        // 其他任务块跟着无谓闪烁
        const snap = JSON.stringify(dto)
        if (snap === lastPollRef.current) return
        lastPollRef.current = snap
        setRunStates(dto.states)
        setLogs(dto.logs)
        setMemory(dto.memory)
        setRunStatus(dto.status as RunStatus)
        if (dto.status !== 'running') {
          window.clearInterval(pollRef.current)
          showToast(
            dto.status === 'done' ? '工作流已完成,分镜提示词已生成' : dto.status === 'failed' ? '工作流结束:存在失败任务' : '已停止',
          )
        }
      } catch {
        // 单次轮询失败忽略,下个周期重试
      }
    }, POLL_MS)
  }

  // startRunFlow 启动运行;from 非空时可仅重跑当前,或重跑当前及全部下游。
  async function startRunFlow(from: string, mode: 'downstream' | 'single' = 'downstream') {
    if (!wfId || runStatus === 'running') return
    if (!(await doSave(true))) return
    try {
      const { runId: rid } = await runWorkflow(wfId, from, mode)
      const queued: Record<string, NodeRun> = {}
      nodes.forEach((n) => {
        queued[n.id] = { status: 'queued', output: '', tokens: 0, durationMs: 0 }
      })
      setRunId(rid)
      setRunStatus('running')
      setRunStates(queued)
      setLogs([])
      setDrawerTab('log')
      setDrawerOpen(true)
      startPolling(wfId, rid)
    } catch (err) {
      showToast(errMsg(err, '启动运行失败'))
    }
  }

  function onRun() {
    void startRunFlow('')
  }

  // 从指定节点续跑:该节点与其下游重跑,其余复用上次输出(网络抖动失败后省 token)
  function resumeFromNode(id: string) {
    setCtxMenu(null)
    void startRunFlow(id, 'downstream')
  }

  // 仅重跑当前任务,下游继续保留上次运行的输出。
  function rerunOnlyNode(id: string) {
    void startRunFlow(id, 'single')
  }

  function onNodeResumeClick(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    resumeFromNode(id)
  }

  // 卡片右下角的运行按钮:仅运行当前任务块(其余复用上次输出)
  function onNodeRunClick(e: ReactMouseEvent, id: string) {
    e.stopPropagation()
    rerunOnlyNode(id)
  }

  function ctxResume() {
    if (ctxMenu?.nodeId) resumeFromNode(ctxMenu.nodeId)
    setCtxMenu(null)
  }

  /* ---------- 产出落地 / 记忆池编辑 / 运行历史 ---------- */

  // 把节点输出存为工作区文件(工作区「工作流产出」目录,穹智堂编辑器可直接打开)
  async function saveOutputToWorkspace(id: string) {
    const node = nodes.find((n) => n.id === id)
    const text = runStates[id]?.output ?? ''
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
    const text = runStates[id]?.output ?? ''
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
  function editMemoryEntry(key: string) {
    const m = memory.find((x) => x.key === key)
    setMemKey(key)
    setMemValue(m?.value ?? '')
  }

  async function saveMemoryEntry() {
    const key = memKey.trim()
    if (!key) {
      showToast('先填写记忆键名')
      return
    }
    try {
      setMemory(await upsertWorkflowMemory(wfId, key, memValue))
      setMemKey('')
      setMemValue('')
      showToast(`已写入记忆「${key}」,下次运行作为初始记忆`)
    } catch (err) {
      showToast(errMsg(err, '写入记忆池失败'))
    }
  }

  async function removeMemoryEntry(key: string) {
    try {
      setMemory(await deleteWorkflowMemory(wfId, key))
      showToast(`已删除记忆「${key}」`)
    } catch (err) {
      showToast(errMsg(err, '删除记忆失败'))
    }
  }

  // 抽屉标签切换:进历史标签时拉取运行历史
  function onDrawerTabClick(tab: DrawerTab) {
    setDrawerTab(tab)
    if (tab === 'history') void loadRunHistory()
  }

  async function loadRunHistory() {
    if (!wfId) return
    try {
      setHistory(await fetchRunHistory(wfId))
    } catch (err) {
      showToast(errMsg(err, '读取运行历史失败'))
    }
  }

  // 查看某次历史运行:把它的节点状态与日志载入画布(运行中不可切换)
  function viewHistoryRun(i: number) {
    const run = history[i]
    if (!run || runStatus === 'running') return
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

  const nodeViews: NodeView[] = nodes.map((n) => {
    const rs = runStates[n.id]
    const status = rs?.status ?? 'idle'
    const upstreamNodes = (upstreamIdsByNode.get(n.id) ?? [])
      .map((id) => nodeById.get(id))
      .filter((candidate): candidate is FlowNode => candidate !== undefined)
    const ownInput = n.input.trim()
    const inputMode = n.inputMode === 'override' ? 'override' : 'auto'
    const actualInput = effectiveInputOf(n)
    const automaticInput = automaticInputOf(n)
    const upstreamNames = upstreamNodes.map((upstream) => `「${upstream.title}」`).join('、')
    const inputSourceText =
      inputMode === 'override'
        ? n.role === 'video'
          ? '自定义提示词(已覆盖自动上游)'
          : '自定义输入(已覆盖自动上游)'
        : ownInput
          ? upstreamNames
            ? `本任务输入 + ${upstreamNames}`
            : '本任务输入'
          : upstreamNames
            ? `来自 ${upstreamNames}`
            : '无上游输入'
    const inputPreview = actualInput
      ? compactPreview(actualInput, 104)
      : inputMode === 'auto' && upstreamNodes.length > 0
        ? '等待上游任务输出…'
        : inputMode === 'override'
          ? '自定义为空输入'
          : '暂无输入内容'
    const prompt = n.instr.trim()
    const instruction = n.instructions.trim()
    const imageThumbs =
      n.role === 'image'
        ? (n.attachments ?? [])
            .filter((a) => a.kind === 'img')
            .map((a) => ({ assetId: a.assetId, name: a.name, thumb: assetRawUrl(a.assetId) }))
        : []
    const previewSource =
      n.role === 'image'
        ? imageThumbs.length > 0
          ? `${imageThumbs.length} 张图片,下游任务输入 @ 可引用`
          : '(空)打开任务编辑器,上传或从资产库选择图片…'
        : n.role === 'video'
          ? // 视频块:上方展示来自上游的提示词正文
            actualInput || (upstreamNodes.length > 0 ? '等待上游任务输出…' : '(空)连线上游任务,其输出就是提示词;或单击视频块自定义…')
          : n.io
            ? ownInput || '(空)点击任务,在输入窗口粘贴内容…'
            : prompt || instruction || '尚未填写任务提示词或指令'
    const preview = compactPreview(previewSource, 104)
    // 视频块主区标签标明提示词正文的来源:哪个任务块的输出 / 自定义覆盖
    const previewLabel =
      n.role === 'image'
        ? '图片'
        : n.role === 'video'
          ? inputMode === 'override'
            ? '自定义提示词'
            : upstreamNames
              ? `来自 ${upstreamNames} 的提示词`
              : '上游提示词'
          : n.io
            ? '内容'
            : prompt
              ? '提示词'
              : instruction
                ? '指令'
                : '任务'
    const stat1 = n.io ? (status === 'done' ? '直通' : '—') : fmtTokens(rs?.tokens ?? 0)
    const stat2 = fmtDuration(rs?.durationMs ?? 0)
    return {
      id: n.id,
      title: n.title,
      icon: n.icon,
      io: n.io,
      model: n.model
        ? ((n.role === 'video' ? videoModels : models).find((m) => m.ref === n.model)?.name ?? n.model)
        : '',
      modelRef: n.model,
      video: n.video ?? {},
      extraPromptPreview: n.role === 'video' ? compactPreview(prompt, 104) : '',
      instr: n.instr,
      preview,
      previewLabel,
      instructionPreview: compactPreview(instruction),
      inputSourceText,
      inputPreview,
      // 非当前节点只保留短摘要,避免所有卡片同时持有并渲染巨量文本。
      inputContent:
        (settingsOpen && selected === n.id) || instrNodeId === n.id || inputNodeId === n.id
          ? actualInput
          : inputPreview,
      automaticInputContent: settingsOpen && selected === n.id ? automaticInput : compactPreview(automaticInput, 104),
      inputMode,
      statusCls: statusClsOf(status),
      statusText: STATE_TEXT[status] ?? status,
      selected: selected === n.id || multiSelected.has(n.id),
      statText: stat1 === '—' && stat2 === '—' ? '—' : `${stat1} · ${stat2}`,
      output: rs?.output ?? '',
      outputUrl: rs?.outputAssetId ? assetRawUrl(rs.outputAssetId) : '',
      outputMime: rs?.outputMime ?? '',
      role: n.role,
      imageThumbs,
      settingsOpen: selected === n.id && settingsOpen,
      renaming: renamingNodeId === n.id,
      hasInstr: n.instructions.trim() !== '',
      attachCount: n.attachments?.length ?? 0,
      roleText:
        n.role === 'input'
          ? '输入'
          : n.role === 'output'
            ? '输出'
            : n.role === 'universal'
              ? '万能'
              : n.role === 'image'
                ? '图片'
                : n.role === 'video'
                  ? '视频'
                  : '',
      canResume: Object.keys(runStates).length > 0 && runStatus !== 'running',
      runDisabled: runStatus === 'running',
      readsText: n.reads.join(', '),
      writesText: n.writes.join(', '),
    }
  })

  // 运行历史的展示数据(时间截短为 月-日 时:分)
  const historyViews = history.map((r, i) => ({
    index: i,
    status: r.status,
    statusText: STATE_TEXT[r.status] ?? r.status,
    time: r.startedAt.slice(5, 16).replace('T', ' '),
    nodeCount: Object.keys(r.states).length,
  }))

  // 资产库选择器的展示数据(缩略图地址在这里拼好,组件不碰网络层)
  const pickerViews = pickerItems.map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    dir: a.dir,
    thumb: a.kind === 'img' ? assetRawUrl(a.id) : '',
    selected: pickerSel.has(a.id),
  }))

  const edgeViews: EdgeView[] = edges.map((e, i) => {
    const a = nodeById.get(e.from)
    const b = nodeById.get(e.to)
    const fromSt = runStates[e.from]?.status
    const toSt = runStates[e.to]?.status
    let kind: EdgeView['kind'] = ''
    if (toSt === 'running') kind = 'active'
    else if (fromSt === 'done' && (toSt === 'done' || toSt === 'running')) kind = 'done'
    return { d: edgePath(a, b), kind, selected: selectedEdge === i }
  })

  const doneCount = nodes.filter((n) => runStates[n.id]?.status === 'done').length
  const wfStateText =
    runStatus === 'running'
      ? `运行中 · ${doneCount}/${nodes.length}`
      : runStatus === 'done'
        ? `已完成 · 全部 ${nodes.length} 个任务`
        : runStatus === 'failed'
          ? '上次运行有失败任务'
          : runStatus === 'stopped'
            ? '已停止'
            : `就绪 · ${nodes.length} 个任务`

  const aiNode = aiDialog?.nodeId ? (nodes.find((n) => n.id === aiDialog.nodeId) ?? null) : null

  const instrNode = instrNodeId ? (nodes.find((n) => n.id === instrNodeId) ?? null) : null
  const inputNode = inputNodeId ? (nodes.find((n) => n.id === inputNodeId) ?? null) : null
  const instrNodeView = instrNode ? (nodeViews.find((view) => view.id === instrNode.id) ?? null) : null
  const inputNodeView = inputNode ? (nodeViews.find((view) => view.id === inputNode.id) ?? null) : null
  const settingsNodeView = settingsOpen && selected ? (nodeViews.find((view) => view.id === selected) ?? null) : null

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
    // 顶栏
    wfId,
    wfName,
    setWfName,
    wfStateText,
    runStatus,
    saving,
    onSave,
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
    removeAttachment,
    mentionOpenFor,
    mentionItems,
    mentionActive,
    setMentionMenuEl,
    setInstrEditorEl,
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
    edgeViews,
    connecting,
    zoomPct,
    zoomIn,
    zoomOut,
    zoomReset,
    setWrapEl,
    setWorldEl,
    setGhostEl,
    setMarqueeEl,
    nodeElRef,
    edgeElRef,
    onCanvasMouseDown,
    onNodeMouseDown,
    onPortMouseDown,
    onEdgeClick,
    onCanvasContextMenu,
    onNodeContextMenu,
    onNodeSettingsClick,
    onNodeDeleteClick,
    onNodeDoubleClick,
    updateInput,
    resetNodeInput,
    updateWrites,
    updateReads,
    // 输入内容弹窗
    inputNode,
    inputNodeView,
    closeInputDialog,
    onInputOverlayClick,
    confirmInput,
    // 右键菜单
    ctxMenu,
    setCtxMenuEl,
    ctxAddTemplate,
    ctxAddBlank,
    ctxSaveTemplate,
    ctxOpenAiCreate,
    ctxOpenAiPolish,
    ctxEditNode,
    ctxDuplicate,
    ctxDelete,
    // 弹窗遮罩
    onOverlayMouseDown,
    openAiPolishFor,
    // 模型管理
    models,
    modelDlgOpen,
    openModelDialog,
    closeModelDialog,
    onModelOverlayClick,
    modelForm,
    setModelFormField,
    startEditModel,
    resetModelForm,
    submitModelForm,
    deleteUserModel,
    // 视频模型管理
    videoModels,
    videoProtocols,
    videoModelForm,
    setVideoModelFormField,
    startEditVideoModel,
    resetVideoModelForm,
    submitVideoModelForm,
    deleteUserVideoModel,
    // AI 提示框
    aiDialog,
    aiNode,
    aiPrompt,
    setAiPrompt,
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
    onWfSelect,
    delArmed,
    deleteWorkflowClick,
    // 续跑与产出落地
    resumeFromNode,
    rerunOnlyNode,
    onNodeRunClick,
    onNodeResumeClick,
    ctxResume,
    saveOutputToWorkspace,
    saveOutputToAsset,
    // 记忆池编辑与运行历史
    memKey,
    memValue,
    setMemKey,
    setMemValue,
    saveMemoryEntry,
    editMemoryEntry,
    removeMemoryEntry,
    onDrawerTabClick,
    historyViews,
    viewHistoryRun,
    copyLogs,
    // 提示词引用编辑器
    setPromptEditorEl,
    onPromptEditorInput,
    stripInputBlankLines,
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
