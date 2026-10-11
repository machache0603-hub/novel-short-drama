// workbench 页面主 hook:集中管理文件来源、目录树、标签页、编辑器、搜索与弹层状态。
// 视图层(index.tsx 与 components/)从这里取到所需的一切,不直接持有业务逻辑。
import { useEffect, useRef, useState } from 'react'
import type {
  ClipboardEvent as ReactClipboardEvent,
	DragEvent as ReactDragEvent,
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react'
import {
  execBlock,
  execClearFormat,
  execInline,
  execInsertImagePlaceholder,
  execInsertLinkText,
  execInsertTodo,
  execLink,
  normalizeUrl,
  toggleTodoTick,
} from './commands'
import type { BlockTag, InlineCmd } from './commands'
import {
  countWords,
  extractOutline,
  fileToHtml,
  htmlToFile,
  htmlToPlainText,
  jsonIssueOf,
  sanitizeEditorHtml,
} from './content'
import { blockAtY, caretBlock, caretRect, filterSlashItems, placeCaretIn, selectionRect } from './editorChrome'
import {
  vdocClearAll,
  vdocJumpToBlock,
  vdocLoad,
  vdocMaintain,
  vdocResyncSpacers,
  vdocStripBlankStrings,
  vdocWindowBlocks,
  vdocWords,
} from './virtualDoc'
import type { VDoc } from './virtualDoc'
import { loadOutlinePatterns, saveOutlinePatterns } from './outlineRules'
import type { SlashItem } from './editorChrome'
import { clearDraft, loadDraft, moveDraft, saveDraft } from './drafts'
import {
  HL_PALETTE_SIZE,
  applyHighlights,
  clearHighlights,
  loadHighlightRules,
  newHighlightRule,
  saveHighlightRules,
  scopesOf,
} from './highlight'
import type { HighlightRule } from './highlight'
import { isCodeFile, isEditableFile, isMarkdownFile, joinPath, parentDir, sortTree } from './fileProvider'
import type { FileProvider } from './fileProvider'
import {
  createLocalProvider,
  isFileSystemAccessSupported,
  pickLocalDirectory,
} from './localProvider'
import { useVisiblePolling } from '../../../hooks/useVisiblePolling'
import { useRemoteConnect } from '../../../components/RemoteConnect/logic/useRemoteConnect'
import { usePanelResize } from '../../../hooks/usePanelResize'
import {
  applyMark,
  blocksOf,
  clearMarkIn,
  loadMarks,
  markStorageKey,
  markTextOf,
  markedBlock,
  saveMarks,
  scopeLegacyLocalMarks,
  setMarkOn,
  stripMarkHtml,
} from './mark'
import type { MarkRef } from './mark'
import { createRemoteProvider } from './remoteProvider'
import { serverProvider } from './serverProvider'
import {
  loadDirBinding,
  loadSession,
  queryDirPermission,
  requestDirPermission,
  saveDirHandle,
  saveSession,
  saveTabScroll,
} from './session'
import { isAdminView } from '../../../utils/adminView'
import type { SavedTab } from './session'
import type {
  CtxMenuState,
  DialogButton,
  DialogState,
  OutlineItem,
  RestoreState,
  SaveState,
  SearchHit,
  SideView,
  SourceKind,
  Tab,
  TabId,
  TreeNode,
} from './types'

const LINE_NUMS_KEY = 'mojian-workbench-linenums'
const AUTOSAVE_DELAY = 1500
const DRAFT_DELAY = 1300
const EDITOR_IDLE_DELAY = 500
const EDITOR_IDLE_TIMEOUT = 700
const SEARCH_DELAY = 300
const TOAST_DURATION = 2400
const SCROLL_SAVE_DELAY = 160

function treeRevision(nodes: TreeNode[]): string {
  const paths: string[] = []
  const visit = (list: TreeNode[]) => {
    list.forEach((node) => {
      paths.push(`${node.type}:${node.path}`)
      if (node.children) visit(node.children)
    })
  }
  visit(nodes)
  return paths.join('\n')
}

function keyOf(source: SourceKind, path: string): string {
  return `${source}:${path}`
}

function parseKey(key: string): { source: SourceKind; path: string } {
  const sep = key.indexOf(':')
  return { source: key.slice(0, sep) as SourceKind, path: key.slice(sep + 1) }
}

function sameTab(id: TabId | null, source: SourceKind, path: string): boolean {
  return id !== null && id.source === source && id.path === path
}

function timeNow(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return `${fallback}:${err.message}`
  return fallback
}

function isMissingFileError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'NotFoundError'
}

export type WorkbenchController = ReturnType<typeof useWorkbench>

export function useWorkbench() {
  // ---------- 来源与目录树 ----------
  const [source, setSourceState] = useState<SourceKind>(isAdminView() ? 'server' : 'local')
  const [provider, setProvider] = useState<FileProvider | null>(null)
  const localProviderRef = useRef<FileProvider | null>(null)
  const localDirScopeRef = useRef('')
  const [localDirScope, setLocalDirScope] = useState('')
  const remoteProviderRef = useRef<FileProvider | null>(null)
  const [remoteLabel, setRemoteLabel] = useState('')
  const [remoteRoot, setRemoteRoot] = useState('') // 用户选定的远程工作目录
  const [tree, setTree] = useState<TreeNode[]>([])
  const [treeLoading, setTreeLoading] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const loadedSourcesRef = useRef(new Set<SourceKind>())

  // ---------- 标签页与编辑器 ----------
  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, setActive] = useState<TabId | null>(null)
  const activeRef = useRef<TabId | null>(null)
  const editorRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef(new Map<string, string>())
  // 最近一次确认已落盘的内容，用来区分“编辑器尚未保存”与“文件被外部程序修改”。
  const diskContentRef = useRef(new Map<string, string>())
  const diskRevisionRef = useRef(new Map<string, string>())
  // 每个文件的本地编辑序号，防止旧保存请求完成时把新输入误标成“已保存”。
  const editVersionRef = useRef(new Map<string, number>())
  const externalConflictRef = useRef(new Map<string, string | null>())
  const savingFilesRef = useRef(new Set<string>())
  const localTreeRevisionRef = useRef('')
  const localSyncErrorRef = useRef(false)
  const scrollPositionsRef = useRef(new Map<string, number>())
  const scrollRestoreRafRef = useRef(0)
  const pendingScrollRestoreRef = useRef<{ key: string; top: number } | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [savedAt, setSavedAt] = useState('')
  const [wordCount, setWordCount] = useState(0)
  const [codeIssue, setCodeIssue] = useState<string | null>(null) // 代码文件的语法检查提示(JSON)
  const [lineNums, setLineNums] = useState(() => {
    try {
      return localStorage.getItem(LINE_NUMS_KEY) === '1'
    } catch {
      return false
    }
  })
  const [outline, setOutline] = useState<OutlineItem[]>([])
  const [outlineVisible, setOutlineVisible] = useState(true)
  const [outlinePatterns, setOutlinePatterns] = useState(loadOutlinePatterns)
  const [outlinePatternInput, setOutlinePatternInput] = useState('')
  const [blockValue, setBlockValue] = useState<BlockTag>('p')

  // ---------- 正文标记(每个文件各自一个,互不影响) ----------
  const [marks, setMarksState] = useState<Record<string, MarkRef>>(loadMarks)
  const marksRef = useRef<Record<string, MarkRef>>(marks) // 供非渲染期的回调(switchActive 等)读取

  function adoptLocalDirScope(scopeId: string) {
    localDirScopeRef.current = scopeId
    setLocalDirScope(scopeId)
    const migrated = scopeLegacyLocalMarks(marksRef.current, scopeId)
    if (!migrated.changed) return
    marksRef.current = migrated.marks
    setMarksState(migrated.marks)
    saveMarks(migrated.marks)
  }

  function markKeyOf(id: TabId): string {
    return markStorageKey(id.source, id.path, localDirScopeRef.current)
  }

  function updateFileMark(key: string, next: MarkRef | null) {
    const map = { ...marksRef.current }
    if (next) map[key] = next
    else delete map[key]
    marksRef.current = map
    setMarksState(map)
    saveMarks(map)
  }

  // 正文载入 DOM 后复原本文件的标记(缓存里的 HTML 是不带标记的)。
  // 虚拟化文档的块序号跨全篇,窗口内无法按序号复原,保留记录、不在 DOM 上应用。
  function syncMarkDom(el: HTMLElement, id: TabId) {
    const key = markKeyOf(id)
    const m = marksRef.current[key]
    if (!m) {
      clearMarkIn(el)
      return
    }
    if (vdocRef.current) return
    if (!applyMark(el, m.block)) updateFileMark(key, null) // 标记所在的块已经被删掉了
  }

  // ---------- 画布交互(飞书式):/ 菜单、选中浮动条、悬浮块手柄 ----------
  const [slashMenu, setSlashMenu] = useState<{ x: number; y: number; filter: string; active: number } | null>(null)
  const [selBar, setSelBar] = useState<{ x: number; y: number } | null>(null)
  const [selStat, setSelStat] = useState<{ chars: number; words: number } | null>(null) // 选中文本统计(状态栏展示)
  const milesElRef = useRef<HTMLDivElement | null>(null) // 编辑区右侧的千字刻度层
  const milesTimerRef = useRef(0)
  const [blockMenu, setBlockMenu] = useState<{ x: number; y: number } | null>(null)
  const slashBlockRef = useRef<HTMLElement | null>(null)
  const gutterElRef = useRef<HTMLDivElement | null>(null)
  const hoveredBlockRef = useRef<HTMLElement | null>(null)
  const menuBlockRef = useRef<HTMLElement | null>(null)

  // ---------- 侧栏视图与搜索 ----------
  const [sideView, setSideView] = useState<SideView>('files')
  const sidebarResize = usePanelResize({
    storageKey: 'mojian-workbench-sidebar-w',
    defaultWidth: 264,
    // 244 以下「本地目录」段按钮会换行溢出(按钮定高 27px),最小宽度以此为准
    minWidth: 244,
    maxWidth: 480,
  })
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [searching, setSearching] = useState(false)

  // ---------- 字词高亮 ----------
  const [hlRules, setHlRules] = useState<HighlightRule[]>(loadHighlightRules)
  const [hlOpen, setHlOpen] = useState(false)
  const [hlQuickName, setHlQuickName] = useState('')

  // ---------- 插入链接弹窗 ----------
  const [linkDialog, setLinkDialog] = useState(false)
  const [linkUrl, setLinkUrl] = useState('https://')
  const linkSelRef = useRef<Range | null>(null) // 打开弹窗前的编辑器选区

  // ---------- 弹层与提示 ----------
  const [ctxMenu, setCtxMenu] = useState<CtxMenuState | null>(null)
  const ctxMenuRef = useRef<HTMLDivElement | null>(null)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const renamingGuardRef = useRef<string | null>(null)
  const [restore, setRestore] = useState<RestoreState | null>(null)

  // ---------- 会话持久化(刷新后恢复目录与标签页) ----------
  const [reconnect, setReconnect] = useState<{ name: string } | null>(null) // 待重新授权的上次目录
  const pendingHandleRef = useRef<FileSystemDirectoryHandle | null>(null)
  const sessionReadyRef = useRef(false) // 恢复完成前不回写存档,避免覆盖

  const saveTimerRef = useRef(0)
  const draftTimerRef = useRef(0)
  const editorWorkTimerRef = useRef(0)
  const editorIdleWorkRef = useRef(0)
  const editorWorkRevisionRef = useRef(0)
  // contentEditable DOM 是正在编辑文件的实时数据源。输入时只设脏标记，
  // 不每个按键都把几万字 DOM 清洗、序列化一遍。
  const editorDomDirtyRef = useRef(false)
  const toastTimerRef = useRef(0)
  const searchTimerRef = useRef(0)
  const searchSeqRef = useRef(0)
  const scrollSaveTimerRef = useRef(0)

  function providerFor(kind: SourceKind): FileProvider | null {
    if (kind === 'server') return serverProvider
    if (kind === 'remote') return remoteProviderRef.current
    return localProviderRef.current
  }


  function showToast(message: string) {
    setToast(message)
    window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), TOAST_DURATION)
  }

  function clearLocalTracking() {
    for (const key of [...diskContentRef.current.keys()]) {
      if (key.startsWith('local:')) diskContentRef.current.delete(key)
    }
    for (const key of [...externalConflictRef.current.keys()]) {
      if (key.startsWith('local:')) externalConflictRef.current.delete(key)
    }
    for (const key of [...diskRevisionRef.current.keys()]) {
      if (key.startsWith('local:')) diskRevisionRef.current.delete(key)
    }
    localTreeRevisionRef.current = ''
    localSyncErrorRef.current = false
  }

  // ---------- 目录树 ----------
  async function refreshTree(p: FileProvider) {
    setTreeLoading(true)
    try {
      // 统一排序:目录在前,名称按拼音 + 数字自然序(所有来源一致,后端原始顺序不可靠)
      const nodes = sortTree(await p.tree())
      if (p.kind === 'local') localTreeRevisionRef.current = treeRevision(nodes)
      setTree(nodes)
      // 每个来源首次载入时,默认展开第一层目录
      if (!loadedSourcesRef.current.has(p.kind)) {
        loadedSourcesRef.current.add(p.kind)
        setExpanded((prev) => {
          const next = new Set(prev)
          nodes.filter((n) => n.type === 'dir').forEach((n) => next.add(keyOf(p.kind, n.path)))
          return next
        })
      }
    } catch (err) {
      setTree([])
      showToast(errMsg(err, p.kind === 'server' ? '服务器连接失败' : '读取目录失败'))
    } finally {
      setTreeLoading(false)
    }
  }

  async function setSource(kind: SourceKind) {
    if (kind === source) return
    persistActiveContent()
    setSourceState(kind)
    setCtxMenu(null)
    startRename(null)
    window.clearTimeout(searchTimerRef.current)
    searchSeqRef.current++
    setQuery('')
    setHits(null)
    setSearching(false)
    const p = providerFor(kind)
    setProvider(p)
    setTree([])
    if (p) await refreshTree(p)
  }

  async function pickFolder() {
    if (!isFileSystemAccessSupported()) {
      showToast('当前浏览器不支持打开本地目录,请使用桌面版 Chrome / Edge')
      return
    }
    try {
      const handle = await pickLocalDirectory()
      const binding = await saveDirHandle(handle) // 按根目录身份持久化，切回后恢复同一标记作用域。
      adoptLocalDirScope(binding.scopeId)
      pendingHandleRef.current = null
      setReconnect(null)
      const p = createLocalProvider(handle)
      localProviderRef.current = p
      clearLocalTracking()
      loadedSourcesRef.current.delete('local')
      // 旧目录的本地标签已经失效,直接关掉
      rememberActiveScroll()
      tabs.filter((t) => t.source === 'local').forEach((t) => forgetFileScroll(t.source, t.path))
      const nextTabs = tabs.filter((t) => t.source !== 'local')
      setTabs(nextTabs)
      if (activeRef.current?.source === 'local') {
        activeRef.current = null
        const neighbor = nextTabs[nextTabs.length - 1]
        switchActive(neighbor ? { source: neighbor.source, path: neighbor.path } : null, nextTabs)
      }
      setProvider(p)
      await refreshTree(p)
      showToast(`已打开文件夹「${handle.name}」`)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return // 用户取消
      showToast(errMsg(err, '打开文件夹失败'))
    }
  }


  function isExpanded(path: string): boolean {
    return expanded.has(keyOf(source, path))
  }

  function toggleDir(path: string) {
    const key = keyOf(source, path)
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function onNodeClick(node: TreeNode) {
    if (renamingPath === node.path) return
    if (node.type === 'dir') toggleDir(node.path)
    else void openFile(node)
  }

  function onNodeKeyDown(e: ReactKeyboardEvent, node: TreeNode) {
    if (e.target !== e.currentTarget) return // 忽略重命名输入框冒泡上来的按键
    if (e.key === 'Enter') onNodeClick(node)
  }

  // ---------- 标签页与编辑器 ----------
  // ---------- 超长文档虚拟化(头/窗/尾) ----------

  const vdocRef = useRef<VDoc | null>(null)
  const scrollerElRef = useRef<HTMLDivElement | null>(null)
  const vdocRafRef = useRef(0)

  function setScrollerEl(el: HTMLDivElement | null) {
    scrollerElRef.current = el
  }

  function rememberActiveScroll() {
    const id = activeRef.current
    const scroller = scrollerElRef.current
    if (!id || !scroller) return
    const key = keyOf(id.source, id.path)
    if (pendingScrollRestoreRef.current?.key === key) return
    scrollPositionsRef.current.set(key, scroller.scrollTop)
  }

  // 正文 DOM 换成另一个文件后再恢复位置;双 RAF 跨过 React 提交与浏览器布局帧,
  // 避免刷新恢复会话时滚动高度尚未展开,目标位置被提前钳制为 0。
  function restoreFileScroll(id: TabId) {
    window.cancelAnimationFrame(scrollRestoreRafRef.current)
    const key = keyOf(id.source, id.path)
    const pending = pendingScrollRestoreRef.current
    const top = pending?.key === key ? pending.top : (scrollPositionsRef.current.get(key) ?? 0)
    pendingScrollRestoreRef.current = { key, top }
    scrollRestoreRafRef.current = window.requestAnimationFrame(() => {
      scrollRestoreRafRef.current = window.requestAnimationFrame(() => {
        scrollRestoreRafRef.current = 0
        if (!sameTab(activeRef.current, id.source, id.path)) return
        const scroller = scrollerElRef.current
        if (scroller) {
          scroller.scrollTop = top
          scrollPositionsRef.current.set(key, scroller.scrollTop)
        }
        if (pendingScrollRestoreRef.current?.key === key) pendingScrollRestoreRef.current = null
      })
    })
  }

  function forgetFileScroll(sourceKind: SourceKind, path: string) {
    const key = keyOf(sourceKind, path)
    scrollPositionsRef.current.delete(key)
    if (pendingScrollRestoreRef.current?.key === key) pendingScrollRestoreRef.current = null
  }

  // 编辑器内容 → 存缓存/落盘用的完整 HTML。
  // 虚拟化时只清洗窗口部分(头尾字符串在进入时已是清洗过的内容),每次编辑 O(窗口)
  function serializeEditorContent(el: HTMLElement): string {
    const v = vdocRef.current
    if (!v) return sanitizeEditorHtml(stripMarkHtml(el.innerHTML))
    const winHtml = vdocWindowBlocks(el)
      .map((b) => b.outerHTML)
      .join('')
    return v.head.join('') + sanitizeEditorHtml(stripMarkHtml(winHtml)) + v.tail.join('')
  }

  // 统一的内容载入口:超长文档启用虚拟化(只挂窗口),否则整篇 innerHTML
  function loadEditorContent(el: HTMLElement, html: string) {
    vdocRef.current = vdocLoad(el, html)
    if (!vdocRef.current) el.innerHTML = html
    editorDomDirtyRef.current = false
  }

  function persistActiveContent() {
    const id = activeRef.current
    const el = editorRef.current
    if (!id || !el || !editorDomDirtyRef.current) return
    syncMarkRecord(el, id)
    contentRef.current.set(keyOf(id.source, id.path), serializeEditorContent(el))
    editorDomDirtyRef.current = false
  }

  // 代码文件(JSON)的语法检查提示:活动文件不是代码类型时清空。
  // 注意不能用 innerText 取文本:它在 <p> 块之间产生双换行,报错行号会算错。
  function refreshCodeIssue(el: HTMLElement | null, id: TabId | null) {
    setCodeIssue(el && id && isCodeFile(id.path) ? jsonIssueOf(htmlToPlainText(el.innerHTML)) : null)
  }

  // 从缓存的 HTML 重算大纲与字数(不依赖编辑器是否已挂载)
  function computeStats(html: string, patterns = outlinePatterns) {
    const tmp = document.createElement('div')
    tmp.innerHTML = html
    setOutline(extractOutline(tmp, patterns))
    setWordCount(countWords(tmp.textContent ?? ''))
  }

  function extractActiveOutline(el: HTMLElement, id: TabId, patterns = outlinePatterns): OutlineItem[] {
    if (!vdocRef.current) return extractOutline(el, patterns)
    const html = contentRef.current.get(keyOf(id.source, id.path)) ?? serializeEditorContent(el)
    const tmp = document.createElement('div')
    tmp.innerHTML = html
    return extractOutline(tmp, patterns)
  }

  function switchActive(id: TabId | null, tabsNow?: Tab[]) {
    persistActiveContent()
    cancelDeferredEditorWork()
    rememberActiveScroll()
    setSlashMenu(null)
    setBlockMenu(null)
    setSelBar(null)
    setActive(id)
    activeRef.current = id
    if (id) {
      const html = contentRef.current.get(keyOf(id.source, id.path)) ?? '<p><br></p>'
      // 编辑器已挂载时直接载入;尚未挂载时由 setEditorEl 在挂载后载入
      const el = editorRef.current
      if (el) {
        loadEditorContent(el, html)
        syncMarkDom(el, id)
        applyHighlights(el, hlRules, id.path)
      }
      restoreFileScroll(id)
      computeStats(html)
      refreshCodeIssue(el, id)
      scheduleMilestones()
    } else {
      window.cancelAnimationFrame(scrollRestoreRafRef.current)
      scrollRestoreRafRef.current = 0
      pendingScrollRestoreRef.current = null
      if (scrollerElRef.current) scrollerElRef.current.scrollTop = 0
      setOutline([])
      setWordCount(0)
      clearHighlights()
      setCodeIssue(null)
    }
    const list = tabsNow ?? tabs
    const tab = id ? list.find((t) => sameTab(id, t.source, t.path)) : undefined
    setSaveState(tab?.dirty ? 'editing' : 'saved')
  }

  // ---------- 远程服务器(SSH/SFTP) ----------
  // 关掉所有远程标签:断开或换根目录后,旧的相对路径都已失效
  function closeRemoteTabs() {
    rememberActiveScroll()
    tabs.filter((t) => t.source === 'remote').forEach((t) => forgetFileScroll(t.source, t.path))
    setTabs((prev) => prev.filter((t) => t.source !== 'remote'))
    if (activeRef.current?.source === 'remote') {
      activeRef.current = null
      switchActive(null, [])
    }
  }

  // 在目录选择器里选定目录后:以该目录为根建 provider 并切到远程来源
  async function onRemoteConnected(session: { server: string; user: string; root: string }) {
    const label = `${session.user}@${session.server}`
    const p = createRemoteProvider(session.root, label)
    remoteProviderRef.current = p
    setRemoteLabel(label)
    setRemoteRoot(session.root)
    loadedSourcesRef.current.delete('remote')
    closeRemoteTabs()
    setSourceState('remote')
    setProvider(p)
    setTree([])
    await refreshTree(p)
  }

  const onRemoteConnectedRef = useRef(onRemoteConnected)
  useEffect(() => {
    onRemoteConnectedRef.current = onRemoteConnected
  })
  const remote = useRemoteConnect('workbench', (s) => void onRemoteConnectedRef.current(s))

  async function disconnectRemoteSource() {
    await remote.disconnect()
    remoteProviderRef.current = null
    setRemoteLabel('')
    setRemoteRoot('')
    closeRemoteTabs()
    await setSource('server')
    showToast('已断开远程服务器')
  }

  // 侧栏「远程」按钮:已连接且选过目录则切过去,否则弹连接/选目录弹窗
  function onRemoteSourceClick() {
    if (remote.connected && remoteProviderRef.current) void setSource('remote')
    else remote.openDialog()
  }

  // 回调式 ref:编辑器挂载时载入当前活动标签的内容。
  // 回调 ref 会因重渲染被反复触发,只有全新挂载(DOM 还是空的)才允许写入内容;
  // 否则每次输入都会重建正文——光标被打回开头、浏览器撤销栈也会被清空。
  function setEditorEl(el: HTMLDivElement | null) {
    editorRef.current = el
    const id = activeRef.current
    if (el && id && el.innerHTML === '') {
      loadEditorContent(el, contentRef.current.get(keyOf(id.source, id.path)) ?? '<p><br></p>')
      syncMarkDom(el, id)
      applyHighlights(el, hlRules, id.path)
      refreshCodeIssue(el, id)
      scheduleMilestones()
      restoreFileScroll(id)
    }
  }

  /* ---------- 会话恢复 ---------- */

  // 按存档批量重开标签页(读取失败的文件跳过),返回成功打开的列表
  async function reopenTabs(saved: SavedTab[], kind: SourceKind, p: FileProvider): Promise<Tab[]> {
    const opened: Tab[] = []
    for (const t of saved) {
      if (t.source !== kind) continue
      try {
        const raw = await p.read(t.path)
        const key = keyOf(t.source, t.path)
        const html = fileToHtml(raw, isCodeFile(t.path), isMarkdownFile(t.path))
        contentRef.current.set(key, html)
        editVersionRef.current.delete(key)
        if (t.source === 'local') {
          diskContentRef.current.set(key, html)
          const revision = await p.revision?.(t.path)
          if (revision !== undefined) diskRevisionRef.current.set(key, revision)
        }
        const scrollTop = Number.isFinite(t.scrollTop) ? Math.max(0, Number(t.scrollTop)) : 0
        scrollPositionsRef.current.set(keyOf(t.source, t.path), scrollTop)
        opened.push({ source: t.source, path: t.path, name: t.name, dirty: false })
      } catch {
        // 文件已被移动或删除,跳过
      }
    }
    return opened
  }

  // 页面挂载时恢复上次会话:来源、本地目录(含授权检查)、展开状态与标签页
  async function restoreSession() {
    const saved = loadSession()
    if (saved?.expanded?.length) {
      setExpanded(new Set(saved.expanded))
      // 已有展开存档时,跳过“首次载入默认展开第一层”的逻辑
      loadedSourcesRef.current.add('local')
      loadedSourcesRef.current.add('server')
    }

    let localReady = false
    if (isFileSystemAccessSupported()) {
      const binding = await loadDirBinding()
      if (binding) {
        adoptLocalDirScope(binding.scopeId)
        if ((await queryDirPermission(binding.handle)) === 'granted') {
          localProviderRef.current = createLocalProvider(binding.handle)
          localReady = true
        } else {
          // 浏览器要求用户手势才能重新授权,先挂出「重新连接」提示
          pendingHandleRef.current = binding.handle
          setReconnect({ name: binding.handle.name })
        }
      }
    }

    const kind: SourceKind = isAdminView() ? 'server' : (saved?.source === 'server' ? 'server' : 'local')
    setSourceState(kind)
    const p = kind === 'server' ? serverProvider : localProviderRef.current
    if (p) {
      setProvider(p)
      await refreshTree(p)
    }

    // 恢复标签页:服务器标签始终可恢复,本地标签需目录已自动连上
    const opened: Tab[] = []
    if (saved?.tabs?.length) {
      opened.push(...(await reopenTabs(saved.tabs, 'server', serverProvider)))
      if (localReady && localProviderRef.current) {
        opened.push(...(await reopenTabs(saved.tabs, 'local', localProviderRef.current)))
      }
    }
    if (opened.length > 0) {
      setTabs(opened)
      const savedActive = saved?.active ? parseKey(saved.active) : null
      const act =
        savedActive && opened.some((o) => sameTab(savedActive, o.source, o.path))
          ? savedActive
          : { source: opened[0].source, path: opened[0].path }
      switchActive(act, opened)
    }
    sessionReadyRef.current = true
  }

  const restoreSessionRef = useRef(restoreSession)
  useEffect(() => {
    restoreSessionRef.current = restoreSession
  })
  useEffect(() => {
    void restoreSessionRef.current()
  }, [])

  // 会话存档:来源 / 标签页 / 活动标签 / 展开状态 / 各文件滚动位置。
  useEffect(() => {
    if (!sessionReadyRef.current) return
    saveSession({
      source,
      tabs: tabs.map((t) => ({
        source: t.source,
        path: t.path,
        name: t.name,
        scrollTop: scrollPositionsRef.current.get(keyOf(t.source, t.path)) ?? 0,
      })),
      active: active ? keyOf(active.source, active.path) : null,
      expanded: [...expanded],
    })
  }, [source, tabs, active, expanded])

  // 「重新连接」上次的本地目录(点击触发,满足浏览器授权的用户手势要求)
  async function reconnectFolder() {
    const handle = pendingHandleRef.current
    if (!handle) return
    if (!(await requestDirPermission(handle))) {
      showToast('未获得目录访问授权,可点击「打开文件夹」重新选择')
      return
    }
    pendingHandleRef.current = null
    setReconnect(null)
    const p = createLocalProvider(handle)
    localProviderRef.current = p
    clearLocalTracking()
    if (source === 'local') {
      setProvider(p)
      await refreshTree(p)
    }
    // 补开该目录下上次未能恢复的本地标签
    const saved = loadSession()
    if (saved?.tabs?.length) {
      const already = new Set(tabs.map((t) => keyOf(t.source, t.path)))
      const opened = (await reopenTabs(saved.tabs, 'local', p)).filter(
        (t) => !already.has(keyOf(t.source, t.path)),
      )
      if (opened.length > 0) {
        const nextTabs = [...tabs, ...opened]
        setTabs(nextTabs)
        if (!activeRef.current) {
          switchActive({ source: opened[0].source, path: opened[0].path }, nextTabs)
        }
      }
    }
    showToast(`已重新连接「${handle.name}」`)
  }

  function dismissReconnect() {
    pendingHandleRef.current = null
    setReconnect(null)
  }


  async function openFile(node: TreeNode) {
    if (node.type !== 'file' || !provider) return
    const id: TabId = { source, path: node.path }
    const existing = tabs.find((t) => sameTab(id, t.source, t.path))
    if (existing) {
      activateTab(existing)
      return
    }
    try {
      const raw = await provider.read(node.path)
      const html = fileToHtml(raw, isCodeFile(node.path), isMarkdownFile(node.path))
      const key = keyOf(source, node.path)
      contentRef.current.set(key, html)
      editVersionRef.current.delete(key)
      if (source === 'local') {
        diskContentRef.current.set(key, html)
        externalConflictRef.current.delete(key)
        const revision = await provider.revision?.(node.path)
        if (revision !== undefined) diskRevisionRef.current.set(key, revision)
      }
      const draft = loadDraft(source, node.path)
      if (draft !== null && draft !== html) {
        setRestore({ source, path: node.path, name: node.name })
      } else if (draft !== null) {
        clearDraft(source, node.path)
      }
      const nextTabs = [...tabs, { source, path: node.path, name: node.name, dirty: false }]
      setTabs(nextTabs)
      switchActive(id, nextTabs)
    } catch (err) {
      showToast(errMsg(err, '打开文件失败'))
    }
  }

  function activateTab(tab: Tab) {
    const id = { source: tab.source, path: tab.path }
    if (!sameTab(active, tab.source, tab.path)) switchActive(id)
    if (externalConflictRef.current.has(keyOf(tab.source, tab.path))) promptExternalConflict(id)
  }

  function onTabClose(e: ReactMouseEvent, tab: Tab) {
    e.stopPropagation()
    tryCloseTab(tab)
  }

  function tryCloseTab(tab: Tab) {
    if (!tab.dirty) {
      closeTab(tab, false)
      return
    }
    setDialog({
      title: '未保存的更改',
      body: `「${tab.name}」有尚未保存的修改。关闭前要保存吗?`,
      buttons: [
        { label: '取消', kind: 'normal' },
        { label: '不保存', kind: 'normal', action: () => closeTab(tab, true) },
        {
          label: '保存并关闭',
          kind: 'primary',
          action: () => {
            if (sameTab(activeRef.current, tab.source, tab.path)) persistActiveContent()
            void doSave({ source: tab.source, path: tab.path }).then(() => closeTab(tab, false))
          },
        },
      ],
    })
  }

  function closeTab(tab: Tab, discardDraft: boolean) {
    if (discardDraft) clearDraft(tab.source, tab.path)
    const idx = tabs.findIndex((t) => t.source === tab.source && t.path === tab.path)
    if (idx < 0) return
    const next = tabs.filter((_, i) => i !== idx)
    setTabs(next)
    if (sameTab(activeRef.current, tab.source, tab.path)) {
      rememberActiveScroll()
      activeRef.current = null // 关闭中的标签不再回写缓存
      const neighbor = next[Math.min(idx, next.length - 1)]
      switchActive(neighbor ? { source: neighbor.source, path: neighbor.path } : null, next)
    }
    forgetFileScroll(tab.source, tab.path)
    const key = keyOf(tab.source, tab.path)
    contentRef.current.delete(key)
    diskContentRef.current.delete(key)
    diskRevisionRef.current.delete(key)
    editVersionRef.current.delete(key)
    externalConflictRef.current.delete(key)
    if (restore && restore.source === tab.source && restore.path === tab.path) setRestore(null)
  }

  // 正文变动后校准本文件的标记:块被删掉就撤销,序号变了(上方增删块)就更新记录。
  // 虚拟化文档不校准(标记块可能在未挂载的头尾里,不能据此误删记录)。
  function syncMarkRecord(el: HTMLElement, id: TabId) {
    if (vdocRef.current) return
    const key = markKeyOf(id)
    const m = marksRef.current[key]
    if (!m) return
    const block = markedBlock(el)
    if (!block) {
      updateFileMark(key, null)
      return
    }
    const index = blocksOf(el).indexOf(block)
    const text = markTextOf(block)
    if (index !== m.block || text !== m.text) updateFileMark(key, { ...m, block: index, text })
  }

  function cancelDeferredEditorWork() {
    editorWorkRevisionRef.current++
    window.clearTimeout(editorWorkTimerRef.current)
    editorWorkTimerRef.current = 0
    if (editorIdleWorkRef.current && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(editorIdleWorkRef.current)
    }
    editorIdleWorkRef.current = 0
  }

  // 模仿代码编辑器的输入策略:键入阶段不扫描全文，用户停顿后再把多次变更
  // 合并成一次 DOM 快照、字数、大纲、高亮与千字刻度更新。
  function scheduleDeferredEditorWork(id: TabId) {
    cancelDeferredEditorWork()
    const revision = editorWorkRevisionRef.current
    editorWorkTimerRef.current = window.setTimeout(() => {
      editorWorkTimerRef.current = 0
      const run = () => {
        editorIdleWorkRef.current = 0
        if (revision !== editorWorkRevisionRef.current || !sameTab(activeRef.current, id.source, id.path)) return
        const el = editorRef.current
        if (!el) return
        persistActiveContent()
        if (revision !== editorWorkRevisionRef.current || !sameTab(activeRef.current, id.source, id.path)) return
        const plain = el.textContent ?? ''
        setWordCount(vdocRef.current ? vdocWords(el, vdocRef.current) : countWords(plain))
        setOutline(extractActiveOutline(el, id))
        applyHighlights(el, hlRules, id.path)
        refreshCodeIssue(el, id)
        scheduleMilestones()
      }
      if (typeof window.requestIdleCallback === 'function') {
        editorIdleWorkRef.current = window.requestIdleCallback(run, { timeout: EDITOR_IDLE_TIMEOUT })
      } else {
        editorWorkTimerRef.current = window.setTimeout(run, 0)
      }
    }, EDITOR_IDLE_DELAY)
  }

  function markEdited() {
    const id = activeRef.current
    const el = editorRef.current
    if (!id || !el) return
    const key = keyOf(id.source, id.path)
    editorDomDirtyRef.current = true
    editVersionRef.current.set(key, (editVersionRef.current.get(key) ?? 0) + 1)
    // 只在首次变脏时更新标签，避免每个字都让整个工作台 React 重渲染。
    setTabs((prev) => {
      const index = prev.findIndex((t) => sameTab(id, t.source, t.path))
      if (index < 0 || prev[index].dirty) return prev
      const next = [...prev]
      next[index] = { ...next[index], dirty: true }
      return next
    })
    setSaveState('editing')
    scheduleDeferredEditorWork(id)
    window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => void doSave(id), AUTOSAVE_DELAY)
    window.clearTimeout(draftTimerRef.current)
    draftTimerRef.current = window.setTimeout(() => {
      if (sameTab(activeRef.current, id.source, id.path)) persistActiveContent()
      saveDraft(id.source, id.path, contentRef.current.get(key) ?? '')
    }, DRAFT_DELAY)
  }

  function onEditorInput() {
    markEdited()
    syncSlashMenu()
  }

  /* ---------- 粘贴:小文本走原生(保留撤销),大文本构建 DOM 片段一次插入 ---------- */

  // 原生 execCommand 对多行文本逐行建块、逐条登记撤销,大文本会卡住页面数秒;
  // 超过阈值改为直接拼 DocumentFragment 一次插入(毫秒级),代价是该次粘贴不可 Ctrl+Z
  const PASTE_NATIVE_CHARS = 4000

  // 在光标处整体插入多行纯文本:光标所在块从光标处断开,第一行并入前半段,
  // 其余各行逐行成 <p> 块,原块尾部内容接到最后一行末尾;返回是否成功。
  function bulkPasteInsert(text: string): boolean {
    const el = editorRef.current
    const sel = window.getSelection()
    if (!el || !sel || sel.rangeCount === 0) return false
    let range = sel.getRangeAt(0)
    if (!el.contains(range.commonAncestorContainer)) return false
    if (!range.collapsed) range.deleteContents()
    let block = caretBlock(el)
    if (!block) {
      // 空编辑器/光标不在块内:先补一个空段落作为插入点
      const seed = document.createElement('p')
      seed.appendChild(document.createElement('br'))
      el.appendChild(seed)
      placeCaretIn(seed)
      block = seed
    }
    range = sel.getRangeAt(0)
    // 光标到块尾的内容剪出,粘贴完成后接回最后一行末尾
    const tail = document.createRange()
    tail.setStart(range.startContainer, range.startOffset)
    tail.setEnd(block, block.childNodes.length)
    const tailFrag = tail.extractContents()
    if (block.childNodes.length === 1 && block.firstChild instanceof HTMLBRElement) {
      block.firstChild.remove() // 空段落的占位 <br>
    }
    const lines = text.split('\n')
    const firstText = document.createTextNode(lines[0])
    block.appendChild(firstText)
    let caretNode: Node = firstText
    let caretOffset = firstText.length
    let lastBlock: HTMLElement = block
    if (lines.length > 1) {
      const frag = document.createDocumentFragment()
      for (let i = 1; i < lines.length; i++) {
        const p = document.createElement('p')
        if (lines[i] === '') {
          p.appendChild(document.createElement('br'))
          caretNode = p
          caretOffset = 0
        } else {
          const t = document.createTextNode(lines[i])
          p.appendChild(t)
          caretNode = t
          caretOffset = t.length
        }
        frag.appendChild(p)
        lastBlock = p
      }
      block.after(frag)
    }
    if (tailFrag.childNodes.length > 0) {
      if (lastBlock !== block && lastBlock.childNodes.length === 1 && lastBlock.firstChild instanceof HTMLBRElement) {
        lastBlock.firstChild.remove()
      }
      lastBlock.appendChild(tailFrag)
    }
    const r = document.createRange()
    r.setStart(caretNode, caretOffset)
    r.collapse(true)
    sel.removeAllRanges()
    sel.addRange(r)
    return true
  }

  // 粘贴/拖放共用的纯文本插入入口
  function insertPlainText(text: string) {
    if (!text) return
    if (text.length <= PASTE_NATIVE_CHARS) {
      document.execCommand('insertText', false, text)
      onEditorInput()
      return
    }
    if (bulkPasteInsert(text)) {
      onEditorInput()
      showToast(`已粘贴 ${text.length.toLocaleString('zh-CN')} 字符(内容较大,本次不可撤销)`)
    } else {
      // 定位失败的兜底:退回原生插入
      document.execCommand('insertText', false, text)
      onEditorInput()
    }
  }

  // 富文本剪贴板可能携带脚本、事件属性和外部样式;编辑区统一按纯文本粘贴。
  function onEditorPaste(e: ReactClipboardEvent<HTMLDivElement>) {
    e.preventDefault()
    insertPlainText(e.clipboardData.getData('text/plain'))
  }

	// 拖入的 HTML 与文件同样可能包含活动内容；只接受纯文本。
	function onEditorDrop(e: ReactDragEvent<HTMLDivElement>) {
		e.preventDefault()
		insertPlainText(e.dataTransfer.getData('text/plain'))
	}

  function onEditorClick(e: ReactMouseEvent) {
    // contentEditable 里点链接默认只是放光标,这里接管为打开链接(新标签页);
    // 要编辑链接文字,可从旁边的文字点入后用方向键移动光标。
    const link = e.target instanceof HTMLElement ? e.target.closest('a') : null
    if (link && editorRef.current?.contains(link)) {
      e.preventDefault()
      const href = link.getAttribute('href') ?? ''
      if (/^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener')
      return
    }
    if (toggleTodoTick(e.target)) markEdited()
  }

  /* ---------- 正文标记(每个文件各自一个) ---------- */

  // markBlock 把标记打到指定段落:只影响本文件的标记(同文件换位置=移动,其他文件的标记保留);
  // 已经是标记段落时再打一次 = 取消标记。
  function markBlock(block: HTMLElement) {
    const el = editorRef.current
    const id = activeRef.current
    if (!el || !id || !el.contains(block)) return
    const key = markKeyOf(id)
    if (markedBlock(el) === block) {
      clearMarkIn(el)
      updateFileMark(key, null)
      showToast('已取消标记')
      return
    }
    const hadMark = marksRef.current[key] !== undefined
    setMarkOn(el, block)
    updateFileMark(key, {
      source: id.source,
      path: id.path,
      name: tabs.find((t) => sameTab(id, t.source, t.path))?.name ?? id.path,
      block: blocksOf(el).indexOf(block),
      text: markTextOf(block),
    })
    showToast(hadMark ? '本文件的标记已移到这里' : '已打上标记')
  }

  // 工具栏 / Ctrl+M:在光标所在段落打标记
  function toggleMark() {
    const el = editorRef.current
    if (!el || !activeRef.current) {
      showToast('请先打开一个文件')
      return
    }
    const block = caretBlock(el)
    if (!block) {
      showToast('把光标放到要标记的段落里,再打标记')
      return
    }
    markBlock(block)
  }

  // 跳到当前文件的标记处(标记按文件独立,状态栏展示的就是本文件的)
  function gotoMark() {
    const el = editorRef.current
    const id = activeRef.current
    if (!el || !id) return
    const key = markKeyOf(id)
    const m = marksRef.current[key]
    if (!m) return
    const block = markedBlock(el)
    if (!block) {
      if (vdocRef.current) {
        showToast('超长文档暂不支持跳转标记')
        return
      }
      showToast('标记所在的段落已不存在')
      updateFileMark(key, null)
      return
    }
    block.scrollIntoView({ behavior: 'smooth', block: 'center' })
    placeCaretIn(block)
    el.focus()
  }

  function clearMark() {
    const el = editorRef.current
    if (el) clearMarkIn(el)
    const id = activeRef.current
    if (id) updateFileMark(markKeyOf(id), null)
    showToast('已清除本文件的标记')
  }

  /* ---------- “/” 插入菜单 ---------- */

  const slashItems: SlashItem[] = slashMenu ? filterSlashItems(slashMenu.filter) : []

  // “/”菜单只关心段首的极少文字。不用 block.textContent 拼接整段，
  // 否则整章在一个段落时，每次键入都会复制几万字。
  function blockTextPrefix(block: HTMLElement, limit: number): string {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    let prefix = ''
    for (let node = walker.nextNode(); node && prefix.length < limit; node = walker.nextNode()) {
      const text = node.nodeValue ?? ''
      prefix += text.slice(0, limit - prefix.length)
    }
    return prefix
  }

  // 输入后同步 “/” 菜单:段落以 / 开头时打开并按后续输入过滤,否则关闭。
  // 代码文件(JSON)不做富文本插入,菜单不弹出。
  function syncSlashMenu() {
    const el = editorRef.current
    if (!el) return
    const id = activeRef.current
    if (id && isCodeFile(id.path)) {
      if (slashMenu) setSlashMenu(null)
      return
    }
    const block = caretBlock(el)
    const text = block ? blockTextPrefix(block, 13) : ''
    const matched = text.startsWith('/') && filterSlashItems(text.slice(1)).length > 0
    if (block && block.tagName === 'P' && matched && text.length <= 12) {
      slashBlockRef.current = block
      const rect = caretRect() ?? block.getBoundingClientRect()
      setSlashMenu((prev) => ({
        x: rect.left,
        y: rect.bottom + 6,
        filter: text.slice(1),
        active: prev && prev.filter === text.slice(1) ? prev.active : 0,
      }))
    } else if (slashMenu) {
      setSlashMenu(null)
    }
  }

  function applySlashItem(item: SlashItem | undefined) {
    const block = slashBlockRef.current
    const el = editorRef.current
    setSlashMenu(null)
    if (!item || !block || !el) return
    // 清掉触发菜单的 “/xx” 文本再执行插入
    block.textContent = ''
    block.appendChild(document.createElement('br'))
    placeCaretIn(block)
    el.focus()
    switch (item.kind) {
      case 'ul':
        execInline('insertUnorderedList')
        break
      case 'ol':
        execInline('insertOrderedList')
        break
      case 'todo':
        execInsertTodo()
        break
      case 'hr':
        execInline('insertHorizontalRule')
        break
      case 'img':
        execInsertImagePlaceholder()
        break
      default:
        execBlock(item.kind)
    }
    markEdited()
  }

  function onSlashPick(index: number) {
    applySlashItem(slashItems[index])
  }

  function onSlashHover(index: number) {
    setSlashMenu((prev) => (prev ? { ...prev, active: index } : prev))
  }

  // 编辑器按键:菜单打开时接管 ↑↓/Enter/Esc
  // 大选区删除阈值:超过后跳过浏览器的逐块删除与撤销登记(全选删除卡顿的来源),
  // 直接整体移除选区内容;代价是该次删除不可 Ctrl+Z
  const BULK_DELETE_CHARS = 5_000

  function tryBulkDelete(): boolean {
    const el = editorRef.current
    const sel = window.getSelection()
    if (!el || !sel || sel.rangeCount === 0 || sel.isCollapsed) return false
    const range = sel.getRangeAt(0)
    if (!el.contains(range.commonAncestorContainer)) return false
    if (range.toString().length <= BULK_DELETE_CHARS) return false
    // 虚拟化文档里选满整个窗口 ≈ 用户想清空全文:头尾一并清掉
    const v = vdocRef.current
    const fullWindow = v !== null && range.toString().length >= (el.textContent ?? '').length - 2
    range.deleteContents()
    if (v && fullWindow) {
      vdocClearAll(el, v)
      const p = el.querySelector('p')
      if (p) placeCaretIn(p)
      onEditorInput()
      refreshSelBar()
      showToast('已清空全文(内容较大,本次不可撤销)')
      return true
    }
    if (!el.firstElementChild || vdocWindowBlocks(el).length === 0) {
      // 全选删除把结构清空了,补一个空段落并把光标放进去
      if (v) {
        vdocClearAll(el, v)
      } else {
        el.innerHTML = '<p><br></p>'
      }
      const p = el.querySelector('p')
      if (p) placeCaretIn(p)
    } else {
      sel.removeAllRanges()
      sel.addRange(range)
    }
    onEditorInput()
    refreshSelBar() // 选区没了,收起浮动工具条并清掉状态栏的选中统计
    showToast('已删除所选内容(内容较大,本次不可撤销)')
    return true
  }

  function onEditorKeyDown(e: ReactKeyboardEvent) {
    // 大选区的 Delete/Backspace 走快速路径,避免整页卡死
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (tryBulkDelete()) {
        e.preventDefault()
        return
      }
    }
    if (!slashMenu) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const n = slashItems.length
      if (n === 0) return
      const delta = e.key === 'ArrowDown' ? 1 : n - 1
      setSlashMenu({ ...slashMenu, active: (slashMenu.active + delta) % n })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      applySlashItem(slashItems[slashMenu.active])
    } else if (e.key === 'Escape') {
      setSlashMenu(null)
    }
  }

  /* ---------- 选中文本浮动工具条 ---------- */

  function refreshSelBar() {
    const el = editorRef.current
    const id = activeRef.current
    // 代码文件(JSON)不提供富文本格式化,选中不弹工具条
    const rect = el && !(id && isCodeFile(id.path)) ? selectionRect(el) : null
    if (rect) setSelBar({ x: rect.left + rect.width / 2, y: rect.top })
    else if (selBar) setSelBar(null)
  }

  // 选中统计:监听全局 selectionchange,鼠标拖选(含在编辑器外松手)、键盘扩选、
  // 三击选段、Ctrl+A 全选都会实时更新;字数=非空白字符(与状态栏总字数同口径),
  // 字符数含空白。轻微防抖,拖选过程中不反复序列化大选区。
  useEffect(() => {
    let timer = 0
    function onSelChange() {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const el = editorRef.current
        const sel = window.getSelection()
        const text =
          el && sel && !sel.isCollapsed && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)
            ? sel.toString()
            : ''
        setSelStat(text ? { chars: text.length, words: countWords(text) } : null)
      }, 120)
    }
    document.addEventListener('selectionchange', onSelChange)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('selectionchange', onSelChange)
    }
  }, [])

  function onEditorMouseUp() {
    refreshSelBar()
  }

  /* ---------- 编辑区右侧的千字刻度(每 1000 字一个标注) ---------- */

  function setMilesEl(el: HTMLDivElement | null) {
    milesElRef.current = el
    if (el) scheduleMilestones()
  }

  // 内容变化后延迟重算刻度(避免每个按键都全文扫描)
  function scheduleMilestones() {
    window.clearTimeout(milesTimerRef.current)
    milesTimerRef.current = window.setTimeout(() => requestAnimationFrame(refreshMilestones), 350)
  }

  // 全文扫描文本节点,按非空白字符(与状态栏字数同口径)每满 1000 字,
  // 在编辑区右侧对应高度放一个刻度标注。直接写 DOM,不参与 React 渲染。
  function refreshMilestones() {
    const layer = milesElRef.current
    if (!layer) return
    layer.textContent = ''
    const el = editorRef.current
    if (!el) return
    const layerRect = layer.getBoundingClientRect()
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    const ws = /\s/
    // 虚拟化时窗口前还有未挂载的头部,计数从头部字数续起,刻度全局编号不乱
    let counted = vdocRef.current?.headWords ?? 0
    let next = Math.floor(counted / 1000) * 1000 + 1000
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      // 快路径:整个节点都到不了下一个刻度,只累加
      let nonWs = 0
      for (let i = 0; i < text.length; i++) {
        if (!ws.test(text[i])) nonWs++
      }
      if (counted + nonWs < next) {
        counted += nonWs
        continue
      }
      // 慢路径:逐字符定位刻度落点(一个节点内可能跨多个千字)
      for (let i = 0; i < text.length; i++) {
        if (ws.test(text[i])) continue
        counted++
        if (counted === next) {
          range.setStart(node, i)
          range.setEnd(node, Math.min(i + 1, text.length))
          const r = range.getBoundingClientRect()
          const tick = document.createElement('span')
          tick.style.top = `${Math.max(0, r.top - layerRect.top)}px`
          tick.textContent = `${next / 1000}千字`
          layer.appendChild(tick)
          next += 1000
        }
      }
    }
  }

  function onEditorKeyUp(e: ReactKeyboardEvent) {
    // 仅在可能改变选区的按键后刷新(Shift+方向键、全选等)
    if (e.shiftKey || e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a')) {
      refreshSelBar()
    }
  }

  function onSelAction(cmd: string) {
    const el = editorRef.current
    if (!el) return
    switch (cmd) {
      case 'bold':
      case 'italic':
      case 'underline':
      case 'strikeThrough':
        execInline(cmd)
        break
      case 'h1':
      case 'h2':
      case 'blockquote': {
        // 已是该块类型则切回正文(再点一次取消)
        const cur = caretBlock(el)
        execBlock(cur && cur.tagName.toLowerCase() === cmd ? 'p' : (cmd as BlockTag))
        break
      }
      case 'link':
        insertLink()
        break
      case 'clear':
        execClearFormat()
        break
    }
    el.focus()
    markEdited()
    refreshSelBar()
  }

  /* ---------- 悬浮块手柄(左侧 + 与 ⋮⋮) ---------- */

  function setGutterEl(el: HTMLDivElement | null) {
    gutterElRef.current = el
  }

  // 鼠标在画布内移动时,把手柄吸附到光标所在行的块左侧(直接写 DOM,不触发渲染)。
  // 按纵坐标找块而不是按事件目标:鼠标移到行左侧留白、移向手柄途中都不会丢失。
  function onCanvasMouseMove(e: ReactMouseEvent) {
    const el = editorRef.current
    const g = gutterElRef.current
    if (!el || !g) return
    if (e.target instanceof Node && g.contains(e.target)) return // 悬停在手柄上时保持
    const block = blockAtY(el, e.clientY)
    if (!block) {
      // 块间空隙保持现状;只有移出正文内容带(顶部以上/末块以下)才隐藏
      const last = el.lastElementChild
      const lastBottom = last ? last.getBoundingClientRect().bottom : 0
      if (e.clientY < el.getBoundingClientRect().top || e.clientY > lastBottom + 16) {
        g.style.opacity = '0'
        g.style.pointerEvents = 'none'
      }
      return
    }
    hoveredBlockRef.current = block
    const r = block.getBoundingClientRect()
    g.style.opacity = '1'
    g.style.pointerEvents = 'auto'
    // 紧贴文本列左缘(块矩形就是文本列的范围,不含编辑器内边距)
    g.style.left = `${Math.max(8, r.left - 66)}px`
    g.style.top = `${r.top + Math.max(0, Math.min(4, (r.height - 28) / 2))}px`
  }

  function onCanvasMouseLeave() {
    const g = gutterElRef.current
    if (g) {
      g.style.opacity = '0'
      g.style.pointerEvents = 'none'
    }
  }

  // 画布滚动时收起所有浮动层(位置已失效);虚拟化文档顺带做窗口搬运
  function onCanvasScroll() {
    const scrollID = activeRef.current
    const scroller = scrollerElRef.current
    if (scrollID && scroller) {
      const key = keyOf(scrollID.source, scrollID.path)
      if (pendingScrollRestoreRef.current?.key !== key) {
        const top = scroller.scrollTop
        scrollPositionsRef.current.set(key, top)
        window.clearTimeout(scrollSaveTimerRef.current)
        scrollSaveTimerRef.current = window.setTimeout(
          () => saveTabScroll(scrollID.source, scrollID.path, top),
          SCROLL_SAVE_DELAY,
        )
      }
    }
    onCanvasMouseLeave()
    if (slashMenu) setSlashMenu(null)
    if (blockMenu) setBlockMenu(null)
    if (selBar) setSelBar(null)
    if (vdocRef.current && !vdocRafRef.current) {
      vdocRafRef.current = requestAnimationFrame(() => {
        vdocRafRef.current = 0
        const el = editorRef.current
        const sc = scrollerElRef.current
        const v = vdocRef.current
        const id = activeRef.current
        if (!el || !sc || !v || !id) return
        if (vdocMaintain(el, sc, v)) {
          // 新搬进窗口的块补高亮与刻度;内容本身没变,不触发脏标记
          applyHighlights(el, hlRules, id.path)
          scheduleMilestones()
        }
      })
    }
  }

  // 手柄 +:在所指块下方插入空段落并唤起插入菜单
  function onGutterPlus() {
    const block = hoveredBlockRef.current
    const el = editorRef.current
    if (!block || !el) return
    const p = document.createElement('p')
    p.appendChild(document.createElement('br'))
    block.after(p)
    placeCaretIn(p)
    el.focus()
    // 代码文件只插入空行,不弹富文本插入菜单
    const id = activeRef.current
    if (!(id && isCodeFile(id.path))) {
      slashBlockRef.current = p
      const rect = p.getBoundingClientRect()
      setSlashMenu({ x: rect.left, y: rect.bottom + 6, filter: '', active: 0 })
    }
    markEdited()
  }

  // 手柄 ⋮⋮:打开块操作菜单
  function onGutterMenu() {
    const block = hoveredBlockRef.current
    const g = gutterElRef.current
    if (!block || !g) return
    menuBlockRef.current = block
    const r = g.getBoundingClientRect()
    setBlockMenu({ x: r.left, y: r.bottom + 4 })
  }

  function onBlockAction(act: string) {
    const block = menuBlockRef.current
    const el = editorRef.current
    setBlockMenu(null)
    if (!block || !el || !el.contains(block)) return
    if (act === 'mark') {
      markBlock(block)
      return
    }
    if (act === 'up' || act === 'down') {
      const sibling = act === 'up' ? block.previousElementSibling : block.nextElementSibling
      if (sibling) {
        if (act === 'up') sibling.before(block)
        else sibling.after(block)
        block.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
        markEdited()
      }
      return
    }
    if (act === 'delete') {
      block.remove()
      if (!el.firstElementChild) el.innerHTML = '<p><br></p>'
      markEdited()
      return
    }
    placeCaretIn(block)
    el.focus()
    execBlock(act as BlockTag)
    markEdited()
  }

  // 点击浮动层外部时收起 “/” 菜单与块菜单
  useEffect(() => {
    if (!slashMenu && !blockMenu) return
    function onDown(e: MouseEvent) {
      if (e.target instanceof Element && e.target.closest('[data-editor-pop]')) return
      setSlashMenu(null)
      setBlockMenu(null)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [slashMenu, blockMenu])

  function replaceWithDiskContent(id: TabId, html: string, notice: string) {
    const key = keyOf(id.source, id.path)
    diskContentRef.current.set(key, html)
    externalConflictRef.current.delete(key)
    contentRef.current.set(key, html)
    editVersionRef.current.delete(key)
    clearDraft(id.source, id.path)
    setTabs((prev) =>
      prev.map((tab) => (sameTab(id, tab.source, tab.path) ? { ...tab, dirty: false } : tab)),
    )
    if (sameTab(activeRef.current, id.source, id.path)) {
      rememberActiveScroll()
      const el = editorRef.current
      if (el) {
        loadEditorContent(el, html)
        syncMarkDom(el, id)
        applyHighlights(el, hlRules, id.path)
      }
      computeStats(html)
      refreshCodeIssue(el, id)
      scheduleMilestones()
      restoreFileScroll(id)
      setSaveState('saved')
      setSavedAt('')
    }
    showToast(notice)
  }

  async function keepEditorVersion(id: TabId, recreate: boolean) {
    const p = providerFor(id.source)
    if (!p) return
    if (recreate) {
      try {
        await p.create(id.path, false)
      } catch (err) {
        showToast(errMsg(err, '重新创建文件失败'))
        return
      }
    }
    await doSave(id, true)
    if (recreate) await refreshTree(p)
  }

  function promptExternalConflict(id: TabId) {
    const key = keyOf(id.source, id.path)
    if (!externalConflictRef.current.has(key)) return
    const external = externalConflictRef.current.get(key) ?? null
    const tab = tabs.find((item) => sameTab(id, item.source, item.path))
    if (!tab) {
      externalConflictRef.current.delete(key)
      return
    }
    const deleted = external === null
    setDialog({
      title: deleted ? '文件已在本地被删除' : '检测到外部文件修改',
      body: deleted
        ? `「${tab.name}」已被其他程序删除。编辑器保留了尚未保存的内容，请选择关闭标签或按原路径重新创建。`
        : `「${tab.name}」同时在其他程序和编辑器中发生了修改。为避免覆盖内容，请选择要保留的版本。`,
      buttons: [
        { label: '暂不处理', kind: 'normal' },
        {
          label: deleted ? '关闭标签' : '加载外部版本',
          kind: 'normal',
          action: () => {
            const latest = externalConflictRef.current.get(key) ?? null
            if (latest === null) {
              externalConflictRef.current.delete(key)
              closeTab(tab, true)
            } else {
              replaceWithDiskContent(id, latest, `已加载「${tab.name}」的外部版本`)
            }
          },
        },
        {
          label: deleted ? '重新创建' : '保留编辑器版本',
          kind: 'primary',
          action: () => void keepEditorVersion(id, externalConflictRef.current.get(key) === null),
        },
      ],
    })
  }

  async function doSave(id: TabId, force = false) {
    const key = keyOf(id.source, id.path)
    if (!force && externalConflictRef.current.has(key)) {
      if (sameTab(activeRef.current, id.source, id.path)) setSaveState('editing')
      promptExternalConflict(id)
      return
    }
    const p = providerFor(id.source)
    const isActive = sameTab(activeRef.current, id.source, id.path)
    // 自动保存/手动保存是强一致边界:即使空闲快照尚未执行，
    // 也必须先把当前 DOM 内容同步到缓存，不会丢最后几个字。
    if (isActive) persistActiveContent()
    const html = contentRef.current.get(key)
    if (!p || html === undefined) return
    const savingVersion = editVersionRef.current.get(key) ?? 0
    if (isActive) setSaveState('saving')
    savingFilesRef.current.add(key)
    try {
      const codeMode = isCodeFile(id.path)
      const markdownMode = isMarkdownFile(id.path)
      const raw = htmlToFile(html, codeMode, markdownMode)
      await p.write(id.path, raw)
      if (id.source === 'local') {
        diskContentRef.current.set(key, fileToHtml(raw, codeMode, markdownMode))
        const revision = await p.revision?.(id.path)
        if (revision !== undefined) diskRevisionRef.current.set(key, revision)
      }
      externalConflictRef.current.delete(key)
      const hasNewerEdits = (editVersionRef.current.get(key) ?? 0) !== savingVersion
      if (!hasNewerEdits) {
        clearDraft(id.source, id.path)
        setTabs((prev) =>
          prev.map((t) => (sameTab(id, t.source, t.path) ? { ...t, dirty: false } : t)),
        )
        if (isActive) {
          setSaveState('saved')
          setSavedAt(timeNow())
        }
      } else if (isActive) {
        setSaveState('editing')
      }
    } catch (err) {
      if (isActive) setSaveState('editing')
      showToast(errMsg(err, '保存失败'))
    } finally {
      savingFilesRef.current.delete(key)
    }
  }

  function closeExternallyDeletedTabs(missing: Tab[]) {
    if (missing.length === 0) return
    const gone = new Set(missing.map((tab) => keyOf(tab.source, tab.path)))
    missing.forEach((tab) => {
      const key = keyOf(tab.source, tab.path)
      clearDraft(tab.source, tab.path)
      contentRef.current.delete(key)
      diskContentRef.current.delete(key)
      diskRevisionRef.current.delete(key)
      editVersionRef.current.delete(key)
      externalConflictRef.current.delete(key)
      forgetFileScroll(tab.source, tab.path)
    })
    const nextTabs = tabs.filter((tab) => !gone.has(keyOf(tab.source, tab.path)))
    setTabs(nextTabs)
    const activeNow = activeRef.current
    if (activeNow && gone.has(keyOf(activeNow.source, activeNow.path))) {
      rememberActiveScroll()
      const oldIndex = tabs.findIndex((tab) => sameTab(activeNow, tab.source, tab.path))
      activeRef.current = null
      const neighbor = nextTabs[Math.min(Math.max(0, oldIndex), nextTabs.length - 1)]
      switchActive(neighbor ? { source: neighbor.source, path: neighbor.path } : null, nextTabs)
    }
    const names = missing.slice(0, 2).map((tab) => `「${tab.name}」`).join('、')
    const more = missing.length > 2 ? `等 ${missing.length} 个文件` : ''
    showToast(`检测到外部删除，已关闭 ${names}${more}`)
  }

  function recordExternalConflict(tab: Tab, external: string | null) {
    const id = { source: tab.source, path: tab.path }
    const key = keyOf(tab.source, tab.path)
    const firstConflict = !externalConflictRef.current.has(key)
    externalConflictRef.current.set(key, external)
    if (external === null) diskContentRef.current.delete(key)
    else diskContentRef.current.set(key, external)
    if (sameTab(activeRef.current, tab.source, tab.path)) {
      window.clearTimeout(saveTimerRef.current)
      setSaveState('editing')
      if (firstConflict) promptExternalConflict(id)
    } else if (firstConflict) {
      showToast(`「${tab.name}」已被外部修改，保存前需要选择版本`)
    }
  }

  async function syncLocalDirectory() {
    const p = localProviderRef.current
    if (!p || source !== 'local') return
    try {
      const nodes = sortTree(await p.tree())
      const revision = treeRevision(nodes)
      if (revision !== localTreeRevisionRef.current) {
        localTreeRevisionRef.current = revision
        setTree(nodes)
      }

      const missing: Tab[] = []
      for (const tab of tabs) {
        if (tab.source !== 'local') continue
        const key = keyOf(tab.source, tab.path)
        if (savingFilesRef.current.has(key)) continue
        try {
          const revision = await p.revision?.(tab.path)
          if (revision !== undefined && diskRevisionRef.current.get(key) === revision) continue
          const raw = await p.read(tab.path)
          const external = fileToHtml(raw, isCodeFile(tab.path), isMarkdownFile(tab.path))
          if (revision !== undefined) diskRevisionRef.current.set(key, revision)
          const disk = diskContentRef.current.get(key)
          if (disk === undefined) {
            if (externalConflictRef.current.has(key)) recordExternalConflict(tab, external)
            else diskContentRef.current.set(key, external)
            continue
          }
          if (external === disk) continue
          if (tab.dirty) recordExternalConflict(tab, external)
          else replaceWithDiskContent(
            { source: tab.source, path: tab.path },
            external,
            `已同步「${tab.name}」的外部修改`,
          )
        } catch (err) {
          if (!isMissingFileError(err)) throw err
          if (tab.dirty) recordExternalConflict(tab, null)
          else missing.push(tab)
        }
      }
      closeExternallyDeletedTabs(missing)
      localSyncErrorRef.current = false
    } catch (err) {
      if (!localSyncErrorRef.current) {
        localSyncErrorRef.current = true
        showToast(errMsg(err, '本地目录自动同步暂时失败'))
      }
    }
  }

  useVisiblePolling(source === 'local' && provider?.kind === 'local', syncLocalDirectory)

  function saveNow() {
    const id = activeRef.current
    if (!id) return
    persistActiveContent()
    window.clearTimeout(saveTimerRef.current)
    void doSave(id)
  }

  // Ctrl/⌘+S 手动保存;Ctrl+M 打/取消标记;Escape 关闭弹层
  const saveNowRef = useRef(saveNow)
  const toggleMarkRef = useRef(toggleMark)
  useEffect(() => {
    saveNowRef.current = saveNow
    toggleMarkRef.current = toggleMark
  })
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        saveNowRef.current()
      } else if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'm') {
        e.preventDefault()
        toggleMarkRef.current()
      } else if (e.key === 'Escape') {
        setCtxMenu(null)
        setDialog(null)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  // ---------- 工具栏 ----------
  const canEdit = active !== null
  // 代码模式(JSON 等):等宽逐行编辑,富文本插入与格式化不可用
  const activeIsCode = active !== null && isCodeFile(active.path)

  function focusEditor() {
    editorRef.current?.focus()
  }

  // 格式化 JSON:整理为 2 空格缩进。经 execCommand 全选替换,保留撤销栈(Ctrl+Z 可回退)
  function formatJsonNow() {
    const el = editorRef.current
    const id = activeRef.current
    if (!el || !id || !isCodeFile(id.path)) return
    const text = htmlToPlainText(el.innerHTML)
    if (text.trim() === '') {
      showToast('没有内容可格式化')
      return
    }
    let pretty: string
    try {
      pretty = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      showToast(jsonIssueOf(text) ?? 'JSON 语法错误,无法格式化')
      return
    }
    if (pretty === text) {
      showToast('已经是整洁的 JSON')
      return
    }
    el.focus()
    document.execCommand('selectAll')
    document.execCommand('insertHTML', false, fileToHtml(pretty, true))
    markEdited()
    showToast('已格式化 JSON')
  }

  // 富文本模式下的去空行:克隆内容后删掉没有文字、也不含图片/分割线等实体的空块,
  // 返回清理后的 HTML;没有可删的块返回 null。保留其余块的原始 HTML,格式不丢。
  function strippedRichHtml(el: HTMLElement): string | null {
    const clone = el.cloneNode(true) as HTMLElement
    const keepTags = new Set(['IMG', 'HR', 'INPUT', 'VIDEO', 'AUDIO', 'TABLE'])
    let removed = false
    clone.querySelectorAll('p, div, h1, h2, h3, blockquote, li, pre').forEach((blk) => {
      if ((blk.textContent ?? '').trim() !== '') return
      if (Array.from(blk.querySelectorAll('*')).some((n) => keepTags.has(n.tagName))) return
      blk.remove()
      removed = true
    })
    if (!removed) return null
    return clone.innerHTML.trim() === '' ? '<p><br></p>' : clone.innerHTML
  }

  // 大文档阈值:execCommand 替换为保留撤销栈,浏览器要为整篇内容记撤销条目,
  // 长文时会卡住页面;超过阈值改为直接整体替换,速度是毫秒级,
  // 代价是该次操作不可 Ctrl+Z(阈值内的小文档仍保留撤销)
  const STRIP_DIRECT_CHARS = 5_000

  // 一键去除所有空行:代码文件按行过滤纯空白行;富文本删掉空段落块,
  // 其余内容与格式原样保留。小文档经 execCommand 全选替换(Ctrl+Z 可回退),
  // 大文档直接替换 innerHTML(不卡顿,不可撤销)
  function stripBlankLinesNow() {
    const el = editorRef.current
    const id = activeRef.current
    if (!el || !id) return
    // 虚拟化文档:头尾走字符串过滤,窗口直接摘掉空块,全程不整篇重建
    const v = vdocRef.current
    if (v) {
      const removedStr = vdocStripBlankStrings(v)
      let removedDom = 0
      for (const b of vdocWindowBlocks(el)) {
        if ((b.textContent ?? '').trim() === '' && !b.querySelector('img, hr, input, video, audio, table')) {
          b.remove()
          removedDom++
        }
      }
      if (vdocWindowBlocks(el).length === 0) vdocClearAll(el, v)
      if (removedStr + removedDom === 0) {
        showToast('没有可去除的空行')
        return
      }
      vdocResyncSpacers(el, v)
      markEdited()
      showToast(`已去除 ${removedStr + removedDom} 个空行(内容较大,本次不可撤销)`)
      return
    }
    const plainLen = (el.textContent ?? '').length
    let nextHtml: string | null
    if (isCodeFile(id.path)) {
      const text = htmlToPlainText(el.innerHTML)
      const stripped = text
        .split('\n')
        .filter((line) => line.trim() !== '')
        .join('\n')
      nextHtml = stripped === text ? null : fileToHtml(stripped, true)
    } else {
      nextHtml = strippedRichHtml(el)
    }
    if (nextHtml === null) {
      showToast('没有可去除的空行')
      return
    }
    if (plainLen > STRIP_DIRECT_CHARS) {
      el.innerHTML = nextHtml
      markEdited()
      showToast('已去除所有空行(内容较大,本次不可撤销)')
      return
    }
    el.focus()
    document.execCommand('selectAll')
    document.execCommand('insertHTML', false, nextHtml)
    markEdited()
    showToast('已去除所有空行')
  }

  // 行号显示开关(记住选择,下次进入沿用)
  function toggleLineNums() {
    const next = !lineNums
    setLineNums(next)
    try {
      localStorage.setItem(LINE_NUMS_KEY, next ? '1' : '0')
    } catch {
      // 忽略,仅本次会话有效
    }
  }

  function keepToolbarFocus(e: ReactMouseEvent) {
    // 按下工具栏按钮不夺走编辑器焦点(select 需要焦点才能展开,放行)
    if (e.target instanceof HTMLElement && e.target.closest('select') === null) e.preventDefault()
  }

  function runInline(cmd: InlineCmd) {
    execInline(cmd)
    focusEditor()
    markEdited()
  }

  function onBlockChange(tag: BlockTag) {
    execBlock(tag)
    setBlockValue('p')
    focusEditor()
    markEdited()
  }

  // 打开插入链接弹窗:弹窗会让编辑器失焦、选区丢失,先把选区存进 ref,确认时恢复
  function insertLink() {
    const el = editorRef.current
    if (!el) return
    const sel = window.getSelection()
    linkSelRef.current = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null
    setLinkUrl('https://')
    setLinkDialog(true)
  }

  function closeLinkDialog() {
    setLinkDialog(false)
    focusEditor()
  }

  function confirmLinkDialog() {
    setLinkDialog(false)
    const el = editorRef.current
    if (!el) return
    const url = normalizeUrl(linkUrl)
    // 先恢复焦点与选区,再执行命令,否则 createLink 落不到选中的文字上
    el.focus()
    const saved = linkSelRef.current
    const sel = window.getSelection()
    if (sel && saved) {
      sel.removeAllRanges()
      sel.addRange(saved)
    }
    if (!url) return
    // 有选中文字则把选中部分变成链接;光标态则直接插入以地址为文字的链接
    if (saved && !saved.collapsed) execLink(url)
    else execInsertLinkText(url)
    markEdited()
  }

  function onLinkDialogKeyDown(e: ReactKeyboardEvent) {
    if (e.key === 'Enter') confirmLinkDialog()
    else if (e.key === 'Escape') closeLinkDialog()
  }

  function onLinkOverlayClick(e: ReactMouseEvent) {
    if (e.target === e.currentTarget) closeLinkDialog()
  }

  function insertTodo() {
    execInsertTodo()
    focusEditor()
    markEdited()
  }

  function insertImage() {
    execInsertImagePlaceholder()
    focusEditor()
    markEdited()
  }

  // ---------- 大纲 ----------
  function toggleOutline() {
    setOutlineVisible((v) => !v)
  }

  function commitOutlinePatterns(next: string[]) {
    setOutlinePatterns(next)
    saveOutlinePatterns(next)
    const el = editorRef.current
    const id = activeRef.current
    if (el && id) {
      persistActiveContent()
      setOutline(extractActiveOutline(el, id, next))
    }
  }

  function addOutlinePattern() {
    const pattern = outlinePatternInput.trim()
    if (!pattern) {
      showToast('请输入标题模板，如“第{x}章”')
      return
    }
    if (outlinePatterns.includes(pattern)) {
      showToast(`标题模板“${pattern}”已存在`)
      return
    }
    commitOutlinePatterns([...outlinePatterns, pattern])
    setOutlinePatternInput('')
    showToast(`已添加大纲模板“${pattern}”`)
  }

  function removeOutlinePattern(pattern: string) {
    commitOutlinePatterns(outlinePatterns.filter((item) => item !== pattern))
  }

  function jumpToHeading(index: number) {
    const el = editorRef.current
    if (!el) return
    const v = vdocRef.current
    const target = v ? vdocJumpToBlock(el, v, index) : vdocWindowBlocks(el)[index]
    if (!target) return
    const id = activeRef.current
    if (v && id) {
      applyHighlights(el, hlRules, id.path)
      scheduleMilestones()
    }
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // ---------- 搜索 ----------
  function onQueryChange(value: string) {
    setQuery(value)
    window.clearTimeout(searchTimerRef.current)
    const seq = ++searchSeqRef.current
    const q = value.trim()
    if (q === '') {
      setHits(null)
      setSearching(false)
      return
    }
    const p = provider
    if (!p) {
      setHits([])
      setSearching(false)
      return
    }
    setSearching(true)
    searchTimerRef.current = window.setTimeout(async () => {
      try {
        const results = await p.search(q)
        if (searchSeqRef.current === seq) setHits(results)
      } catch {
        if (searchSeqRef.current === seq) setHits([])
      } finally {
        if (searchSeqRef.current === seq) setSearching(false)
      }
    }, SEARCH_DELAY)
  }

  const searchMeta = (() => {
    if (query.trim() === '') return '输入关键词,跨文件搜索正文内容。'
    if (searching) return '搜索中…'
    if (hits === null) return ''
    if (hits.length === 0) return `没有找到「${query.trim()}」相关内容。`
    const total = hits.reduce((n, h) => n + h.snippets.length, 0)
    return `${total} 个结果 · ${hits.length} 个文件`
  })()

  function openSearchHit(hit: SearchHit) {
    void openFile({ type: 'file', name: hit.name, path: hit.path })
  }

  // ---------- 右键菜单 ----------
  function openCtxMenu(e: ReactMouseEvent, node: TreeNode) {
    e.preventDefault()
    setCtxMenu({ x: e.clientX, y: e.clientY, node })
  }

  function setCtxMenuEl(el: HTMLDivElement | null) {
    ctxMenuRef.current = el
  }

  useEffect(() => {
    if (!ctxMenu) return
    const el = ctxMenuRef.current
    if (el) {
      const rect = el.getBoundingClientRect()
      el.style.left = `${Math.min(ctxMenu.x, window.innerWidth - rect.width - 8)}px`
      el.style.top = `${Math.min(ctxMenu.y, window.innerHeight - rect.height - 8)}px`
    }
    const close = () => setCtxMenu(null)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [ctxMenu])

  function ctxOpen() {
    if (ctxMenu?.node.type === 'file') void openFile(ctxMenu.node)
    setCtxMenu(null)
  }

  function ctxNewFile() {
    if (ctxMenu) void createEntryIn(ctxMenu.node.path, false)
    setCtxMenu(null)
  }

  function ctxNewDir() {
    if (ctxMenu) void createEntryIn(ctxMenu.node.path, true)
    setCtxMenu(null)
  }

  function ctxRename() {
    if (ctxMenu) startRename(ctxMenu.node.path)
    setCtxMenu(null)
  }

  function ctxDelete() {
    if (ctxMenu) requestDelete(ctxMenu.node)
    setCtxMenu(null)
  }

  // ---------- 新建 / 重命名 / 删除 ----------
  function childrenOf(dirPath: string): TreeNode[] {
    if (dirPath === '') return tree
    const find = (nodes: TreeNode[]): TreeNode | undefined => {
      for (const n of nodes) {
        if (n.path === dirPath) return n
        if (n.children) {
          const r = find(n.children)
          if (r) return r
        }
      }
      return undefined
    }
    return find(tree)?.children ?? []
  }

  function uniqueName(dirPath: string, base: string, ext: string): string {
    const names = new Set(childrenOf(dirPath).map((n) => n.name))
    if (!names.has(`${base}${ext}`)) return `${base}${ext}`
    let i = 2
    while (names.has(`${base} ${i}${ext}`)) i++
    return `${base} ${i}${ext}`
  }

  async function createEntryIn(dirPath: string, isDir: boolean) {
    if (!provider) {
      showToast('请先打开一个文件夹')
      return
    }
    const name = isDir ? uniqueName(dirPath, '新建文件夹', '') : uniqueName(dirPath, '未命名', '.md')
    const path = joinPath(dirPath, name)
    try {
      await provider.create(path, isDir)
      await refreshTree(provider)
      if (dirPath) setExpanded((prev) => new Set(prev).add(keyOf(source, dirPath)))
      setSideView('files')
      startRename(path)
    } catch (err) {
      showToast(errMsg(err, '新建失败'))
    }
  }

  function newFileAtRoot() {
    void createEntryIn('', false)
  }

  function newDirAtRoot() {
    void createEntryIn('', true)
  }

  function startRename(path: string | null) {
    renamingGuardRef.current = path
    setRenamingPath(path)
  }

  function onRenameKeyDown(e: ReactKeyboardEvent<HTMLInputElement>, node: TreeNode) {
    if (e.key === 'Enter') void commitRename(node, e.currentTarget.value)
    else if (e.key === 'Escape') startRename(null)
  }

  function onRenameBlur(e: ReactFocusEvent<HTMLInputElement>, node: TreeNode) {
    void commitRename(node, e.currentTarget.value)
  }

  async function commitRename(node: TreeNode, rawName: string) {
    if (renamingGuardRef.current !== node.path) return
    startRename(null)
    const name = rawName.trim()
    if (!provider || name === '' || name === node.name) return
    if (name.includes('/') || name.startsWith('.')) {
      showToast('名称不能包含 / 或以 . 开头')
      return
    }
    if (node.type === 'file' && !isEditableFile(name)) {
      showToast('文件名需以 .md / .txt / .html / .json 结尾')
      return
    }
    const to = joinPath(parentDir(node.path), name)
    try {
      await provider.rename(node.path, to)
      remapAfterRename(node, to, name)
      await refreshTree(provider)
    } catch (err) {
      showToast(errMsg(err, '重命名失败'))
    }
  }

  // 重命名后,把标签页、内容缓存、草稿、展开状态与活动标签一并迁移到新路径
  function remapAfterRename(node: TreeNode, to: string, newName: string) {
    const isDir = node.type === 'dir'
    const mapPath = (p: string): string | null => {
      if (p === node.path) return to
      if (isDir && p.startsWith(`${node.path}/`)) return to + p.slice(node.path.length)
      return null
    }

    tabs
      .filter((t) => t.source === source && mapPath(t.path) !== null)
      .forEach((t) => moveDraft(source, t.path, mapPath(t.path) as string))

    setTabs((prev) =>
      prev.map((t) => {
        if (t.source !== source) return t
        const np = mapPath(t.path)
        if (np === null) return t
        return { ...t, path: np, name: np === to ? newName : t.name }
      }),
    )

    const content = contentRef.current
    for (const key of [...content.keys()]) {
      const { source: s, path: kp } = parseKey(key)
      if (s !== source) continue
      const np = mapPath(kp)
      if (np !== null) {
        const html = content.get(key) as string
        content.delete(key)
        content.set(keyOf(s, np), html)
      }
    }

    const remapTracked = <T,>(map: Map<string, T>) => {
      for (const key of [...map.keys()]) {
        const { source: s, path: kp } = parseKey(key)
        if (s !== source) continue
        const np = mapPath(kp)
        if (np !== null) {
          const value = map.get(key) as T
          map.delete(key)
          map.set(keyOf(s, np), value)
        }
      }
    }
    remapTracked(diskContentRef.current)
    remapTracked(diskRevisionRef.current)
    remapTracked(editVersionRef.current)
    remapTracked(externalConflictRef.current)

    const scrolls = scrollPositionsRef.current
    for (const key of [...scrolls.keys()]) {
      const { source: s, path: kp } = parseKey(key)
      if (s !== source) continue
      const np = mapPath(kp)
      if (np !== null) {
        const top = scrolls.get(key) as number
        scrolls.delete(key)
        scrolls.set(keyOf(s, np), top)
      }
    }

    setExpanded((prev) => {
      const next = new Set<string>()
      prev.forEach((key) => {
        const { source: s, path: kp } = parseKey(key)
        const np = s === source ? mapPath(kp) : null
        next.add(np !== null ? keyOf(source, np) : key)
      })
      return next
    })

    const act = activeRef.current
    if (act && act.source === source) {
      const np = mapPath(act.path)
      if (np !== null) {
        const nid = { source, path: np }
        activeRef.current = nid
        setActive(nid)
      }
    }

    if (restore && restore.source === source) {
      const np = mapPath(restore.path)
      if (np !== null) setRestore({ ...restore, path: np, name: np === to ? newName : restore.name })
    }
  }

  function requestDelete(node: TreeNode) {
    setDialog({
      title: node.type === 'dir' ? '删除文件夹' : '删除文件',
      body: `确定删除「${node.name}」吗?${node.type === 'dir' ? '其中的文件将一并删除。' : ''}此操作不可恢复。`,
      buttons: [
        { label: '取消', kind: 'normal' },
        { label: '删除', kind: 'danger', action: () => void doDelete(node) },
      ],
    })
  }

  async function doDelete(node: TreeNode) {
    if (!provider) return
    try {
      await provider.remove(node.path)
    } catch (err) {
      showToast(errMsg(err, '删除失败'))
      return
    }
    const gone = (path: string) =>
      path === node.path || (node.type === 'dir' && path.startsWith(`${node.path}/`))
    const nextTabs = tabs.filter((t) => !(t.source === source && gone(t.path)))
    tabs
      .filter((t) => t.source === source && gone(t.path))
      .forEach((t) => {
        clearDraft(t.source, t.path)
        const key = keyOf(t.source, t.path)
        contentRef.current.delete(key)
        diskContentRef.current.delete(key)
        externalConflictRef.current.delete(key)
        forgetFileScroll(t.source, t.path)
      })
    setTabs(nextTabs)
    if (activeRef.current && activeRef.current.source === source && gone(activeRef.current.path)) {
      const removedActive = activeRef.current
      rememberActiveScroll()
      activeRef.current = null
      const neighbor = nextTabs[nextTabs.length - 1]
      switchActive(neighbor ? { source: neighbor.source, path: neighbor.path } : null, nextTabs)
      forgetFileScroll(removedActive.source, removedActive.path)
    }
    if (restore && restore.source === source && gone(restore.path)) setRestore(null)
    await refreshTree(provider)
    showToast(`已删除「${node.name}」`)
  }

  // ---------- 弹窗 ----------
  function onDialogButton(btn: DialogButton) {
    setDialog(null)
    btn.action?.()
  }

  function onDialogOverlayClick(e: ReactMouseEvent) {
    if (e.target === e.currentTarget) setDialog(null)
  }

  /* ---------- 字词高亮 ---------- */

  function openHlDialog() {
    setHlOpen(true)
  }

  function closeHlDialog() {
    setHlOpen(false)
  }

  function onHlOverlayClick(e: ReactMouseEvent) {
    if (e.target === e.currentTarget) setHlOpen(false)
  }

  // 规则变更的统一出口:存 localStorage 并立刻重算当前编辑器的高亮
  function commitHlRules(next: HighlightRule[]) {
    setHlRules(next)
    saveHighlightRules(next)
    const el = editorRef.current
    const id = activeRef.current
    if (el && id) applyHighlights(el, next, id.path)
    else clearHighlights()
  }

  function addHlRule() {
    commitHlRules([...hlRules, newHighlightRule((hlRules.length % HL_PALETTE_SIZE) + 1)])
  }

  // 右侧面板快速添加:只填主词,别名/颜色/范围仍在完整设置面板里细化。
  function addQuickHlRule() {
    const name = hlQuickName.trim()
    if (!name) {
      showToast('请先输入要高亮的关键词')
      return
    }
    if (hlRules.some((rule) => rule.name.trim() === name)) {
      showToast(`高亮词「${name}」已存在`)
      return
    }
    const rule = newHighlightRule((hlRules.length % HL_PALETTE_SIZE) + 1)
    rule.name = name
    commitHlRules([...hlRules, rule])
    setHlQuickName('')
    showToast(`已添加高亮词「${name}」`)
  }

  function patchHlRule(id: string, patch: Partial<HighlightRule>) {
    commitHlRules(hlRules.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  function removeHlRule(id: string) {
    commitHlRules(hlRules.filter((r) => r.id !== id))
  }

  // 「+当前文件 / +当前目录」:把活动标签的路径追加进规则的生效范围
  function addHlScope(id: string, kind: 'file' | 'dir') {
    const act = activeRef.current
    if (!act) {
      showToast('先打开一个文件,才能取它的路径')
      return
    }
    const p = kind === 'file' ? act.path : parentDir(act.path)
    if (kind === 'dir' && !p) {
      showToast('当前文件就在根目录,范围留空即对全部文件生效')
      return
    }
    const rule = hlRules.find((r) => r.id === id)
    if (!rule || scopesOf(rule).includes(p)) return
    patchHlRule(id, { scopeText: rule.scopeText.trim() ? `${rule.scopeText.trimEnd()}\n${p}` : p })
  }

  // ---------- 草稿恢复 ----------
  function applyRestore() {
    if (!restore) return
      const rawDraft = loadDraft(restore.source, restore.path)
      const draft = rawDraft === null ? null : sanitizeEditorHtml(rawDraft)
    if (draft !== null) {
      contentRef.current.set(keyOf(restore.source, restore.path), draft)
      setTabs((prev) =>
        prev.map((t) =>
          t.source === restore.source && t.path === restore.path ? { ...t, dirty: true } : t,
        ),
      )
      const el = editorRef.current
      if (sameTab(activeRef.current, restore.source, restore.path) && el) {
        loadEditorContent(el, draft)
        setOutline(extractActiveOutline(el, { source: restore.source, path: restore.path }))
        setWordCount(vdocRef.current ? vdocWords(el, vdocRef.current) : countWords(el.textContent ?? ''))
        setSaveState('editing')
        applyHighlights(el, hlRules, restore.path)
        refreshCodeIssue(el, activeRef.current)
        scheduleMilestones()
      }
    }
    setRestore(null)
  }

  function dismissRestore() {
    if (restore) clearDraft(restore.source, restore.path)
    setRestore(null)
  }

  // ---------- 派生展示数据 ----------
  const hasProvider = provider !== null
  const rootName = provider?.rootName ?? ''
  const sourceLabel =
    source === 'local'
      ? `本地 · ${rootName || '未打开目录'}`
      : source === 'remote'
        ? `远程 · ${remoteLabel || '未连接'}${remoteRoot ? ` · ${remoteRoot}` : ''}`
        : '服务器 · 工作区'
  const footText =
    source === 'local'
      ? hasProvider
        ? `本地 · ${rootName} · 自动同步外部修改`
        : '本地 · 未打开目录'
      : source === 'remote'
        ? `远程 · ${remoteRoot || '未选择目录'} · 经 SSH/SFTP 读写`
        : '服务器 · 后端工作区'
  const dirtyPaths = new Set(
    tabs.filter((t) => t.source === source && t.dirty).map((t) => t.path),
  )
  const activePathInTree = active && active.source === source ? active.path : null
  const wordCountText = `${wordCount.toLocaleString('zh-CN')} 字`
  // 选中统计:字数(非空白)+ 字符数(含空白);未选中为空串,状态栏不显示
  const selStatText = selStat ? `选中 ${selStat.words.toLocaleString('zh-CN')} 字 · ${selStat.chars.toLocaleString('zh-CN')} 字符` : ''
  // 标记是否落在当前文件里(不在的话状态栏要带上文件名)
  // 标记按文件独立:状态栏只展示当前文件的那一个
  const mark = active ? (marks[markStorageKey(active.source, active.path, localDirScope)] ?? null) : null
  const markInActive = mark !== null
  const markLabel = mark ? mark.text : ''
  const saveText =
    saveState === 'saved'
      ? savedAt
        ? `已自动保存 ${savedAt}`
        : '已保存'
      : saveState === 'saving'
        ? '正在保存…'
        : '正在编辑…'

  function isTabActive(tab: Tab): boolean {
    return sameTab(active, tab.source, tab.path)
  }

  return {
    // 来源与目录树
    source,
    setSource,
    hasProvider,
    pickFolder,
    rootName,
    tree,
    treeLoading,
    isExpanded,
    onNodeClick,
    onNodeKeyDown,
    openCtxMenu,
    renamingPath,
    onRenameKeyDown,
    onRenameBlur,
    dirtyPaths,
    activePathInTree,
    // 远程服务器
    remote,
    remoteLabel,
    remoteRoot,
    onRemoteSourceClick,
    disconnectRemoteSource,
    // 侧栏
    sideView,
    setSideView,
    setSidebarEl: sidebarResize.setPanelEl,
    onSidebarResizeStart: sidebarResize.onResizeStart,
    reconnect,
    reconnectFolder,
    dismissReconnect,
    newFileAtRoot,
    newDirAtRoot,
    footText,
    // 搜索
    query,
    onQueryChange,
    hits,
    searchMeta,
    openSearchHit,
    // 标签页
    tabs,
    isTabActive,
    activateTab,
    onTabClose,
    // 编辑器
    active,
    setEditorEl,
    onEditorInput,
		onEditorPaste,
		onEditorDrop,
    onEditorClick,
    canEdit,
    activeIsCode,
    codeIssue,
    lineNums,
    toggleLineNums,
    formatJsonNow,
    stripBlankLinesNow,
    // 画布交互(飞书式)
    slashMenu,
    slashItems,
    onSlashPick,
    onSlashHover,
    onEditorKeyDown,
    selBar,
    onEditorMouseUp,
    onEditorKeyUp,
    onSelAction,
    blockMenu,
    onBlockAction,
    // 字词高亮
    hlOpen,
    hlRules,
    hlQuickName,
    setHlQuickName,
    openHlDialog,
    closeHlDialog,
    onHlOverlayClick,
    addHlRule,
    addQuickHlRule,
    patchHlRule,
    removeHlRule,
    addHlScope,
    // 正文标记
    mark,
    markInActive,
    markLabel,
    toggleMark,
    gotoMark,
    clearMark,
    setGutterEl,
    setMilesEl,
    setScrollerEl,
    onCanvasMouseMove,
    onCanvasMouseLeave,
    onCanvasScroll,
    onGutterPlus,
    onGutterMenu,
    // 工具栏
    keepToolbarFocus,
    runInline,
    blockValue,
    onBlockChange,
    insertLink,
    insertTodo,
    insertImage,
    // 大纲
    outline,
    outlinePatterns,
    outlinePatternInput,
    setOutlinePatternInput,
    addOutlinePattern,
    removeOutlinePattern,
    outlineVisible,
    toggleOutline,
    jumpToHeading,
    // 状态栏
    sourceLabel,
    wordCountText,
    selStatText,
    saveState,
    saveText,
    // 右键菜单
    ctxMenu,
    setCtxMenuEl,
    ctxOpen,
    ctxNewFile,
    ctxNewDir,
    ctxRename,
    ctxDelete,
    // 弹窗与提示
    dialog,
    onDialogButton,
    onDialogOverlayClick,
    linkDialog,
    linkUrl,
    setLinkUrl,
    closeLinkDialog,
    confirmLinkDialog,
    onLinkDialogKeyDown,
    onLinkOverlayClick,
    toast,
    // 草稿恢复
    restore,
    applyRestore,
    dismissRestore,
  }
}
