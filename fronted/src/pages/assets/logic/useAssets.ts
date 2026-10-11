// assets 页面主 hook:集中管理来源、目录树、画布选区(单选/框选)、右键菜单、灯箱、上传与提示。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  ChangeEvent as ReactChangeEvent,
  DragEvent as ReactDragEvent,
  MouseEvent as ReactMouseEvent,
} from 'react'
import {
  assetRawUrl,
  copyAsset,
  createAssetDir,
  deleteAsset,
  deleteAssetDir,
  fetchAssetTags,
  fetchAssetTree,
  listAssets,
  moveAsset,
  renameAssetDir,
  reorderAssets,
  updateAsset,
  uploadAssets,
} from '../../../api/asset'
import type { ApiAsset } from '../../../api/asset'
import { useRemoteConnect } from '../../../components/RemoteConnect/logic/useRemoteConnect'
import { usePanelResize } from '../../../hooks/usePanelResize'
import { useVisiblePolling } from '../../../hooks/useVisiblePolling'
import {
  remoteCopy,
  remoteList,
  remoteMkdir,
  remoteRawUrl,
  remoteRemove,
  remoteRename,
  remoteUpload,
} from '../../../api/remote'
import type { RemoteEntry } from '../../../api/remote'
import { rebaseLocalAssetReferences } from '../../../api/preset'
import { remoteJoin, remoteRel } from '../../../utils/remotePath'
import { createLocalAssets, isLocalAssetsSupported, pickAssetDirectory } from './localAssets'
import type { LocalAssetProvider } from './localAssets'
import { kindOfName } from './localAssets'
import { copyImageToSystemClipboard } from '../../../utils/clipboard'
import { clipboardFiles } from '../../../utils/clipboardFiles'
import {
  loadDirHandle,
  loadDirBinding,
  loadSession,
  queryDirPermission,
  requestDirPermission,
  saveDirHandle,
  saveSession,
} from './session'
import type { AssetItem, DirNode, SourceKind, TagCount, ViewMode } from './types'
import { isAdminView } from '../../../utils/adminView'

const VIEW_KEY = 'mojian-assets-view'
const TOAST_DURATION = 2400
const REMOTE_TREE_DEPTH = 3 // 远程目录树的预取层数
const REMOTE_TREE_LISTS = 200 // 预取时最多列多少个目录,防止选到 / 后全盘递归

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return `${fallback}:${err.message}`
  return fallback
}

function parentPath(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? '' : path.slice(0, index)
}

function baseName(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? path : path.slice(index + 1)
}

function rebasePath(path: string, from: string, to: string): string {
  if (path === from) return to
  return path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path
}

function isInvalidDirName(name: string): boolean {
  return !name || name.includes('/') || name.includes('\\') || name.startsWith('.')
}

function toItem(a: ApiAsset): AssetItem {
  return { ...a, url: assetRawUrl(a.id) }
}

// 画布右键菜单状态:onItem 表示按在资产上(编辑菜单),否则是空白处(新建/上传菜单)
export interface CtxMenuState {
  x: number
  y: number
  onItem: boolean
}

// 页面居中弹窗:withInput=true 为输入框弹窗(新建/重命名/标签),否则为确认弹窗
export interface DialogState {
  title: string
  desc?: string
  withInput: boolean
  value: string
  placeholder?: string
  confirmLabel: string
  danger?: boolean
  action: (value: string) => void | Promise<void>
}

export type AssetsController = ReturnType<typeof useAssets>

export function useAssets() {
  // ---------- 来源与目录 ----------
  const [source, setSourceState] = useState<SourceKind>('server')
  const sidebarResize = usePanelResize({
    storageKey: 'mojian-assets-sidebar-w',
    defaultWidth: 236,
    minWidth: 190,
    maxWidth: 440,
  })
  const localRef = useRef<LocalAssetProvider | null>(null)
  const pendingHandleRef = useRef<FileSystemDirectoryHandle | null>(null) // 待重新授权的上次目录
  const sessionReadyRef = useRef(false) // 恢复完成前不回写存档,避免覆盖
  const [localName, setLocalName] = useState('')
  const remoteRootRef = useRef('') // 远程工作根目录(用户在目录选择器里选定)
  const [remoteRoot, setRemoteRoot] = useState('')
  const [remoteLabel, setRemoteLabel] = useState('')
  const [tree, setTree] = useState<DirNode[]>([])
  const [dir, setDirState] = useState('')

  // ---------- 列表与筛选 ----------
  const [items, setItems] = useState<AssetItem[]>([])
  const [loading, setLoading] = useState(false)
  const [tags, setTags] = useState<TagCount[]>([])
  const [kindFilter, setKindFilter] = useState('all')
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [view, setViewState] = useState<ViewMode>(
    (localStorage.getItem(VIEW_KEY) as ViewMode | null) ?? 'grid',
  )

  // ---------- 画布选区 / 右键菜单 / 灯箱 / 上传 ----------
  const [selIds, setSelIds] = useState<ReadonlySet<string>>(new Set())
  // 拖拽:ref 供事件处理读写,state 仅用于渲染半透明样式。
  // 排序动画不经过 React 渲染:拖拽开始时记录每张卡片的槽位,之后只改 transform。
  const dragIdsRef = useRef<string[]>([])
  const [draggingIds, setDraggingIds] = useState<string[]>([])
  const slotRectsRef = useRef(new Map<string, { x: number; y: number }>())
  const baseOrderRef = useRef<string[]>([])
  const hintIdxRef = useRef(-1)
  const committedRef = useRef(false)
  const [clipboard, setClipboard] = useState<AssetItem[]>([]) // 页面内剪贴板(复制→粘贴)
  const clipboardSourceRef = useRef<SourceKind>('server')
  const [ctxMenu, setCtxMenu] = useState<CtxMenuState | null>(null)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const dialogRef = useRef<DialogState | null>(null)
  const overlayDownRef = useRef(false)
  const [lbIndex, setLbIndex] = useState(-1)
  const [uploading, setUploading] = useState(false)
  const [dropActive, setDropActive] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const contentElRef = useRef<HTMLDivElement | null>(null)
  const marqueeElRef = useRef<HTMLDivElement | null>(null)
  const ctxMenuElRef = useRef<HTMLDivElement | null>(null)
  const toastTimerRef = useRef(0)
  const reqSeqRef = useRef(0)

  const showToast = useCallback((message: string) => {
    setToast(message)
    window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), TOAST_DURATION)
  }, [])

  /* ---------- 数据加载 ---------- */

  // 远程条目 → 页面资产项(路径用「相对根目录」表示,与其他来源一致)
  function toRemoteItem(e: RemoteEntry): AssetItem {
    const rel = remoteRel(remoteRootRef.current, e.path)
    const kind = kindOfName(e.name)
    return {
      id: e.path,
      name: e.name,
      path: rel,
      dir: rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '',
      kind,
      mime: '',
      size: e.size,
      tags: [],
      updatedAt: e.updatedAt,
      url: kind === 'doc' ? '' : remoteRawUrl(e.path),
    }
  }

  function remoteAbs(dirPath: string): string {
    return remoteJoin(remoteRootRef.current, dirPath)
  }

  // remoteTree 预取远程目录树。工作根目录可能是 / 这种巨大的目录,递归必须有上界:
  // 超过层数或列目录次数就不再下探(每个目录只列一次,files 与子目录一并拿到,避免 N+1)。
  async function remoteTree(
    dirPath: string,
    depth: number,
    budget: { left: number },
  ): Promise<{ nodes: DirNode[]; files: number }> {
    const entries = await remoteList(remoteAbs(dirPath))
    const nodes: DirNode[] = []
    let files = 0
    for (const e of entries) {
      if (!e.isDir) {
        files++
        continue
      }
      const childRel = dirPath ? `${dirPath}/${e.name}` : e.name
      if (depth >= REMOTE_TREE_DEPTH || budget.left <= 0) {
        nodes.push({ name: e.name, path: childRel, count: 0, children: [] })
        continue
      }
      budget.left--
      const sub = await remoteTree(childRel, depth + 1, budget)
      nodes.push({
        name: e.name,
        path: childRel,
        count: sub.files + sub.nodes.reduce((n, c) => n + c.count, 0),
        children: sub.nodes,
      })
    }
    return { nodes, files }
  }

  async function loadTreeAndTags(kind: SourceKind) {
    if (kind === 'remote') {
      const { nodes } = await remoteTree('', 1, { left: REMOTE_TREE_LISTS })
      setTree(nodes)
      setTags([])
      return
    }
    if (kind === 'server') {
      const [t, tg] = await Promise.all([fetchAssetTree(), fetchAssetTags()])
      setTree(t)
      setTags(tg)
    } else if (localRef.current) {
      setTree(await localRef.current.tree())
      setTags([])
    } else {
      setTree([])
      setTags([])
    }
  }

  async function loadList(kind: SourceKind, dirPath: string, tag: string | null) {
    const seq = ++reqSeqRef.current
    setLoading(true)
    try {
      let next: AssetItem[] = []
      if (kind === 'remote') {
        next = (await remoteList(remoteAbs(dirPath))).filter((e) => !e.isDir).map(toRemoteItem)
      } else if (kind === 'server') {
        next = (await listAssets(tag ? { tag } : { dir: dirPath })).map(toItem)
      } else if (localRef.current) {
        next = applyLocalOrder(dirPath, await localRef.current.list(dirPath))
      }
      if (seq === reqSeqRef.current) setItems(next)
    } catch (err) {
      if (seq === reqSeqRef.current) {
        setItems([])
        showToast(errMsg(err, kind === 'server' ? '服务器连接失败' : '读取本地目录失败'))
      }
    } finally {
      if (seq === reqSeqRef.current) setLoading(false)
    }
  }

  async function refresh(kind = source, dirPath = dir, tag = tagFilter) {
    try {
      await loadTreeAndTags(kind)
    } catch (err) {
      showToast(errMsg(err, '加载目录失败'))
    }
    await loadList(kind, dirPath, tag)
  }

  // 本地目录可能被角色卡整理或被其他程序直接修改；静默刷新避免每两秒闪烁 loading。
  async function syncLocalAssets() {
    const provider = localRef.current
    if (!provider || source !== 'local') return
    try {
      let currentDir = dir
      let next: AssetItem[]
      try {
        next = applyLocalOrder(currentDir, await provider.list(currentDir))
      } catch (err) {
        if (!currentDir) throw err
        currentDir = ''
        next = applyLocalOrder('', await provider.list(''))
        setDirState('')
        showToast('当前目录已被移动或删除，已返回本地根目录')
      }
      const nextTree = await provider.tree()
      setTree(nextTree)
      setItems(next)
      const existing = new Set(next.map((item) => item.id))
      setSelIds((prev) => new Set([...prev].filter((id) => existing.has(id))))
    } catch (err) {
      showToast(errMsg(err, '同步本地资产失败'))
    }
  }

  useVisiblePolling(source === 'local' && localRef.current !== null, syncLocalAssets)

  // 页面挂载时恢复上次会话:本地目录授权(能自动恢复则直接连上)、来源与所在目录
  async function restoreSession() {
    const saved = loadSession()
    const handle = await loadDirHandle()
    if (handle && isLocalAssetsSupported()) {
      if ((await queryDirPermission(handle)) === 'granted') {
        localRef.current = createLocalAssets(handle)
        setLocalName(handle.name)
      } else {
        // 浏览器要求用户手势才能重新授权,点「本地目录」时再申请
        pendingHandleRef.current = handle
      }
    }
    const kind: SourceKind = !isAdminView() && saved?.source === 'local' && localRef.current ? 'local' : 'server'
    if (saved?.source === 'local' && !localRef.current && handle) {
      showToast('上次的本地目录需要重新授权,点击「本地目录」即可恢复')
    }
    const dirSaved = saved && saved.source === kind ? saved.dir : ''
    setSourceState(kind)
    setDirState(dirSaved)
    sessionReadyRef.current = true
    await refresh(kind, dirSaved, null)
  }

  const restoreSessionRef = useRef(restoreSession)
  useEffect(() => {
    restoreSessionRef.current = restoreSession
  })
  useEffect(() => {
    void restoreSessionRef.current()
  }, [])

  // 会话存档:来源 / 所在目录变化时写入 localStorage
  useEffect(() => {
    if (!sessionReadyRef.current) return
    saveSession({ source, dir })
  }, [source, dir])

  /* ---------- 来源与目录切换 ---------- */

  // 远程选定目录:以它为工作根目录并切到远程来源(换目录也走这里)
  async function onRemoteConnected(session: { server: string; user: string; root: string }) {
    remoteRootRef.current = session.root
    setRemoteLabel(`${session.user}@${session.server}`)
    setRemoteRoot(session.root)
    setSourceState('remote')
    setDirState('')
    setSelIds(new Set())
    setTagFilter(null)
    await refresh('remote', '', null)
  }

  const onRemoteConnectedRef = useRef(onRemoteConnected)
  useEffect(() => {
    onRemoteConnectedRef.current = onRemoteConnected
  })
  const remote = useRemoteConnect('assets', (s) => void onRemoteConnectedRef.current(s))

  // 侧栏「远程」按钮:已连接且选过目录则切过去,否则弹连接/选目录弹窗
  function onRemoteSourceClick() {
    if (remote.connected && remoteRootRef.current) void setSource('remote')
    else remote.openDialog()
  }

  async function disconnectRemoteSource() {
    await remote.disconnect()
    remoteRootRef.current = ''
    setRemoteLabel('')
    setRemoteRoot('')
    await setSource('server')
    showToast('已断开远程服务器')
  }

  async function setSource(kind: SourceKind) {
    if (kind === source) return
    if (kind === 'remote' && !remoteRootRef.current) {
      remote.openDialog()
      return
    }
    if (kind === 'local' && !localRef.current) {
      // 优先恢复上次的目录(点击本身就是浏览器要求的用户手势),失败再弹选择器
      const pending = pendingHandleRef.current
      if (pending && (await requestDirPermission(pending))) {
        localRef.current = createLocalAssets(pending)
        setLocalName(pending.name)
        pendingHandleRef.current = null
        showToast(`已恢复本地目录「${pending.name}」`)
      } else if (!(await pickLocalFolder())) {
        return
      }
    }
    setSourceState(kind)
    setDirState('')
    setSelIds(new Set())
    setTagFilter(null)
    await refresh(kind, '', null)
  }

  async function pickLocalFolder(): Promise<boolean> {
    if (!isLocalAssetsSupported()) {
      showToast('当前浏览器不支持打开本地目录,请使用桌面版 Chrome / Edge')
      return false
    }
    try {
      const handle = await pickAssetDirectory()
      await saveDirHandle(handle) // 提交完成后再允许切页，保证锦囊读取到同一目录
      pendingHandleRef.current = null
      localRef.current = createLocalAssets(handle)
      setLocalName(handle.name)
      setSourceState('local')
      setDirState('')
      setSelIds(new Set())
      setTagFilter(null)
      await refresh('local', '', null)
      showToast(`已打开本地目录「${handle.name}」`)
      return true
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return false
      showToast(errMsg(err, '打开本地目录失败'))
      return false
    }
  }

  async function setDir(path: string) {
    setDirState(path)
    setSelIds(new Set())
    setTagFilter(null)
    await loadList(source, path, null)
  }

  /* ---------- 筛选与视图 ---------- */

  function onKindFilter(kind: string) {
    setKindFilter(kind)
    setSelIds(new Set())
  }

  async function onTagFilter(tag: string | null) {
    const next = tag === tagFilter ? null : tag
    setTagFilter(next)
    setSelIds(new Set())
    await loadList(source, dir, next)
  }

  function onSearch(value: string) {
    setQ(value)
  }

  function setView(v: ViewMode) {
    setViewState(v)
    localStorage.setItem(VIEW_KEY, v)
  }

  /* ---------- 页面居中弹窗(输入 / 确认) ---------- */

  useEffect(() => {
    dialogRef.current = dialog
  })

  function askInput(
    opts: { title: string; desc?: string; placeholder?: string; defaultValue?: string; confirmLabel?: string },
    action: (value: string) => void | Promise<void>,
  ) {
    setCtxMenu(null)
    setDialog({
      title: opts.title,
      desc: opts.desc,
      withInput: true,
      value: opts.defaultValue ?? '',
      placeholder: opts.placeholder,
      confirmLabel: opts.confirmLabel ?? '确定',
      action,
    })
  }

  function askConfirm(title: string, desc: string, action: () => void | Promise<void>) {
    setCtxMenu(null)
    setDialog({ title, desc, withInput: false, value: '', confirmLabel: '删除', danger: true, action })
  }

  function onDialogChange(value: string) {
    setDialog((prev) => (prev ? { ...prev, value } : prev))
  }

  async function onDialogConfirm() {
    const d = dialog
    if (!d) return
    setDialog(null)
    await d.action(d.value.trim())
  }

  function onDialogCancel() {
    setDialog(null)
  }

  // 弹窗遮罩:只有「左键按下」和「松开」都落在遮罩上才算点击外部关闭
  function onDialogOverlayMouseDown(e: ReactMouseEvent) {
    overlayDownRef.current = e.button === 0 && e.target === e.currentTarget
  }

  function onDialogOverlayClick(e: ReactMouseEvent) {
    const outside = overlayDownRef.current && e.target === e.currentTarget
    overlayDownRef.current = false
    if (outside) setDialog(null)
  }

  function onDialogKeyDown(e: { key: string }) {
    if (e.key === 'Enter') void onDialogConfirm()
  }

  /* ---------- 目录操作 ---------- */

  // 在指定父目录下新建子目录(工具栏「＋」与侧栏右键共用)
  function createDirUnder(parent: string) {
    askInput(
      {
        title: '新建目录',
        desc: `将创建在「${parent || '全部资产'}」下`,
        placeholder: '目录名称,如:场景、人设、BGM…',
        confirmLabel: '创建',
      },
      async (name) => {
        if (!name) return
        if (isInvalidDirName(name)) {
          showToast('目录名不能包含 /、\\ 或以 . 开头')
          return
        }
        const path = parent ? `${parent}/${name}` : name
        try {
          if (source === 'remote') await remoteMkdir(remoteAbs(path))
          else if (source === 'server') await createAssetDir(path)
          else {
            if (!localRef.current) {
              showToast('先打开本地文件夹,才能新建目录')
              return
            }
            await localRef.current.createDir(path)
          }
          await loadTreeAndTags(source)
          showToast(`已创建目录「${name}」`)
        } catch (err) {
          showToast(errMsg(err, '创建目录失败'))
        }
      },
    )
  }

  function createDirHere() {
    createDirUnder(dir)
  }

  // 重命名目录后，当前正在浏览其子树时同步替换路径，避免改名后跳回根目录。
  function renameDirAt(target: string) {
    if (!target) return
    const oldName = baseName(target)
    askInput(
      {
        title: `重命名目录「${oldName}」`,
        desc: '目录中的子目录与资产会一起更新路径',
        defaultValue: oldName,
        placeholder: '新的目录名称',
        confirmLabel: '保存',
      },
      async (name) => {
        if (!name || name === oldName) return
        if (isInvalidDirName(name)) {
          showToast('目录名不能包含 /、\\ 或以 . 开头')
          return
        }
        const expectedPath = parentPath(target) ? `${parentPath(target)}/${name}` : name
        try {
          let renamedPath = expectedPath
          let referenceSyncFailed = false
          if (source === 'remote') {
            await remoteRename(remoteAbs(target), remoteAbs(expectedPath))
          } else if (source === 'server') {
            renamedPath = (await renameAssetDir(target, name)).path
          } else {
            if (!localRef.current) {
              showToast('本地文件夹未打开，无法重命名；请先重新打开本地文件夹')
              return
            }
            renamedPath = await localRef.current.renameDir(target, name)
            migrateLocalOrders(target, renamedPath)
            migratePresetKindDirs(target, renamedPath)

            // 角色形象和关系画布保存的是 local:<相对路径>，目录改名后同步重写引用。
            const binding = await loadDirBinding()
            if (binding) {
              try {
                await rebaseLocalAssetReferences(binding.scopeId, target, renamedPath)
              } catch {
                referenceSyncFailed = true
              }
            }
          }
          const nextDir = rebasePath(dir, target, renamedPath)
          setDirState(nextDir)
          setSelIds(new Set())
          await refresh(source, nextDir, tagFilter)
          showToast(referenceSyncFailed
            ? `目录已重命名为「${name}」，但角色卡引用同步失败`
            : `目录已重命名为「${name}」`)
        } catch (err) {
          showToast(errMsg(err, '重命名目录失败'))
        }
      },
    )
  }

  function renameCurrentDir() {
    renameDirAt(dir)
  }

  // 删除任意目录(面包屑按钮与侧栏右键共用);当前目录在被删子树里时退回其父目录
  function deleteDirAt(target: string) {
    if (target === '') return
    askConfirm(`删除目录「${target}」?`, '目录中的全部资产将一并删除,此操作不可撤销。', async () => {
      try {
        if (source === 'remote') await remoteRemove(remoteAbs(target))
        else if (source === 'server') await deleteAssetDir(target)
        else {
          if (!localRef.current) {
            showToast('本地文件夹未打开,无法删除;请先重新打开本地文件夹')
            return
          }
          await localRef.current.deleteDir(target)
        }
        const parent = target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : ''
        const next = dir === target || dir.startsWith(`${target}/`) ? parent : dir
        setDirState(next)
        setSelIds(new Set())
        await refresh(source, next, null)
        showToast('目录已删除')
      } catch (err) {
        showToast(errMsg(err, '删除目录失败'))
      }
    })
  }

  function deleteCurrentDir() {
    deleteDirAt(dir)
  }

  /* ---------- 侧栏目录右键菜单 ---------- */

  const [dirMenu, setDirMenu] = useState<{ x: number; y: number; path: string } | null>(null)
  const dirMenuElRef = useRef<HTMLDivElement | null>(null)

  function onDirContextMenu(e: ReactMouseEvent, path: string) {
    e.preventDefault()
    e.stopPropagation()
    setDirMenu({ x: e.clientX, y: e.clientY, path })
  }

  function setDirMenuEl(el: HTMLDivElement | null) {
    dirMenuElRef.current = el
  }

  // 菜单挂载后定位(贴边时向内收),并监听外部点击关闭(与画布右键菜单同款)
  useEffect(() => {
    if (!dirMenu) return
    const el = dirMenuElRef.current
    if (el) {
      const rect = el.getBoundingClientRect()
      el.style.left = `${Math.min(dirMenu.x, window.innerWidth - rect.width - 8)}px`
      el.style.top = `${Math.min(dirMenu.y, window.innerHeight - rect.height - 8)}px`
    }
    function onDown(e: MouseEvent) {
      if (e.target instanceof Element && e.target.closest('[data-ctxmenu]')) return
      setDirMenu(null)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [dirMenu])

  function dirMenuOpen() {
    if (dirMenu) setDir(dirMenu.path)
    setDirMenu(null)
  }

  function dirMenuNewSub() {
    const path = dirMenu?.path ?? ''
    setDirMenu(null)
    createDirUnder(path)
  }

  function dirMenuRename() {
    const path = dirMenu?.path
    setDirMenu(null)
    if (path) renameDirAt(path)
  }

  function dirMenuDelete() {
    const path = dirMenu?.path
    setDirMenu(null)
    if (path) deleteDirAt(path)
  }

  /* ---------- 上传 ---------- */

  async function uploadEntries(entries: { rel: string; file: File }[]) {
    if (entries.length === 0) return
    setUploading(true)
    try {
      if (source === 'remote') {
        await remoteUpload(remoteAbs(dir), entries.map((e) => e.file), entries.map((e) => e.rel))
        await refresh()
        showToast(`已上传 ${entries.length} 个文件到服务器`)
        return
      }
      if (source === 'server') {
        const out = await uploadAssets(dir, entries.map((e) => e.file), entries.map((e) => e.rel))
        await refresh()
        const skipped = entries.length - out.length
        showToast(skipped > 0 ? `已上传 ${out.length} 个文件,${skipped} 个与库中相同已跳过` : `已上传 ${out.length} 个文件`)
        return
      }
      if (localRef.current) {
        await localRef.current.upload(dir, entries)
        await refresh()
        showToast(`已上传 ${entries.length} 个文件`)
      } else {
        showToast('请先打开本地目录')
      }
    } catch (err) {
      showToast(errMsg(err, '上传失败'))
    } finally {
      setUploading(false)
    }
  }

  function pickFiles() {
    setCtxMenu(null)
    document.getElementById('assetFileInput')?.click()
  }

  function pickFolder() {
    setCtxMenu(null)
    document.getElementById('assetFolderInput')?.click()
  }

  async function onFilesInput(e: ReactChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    await uploadEntries(files.map((f) => ({ rel: f.name, file: f })))
  }

  async function onFolderInput(e: ReactChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    await uploadEntries(
      files.map((f) => ({ rel: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, file: f })),
    )
  }

  // 拖拽上传:拖到页面任意位置(经 ref 转发最新的 uploadEntries)
  const uploadEntriesRef = useRef(uploadEntries)
  useEffect(() => {
    uploadEntriesRef.current = uploadEntries
  })
  useEffect(() => {
    let depth = 0
    function enter(e: DragEvent) {
      e.preventDefault()
      // 只有真的拖着文件(从系统文件管理器)才显示上传浮层,页面内拖动元素不触发
      if (!e.dataTransfer?.types?.includes('Files')) return
      if (++depth === 1) setDropActive(true)
    }
    function leave() {
      if (--depth <= 0) {
        depth = 0
        setDropActive(false)
      }
    }
    function over(e: DragEvent) {
      e.preventDefault()
    }
    function drop(e: DragEvent) {
      e.preventDefault()
      depth = 0
      setDropActive(false)
      // 页面内拖拽(带内部标记或同源 URL)不算上传,避免拖动库内资产时生成副本
      if (e.dataTransfer?.types?.includes('application/x-mojian-asset')) return
      const uri = e.dataTransfer?.getData('text/uri-list') ?? ''
      if (uri.includes(window.location.host)) return
      const files = Array.from(e.dataTransfer?.files ?? [])
      if (files.length > 0) void uploadEntriesRef.current(files.map((f) => ({ rel: f.name, file: f })))
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [])

  /* ---------- 本地来源的手动排序(localStorage 按目录存 id 顺序) ---------- */

  function localOrderKey(dirPath: string): string {
    return `mojian-assets-order:${localRef.current?.rootName ?? ''}:${dirPath}`
  }

  function applyLocalOrder(dirPath: string, list: AssetItem[]): AssetItem[] {
    try {
      const raw = localStorage.getItem(localOrderKey(dirPath))
      if (!raw) return list
      const order = new Map((JSON.parse(raw) as string[]).map((id, i) => [id, i + 1]))
      return [...list].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    } catch {
      return list
    }
  }

  function saveLocalOrder(dirPath: string, ids: string[]) {
    try {
      localStorage.setItem(localOrderKey(dirPath), JSON.stringify(ids))
    } catch {
      // 忽略
    }
  }

  // 本地资产 id 就是相对路径；目录改名时连同子树的手动排序记录一起迁移。
  function migrateLocalOrders(from: string, to: string) {
    try {
      const prefix = `mojian-assets-order:${localRef.current?.rootName ?? ''}:`
      const moves: Array<{ oldKey: string; newKey: string; value: string }> = []
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index)
        if (!key?.startsWith(prefix)) continue
        const dirPath = key.slice(prefix.length)
        if (dirPath !== from && !dirPath.startsWith(`${from}/`)) continue
        const raw = localStorage.getItem(key)
        if (!raw) continue
        const ids = (JSON.parse(raw) as string[]).map((id) => rebasePath(id, from, to))
        moves.push({ oldKey: key, newKey: `${prefix}${rebasePath(dirPath, from, to)}`, value: JSON.stringify(ids) })
      }
      for (const move of moves) {
        localStorage.setItem(move.newKey, move.value)
        localStorage.removeItem(move.oldKey)
      }
    } catch {
      // 排序偏好迁移失败不影响目录本身重命名。
    }
  }

  // 锦囊中人物/场景/道具的本地保存目录也跟随资产目录改名。
  function migratePresetKindDirs(from: string, to: string) {
    try {
      const key = 'preset_kind_dirs'
      const raw = localStorage.getItem(key)
      if (!raw) return
      const dirs = JSON.parse(raw) as Record<string, { source?: string; dir?: string }>
      let changed = false
      for (const target of Object.values(dirs)) {
        if (target?.source !== 'local' || typeof target.dir !== 'string') continue
        const next = rebasePath(target.dir, from, to)
        if (next === target.dir) continue
        target.dir = next
        changed = true
      }
      if (changed) localStorage.setItem(key, JSON.stringify(dirs))
    } catch {
      // 保存目录偏好迁移失败不影响目录本身重命名。
    }
  }

  /* ---------- 画布选区:左键单选 / Ctrl 加选 / 空白处拖拽框选 ---------- */

  const shown = items.filter(
    (it) =>
      (kindFilter === 'all' || it.kind === kindFilter) &&
      (q.trim() === '' || it.name.toLowerCase().includes(q.trim().toLowerCase())),
  )
  const selItems = shown.filter((it) => selIds.has(it.id))

  // 排序提交后的新列表渲染完成时,清掉拖拽期间的位移(此刻位移量恰好为 0,视觉无缝)
  useLayoutEffect(() => {
    if (draggingIds.length > 0) return
    const content = contentElRef.current
    if (!content) return
    content.querySelectorAll<HTMLElement>('[data-aid]').forEach((el) => {
      el.style.transition = 'none'
      el.style.transform = ''
    })
    committedRef.current = false
  }, [items, draggingIds])

  function setContentEl(el: HTMLDivElement | null) {
    contentElRef.current = el
  }

  function setMarqueeEl(el: HTMLDivElement | null) {
    marqueeElRef.current = el
  }

  function selectItem(e: ReactMouseEvent, id: string) {
    if (e.ctrlKey || e.metaKey) {
      setSelIds((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
    } else {
      setSelIds(new Set([id]))
    }
  }

  // 空白处按住左键拖出选区矩形,区域内(相交即算)的资产全部选中
  function onCanvasMouseDown(e: ReactMouseEvent) {
    if (e.button !== 0) return
    if (e.target instanceof Element && e.target.closest('[data-aid]')) return
    const content = contentElRef.current
    const mq = marqueeElRef.current
    if (!content || !mq) return
    const sx = e.clientX
    const sy = e.clientY
    const base: ReadonlySet<string> = e.ctrlKey || e.metaKey ? selIds : new Set()
    let moved = false

    function apply(ex: number, ey: number) {
      const x1 = Math.min(sx, ex)
      const y1 = Math.min(sy, ey)
      const x2 = Math.max(sx, ex)
      const y2 = Math.max(sy, ey)
      mq!.style.display = 'block'
      mq!.style.left = `${x1}px`
      mq!.style.top = `${y1}px`
      mq!.style.width = `${x2 - x1}px`
      mq!.style.height = `${y2 - y1}px`
      const next = new Set(base)
      content!.querySelectorAll<HTMLElement>('[data-aid]').forEach((el) => {
        const r = el.getBoundingClientRect()
        if (r.left < x2 && r.right > x1 && r.top < y2 && r.bottom > y1 && el.dataset.aid) {
          next.add(el.dataset.aid)
        }
      })
      setSelIds(next)
    }

    function mv(ev: MouseEvent) {
      if (Math.abs(ev.clientX - sx) > 4 || Math.abs(ev.clientY - sy) > 4) moved = true
      if (moved) apply(ev.clientX, ev.clientY)
    }
    function up() {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (mq) mq.style.display = 'none'
      if (!moved) setSelIds(new Set()) // 单击空白 = 清除选中
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  /* ---------- 资产拖拽:库内排序 / 拖入目录移动 / 拖出浏览器复制到其他软件 ---------- */


  function onItemDragStart(e: ReactDragEvent, id: string) {
    const ids = selIds.has(id)
      ? items.filter((x) => selIds.has(x.id)).map((x) => x.id)
      : [id]
    dragIdsRef.current = ids
    setDraggingIds(ids)
    hintIdxRef.current = -1
    committedRef.current = false
    // 记录当前布局的槽位表(此刻没有任何 transform,量到的是真实版面)
    const content = contentElRef.current
    const rects = new Map<string, { x: number; y: number }>()
    const order: string[] = []
    content?.querySelectorAll<HTMLElement>('[data-aid]').forEach((el) => {
      if (!el.dataset.aid) return
      const r = el.getBoundingClientRect()
      rects.set(el.dataset.aid, { x: r.left, y: r.top })
      order.push(el.dataset.aid)
    })
    slotRectsRef.current = rects
    baseOrderRef.current = order
    const it = items.find((x) => x.id === id)
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData('application/x-mojian-asset', JSON.stringify(ids))
    if (it?.url) {
      // 拖出浏览器:携带地址与 DownloadURL(拖到文件管理器可存成同名文件)
      const abs = new URL(it.url, window.location.href).href
      e.dataTransfer.setData('text/uri-list', abs)
      e.dataTransfer.setData('text/plain', abs)
      e.dataTransfer.setData('DownloadURL', `${it.mime}:${it.name}:${abs}`)
    }
  }

  // 按插入点给全部卡片计算目标槽位并写 transform(DOM 顺序不动,纯位移动画)
  function applyPreview(idx: number) {
    const content = contentElRef.current
    if (!content) return
    const base = baseOrderRef.current
    const slots = slotRectsRef.current
    const dragSet = new Set(dragIdsRef.current)
    const rest = base.filter((x) => !dragSet.has(x))
    const dragged = base.filter((x) => dragSet.has(x))
    const preview = [...rest.slice(0, idx), ...dragged, ...rest.slice(idx)]
    preview.forEach((id, newI) => {
      const el = content.querySelector<HTMLElement>(`[data-aid="${CSS.escape(id)}"]`)
      const own = slots.get(id)
      const target = slots.get(base[newI])
      if (!el || !own || !target) return
      const dx = target.x - own.x
      const dy = target.y - own.y
      el.style.transition = 'transform 0.18s ease'
      el.style.transform = dx !== 0 || dy !== 0 ? `translate(${dx}px, ${dy}px)` : ''
    })
  }

  function clearTransforms() {
    const content = contentElRef.current
    content?.querySelectorAll<HTMLElement>('[data-aid]').forEach((el) => {
      el.style.transition = 'none'
      el.style.transform = ''
    })
  }

  function onItemDragEnd() {
    dragIdsRef.current = []
    setDraggingIds([])
    hintIdxRef.current = -1
    // 已提交排序时保留位移,等新列表渲染后统一清除,避免回跳
    if (!committedRef.current) clearTransforms()
  }

  function onItemDragOver(e: ReactDragEvent, id: string) {
    if (dragIdsRef.current.length === 0) return // 外部文件拖入走全局上传
    if (tagFilter || q.trim() !== '' || kindFilter !== 'all') return // 筛选视图下不支持排序
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    if (dragIdsRef.current.includes(id)) return // 悬停在拖拽源(空位)上:保持现状
    const r = e.currentTarget.getBoundingClientRect()
    const ratio =
      view !== 'list' ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height
    // 死区防抖:靠近中线时不改插入点,避免前后来回翻转
    if (hintIdxRef.current >= 0 && ratio > 0.42 && ratio < 0.58) return
    const dragSet = new Set(dragIdsRef.current)
    const rest = baseOrderRef.current.filter((x) => !dragSet.has(x))
    let idx = rest.indexOf(id)
    if (idx < 0) return
    if (ratio >= 0.5) idx += 1
    if (idx === hintIdxRef.current) return
    hintIdxRef.current = idx
    applyPreview(idx)
  }

  async function onItemDrop(e: ReactDragEvent) {
    if (dragIdsRef.current.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    const idx = hintIdxRef.current
    const dragSet = new Set(dragIdsRef.current)
    dragIdsRef.current = []
    setDraggingIds([])
    hintIdxRef.current = -1
    if (idx < 0) {
      clearTransforms()
      return
    }
    const base = baseOrderRef.current
    const rest = base.filter((x) => !dragSet.has(x))
    const dragged = base.filter((x) => dragSet.has(x))
    const newIds = [...rest.slice(0, idx), ...dragged, ...rest.slice(idx)]
    if (newIds.join('|') === base.join('|')) {
      clearTransforms()
      return
    }
    committedRef.current = true // 位移保留到新列表渲染完成,由清理 effect 统一移除
    try {
      if (source === 'remote') {
        clearTransforms()
        showToast('远程服务器目录不支持手动排序')
        return
      }
      if (source === 'server') await reorderAssets(dir, newIds)
      else saveLocalOrder(dir, newIds)
      await loadList(source, dir, null)
    } catch (err) {
      committedRef.current = false
      clearTransforms()
      showToast(errMsg(err, '排序失败'))
    }
  }

  // 目录(文件夹卡片 / 侧边栏目录)作为放置目标:移动而不是复制
  function onDirDragOver(e: ReactDragEvent) {
    if (dragIdsRef.current.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
  }

  async function onDirDrop(e: ReactDragEvent, path: string) {
    if (dragIdsRef.current.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    const ids = dragIdsRef.current
    dragIdsRef.current = []
    setDraggingIds([])
    hintIdxRef.current = -1
    clearTransforms()
    const movers = items.filter((x) => ids.includes(x.id))
    if (movers.length === 0) return
    try {
      for (const it of movers) {
        if (source === 'remote') await remoteRename(it.id, `${remoteAbs(path)}/${it.name}`)
        else if (source === 'server') await moveAsset(it.id, path)
        else await localRef.current?.moveTo(it, path)
      }
      setSelIds(new Set())
      await refresh()
      showToast(`已移动 ${movers.length} 项到「${path || '全部资产'}」`)
    } catch (err) {
      showToast(errMsg(err, '移动失败'))
    }
  }

  /* ---------- 右键菜单 ---------- */

  function onItemContextMenu(e: ReactMouseEvent, id: string) {
    e.preventDefault()
    e.stopPropagation()
    if (!selIds.has(id)) setSelIds(new Set([id]))
    setCtxMenu({ x: e.clientX, y: e.clientY, onItem: true })
  }

  function onCanvasContextMenu(e: ReactMouseEvent) {
    if (e.target instanceof Element && e.target.closest('[data-aid]')) return
    e.preventDefault()
    setCtxMenu({ x: e.clientX, y: e.clientY, onItem: false })
  }

  function setCtxMenuEl(el: HTMLDivElement | null) {
    ctxMenuElRef.current = el
  }

  // 菜单挂载后定位(贴边时向内收),并监听外部点击关闭
  useEffect(() => {
    if (!ctxMenu) return
    const el = ctxMenuElRef.current
    if (el) {
      const rect = el.getBoundingClientRect()
      el.style.left = `${Math.min(ctxMenu.x, window.innerWidth - rect.width - 8)}px`
      el.style.top = `${Math.min(ctxMenu.y, window.innerHeight - rect.height - 8)}px`
    }
    function onDown(e: MouseEvent) {
      if (e.target instanceof Element && e.target.closest('[data-ctxmenu]')) return
      setCtxMenu(null)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [ctxMenu])


  /* ---------- 编辑操作(经右键菜单触发) ---------- */

  function renameSel() {
    const it = selItems[0]
    if (!it) return
    askInput(
      { title: '重命名', defaultValue: it.name, confirmLabel: '保存' },
      async (name) => {
        if (!name || name === it.name) return
        try {
          if (source === 'remote') {
            const parent = it.path.includes('/') ? it.path.slice(0, it.path.lastIndexOf('/')) : ''
            await remoteRename(it.id, remoteAbs(parent ? `${parent}/${name}` : name))
          } else if (source === 'server') await updateAsset(it.id, { name, tags: it.tags })
          else await localRef.current?.rename(it, name)
          await refresh()
          showToast('已重命名')
        } catch (err) {
          showToast(errMsg(err, '重命名失败'))
        }
      },
    )
  }

  // 编辑标签:单选=整套编辑(逗号分隔);多选=批量追加一个标签
  function editTagsSel() {
    if (source !== 'server' || selItems.length === 0) return
    const single = selItems.length === 1
    const targets = [...selItems]
    askInput(
      single
        ? {
            title: '编辑标签',
            desc: '多个标签用逗号分隔,清空则移除全部',
            defaultValue: targets[0].tags.join(', '),
            placeholder: '如:雨戏, 夜景, 定稿',
            confirmLabel: '保存',
          }
        : {
            title: `批量加标签(${targets.length} 个资产)`,
            placeholder: '输入要追加的标签名',
            confirmLabel: '追加',
          },
      async (value) => {
        try {
          if (single) {
            const tags = value.split(/[,,、]/).map((t) => t.trim()).filter(Boolean)
            await updateAsset(targets[0].id, { name: targets[0].name, tags })
          } else {
            if (!value) return
            for (const it of targets) {
              if (!it.tags.includes(value)) await updateAsset(it.id, { name: it.name, tags: [...it.tags, value] })
            }
          }
          await refresh()
          showToast('标签已更新')
        } catch (err) {
          showToast(errMsg(err, '更新标签失败'))
        }
      },
    )
  }

  // 复制:存入页面剪贴板(库内粘贴保留文件名);单张图片同时写入系统剪贴板,
  // 可直接粘贴到微信 / 文档 / 画图等任意应用。
  async function copySel() {
    setCtxMenu(null)
    if (selItems.length === 0) return
    setClipboard([...selItems])
    clipboardSourceRef.current = source
    const first = selItems[0]
    if (selItems.length === 1 && first.kind === 'img' && first.url) {
      const ok = await copyImageToSystemClipboard(first.url, first.name)
      showToast(ok ? '图片已复制到系统剪贴板,可粘贴到任意应用;库内粘贴保留文件名' : '已复制(库内粘贴可用);写入系统剪贴板失败')
      return
    }
    showToast(`已复制 ${selItems.length} 项(库内 Ctrl+V 粘贴;系统剪贴板仅支持单张图片)`)
  }

  // 粘贴:把剪贴板资产复制进当前目录,保留原文件名(目标已有同名才加序号)
  async function pasteClipboard() {
    setCtxMenu(null)
    if (clipboard.length === 0) return
    if (clipboardSourceRef.current !== source) {
      showToast('暂不支持跨来源粘贴(本地 ⇄ 服务器)')
      return
    }
    try {
      for (const it of clipboard) {
        if (source === 'remote') await remoteCopy(it.id, remoteAbs(dir))
        else if (source === 'server') await copyAsset(it.id, dir)
        else await localRef.current?.copyTo(it, dir)
      }
      await refresh()
      showToast(`已粘贴 ${clipboard.length} 项到「${dir || '全部资产'}」`)
    } catch (err) {
      showToast(errMsg(err, '粘贴失败'))
    }
  }

  const copySelRef = useRef(copySel)
  const pasteClipboardRef = useRef(pasteClipboard)
  useEffect(() => {
    copySelRef.current = copySel
    pasteClipboardRef.current = pasteClipboard
  })

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (dialogRef.current) {
          setDialog(null)
          return
        }
        setCtxMenu(null)
        setSelIds(new Set())
        return
      }
      // Ctrl/⌘+C 复制选中资产(输入框内或有文本选区时让浏览器原生复制)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const t = e.target as HTMLElement
        if (t.closest?.('input, textarea, [contenteditable]')) return
        if (!window.getSelection()?.isCollapsed) return
        copySelRef.current()
      }
    }
    // 粘贴:系统剪贴板里有文件则直接上传(文件名原样保留),否则粘贴页面剪贴板
    function onPaste(e: ClipboardEvent) {
      const t = e.target as HTMLElement
      if (t.closest?.('input, textarea, [contenteditable]')) return
      const files = e.clipboardData ? clipboardFiles(e.clipboardData) : []
      if (files.length > 0) {
        e.preventDefault()
        void uploadEntriesRef.current(files.map((f) => ({ rel: f.name, file: f })))
      } else {
        void pasteClipboardRef.current()
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('paste', onPaste)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('paste', onPaste)
    }
  }, [])

  function deleteSel() {
    if (selItems.length === 0) return
    const targets = [...selItems]
    const label = targets.length === 1 ? `「${targets[0].name}」` : `选中的 ${targets.length} 个资产`
    askConfirm(`删除${label}?`, '此操作不可撤销。', async () => {
      try {
        for (const it of targets) {
          if (source === 'remote') await remoteRemove(it.id)
          else if (source === 'server') await deleteAsset(it.id)
          else await localRef.current?.remove(it)
        }
        setSelIds(new Set())
        await refresh()
        showToast('已删除')
      } catch (err) {
        showToast(errMsg(err, '删除失败'))
      }
    })
  }

  function download(it: AssetItem | null) {
    setCtxMenu(null)
    if (!it || !it.url) return
    const a = document.createElement('a')
    a.href = it.url
    a.download = it.name
    a.click()
  }

  function previewSel() {
    setCtxMenu(null)
    const it = selItems[0]
    if (it) openLightbox(it.id)
  }

  /* ---------- 灯箱 ---------- */

  function openLightbox(id: string) {
    const idx = shown.findIndex((it) => it.id === id)
    if (idx >= 0) setLbIndex(idx)
  }

  function closeLightbox() {
    setLbIndex(-1)
  }

  function stepLightbox(delta: number) {
    if (shown.length === 0) return
    setLbIndex((i) => (i + delta + shown.length) % shown.length)
  }

  const stepLightboxRef = useRef(stepLightbox)
  useEffect(() => {
    stepLightboxRef.current = stepLightbox
  })
  useEffect(() => {
    if (lbIndex < 0) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setLbIndex(-1)
      if (e.key === 'ArrowLeft') stepLightboxRef.current(-1)
      if (e.key === 'ArrowRight') stepLightboxRef.current(1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [lbIndex])

  /* ---------- 派生 ---------- */

  const lbItem = lbIndex >= 0 ? (shown[lbIndex] ?? null) : null
  const crumbs = dir === '' ? [] : dir.split('/')
  const totalShown = shown.length
  const supportsTags = source === 'server'
  const sourceLabel =
    source === 'server'
      ? '服务器'
      : source === 'remote'
        ? `远程 · ${remoteLabel || '未连接'}${remoteRoot ? ` · ${remoteRoot}` : ''}`
        : `本地 · ${localName || '未打开'}`

  // 当前目录的子目录(画布里显示为文件夹卡片)
  function childDirs(): DirNode[] {
    let nodes = tree
    if (dir !== '') {
      for (const seg of dir.split('/')) {
        const hit = nodes.find((n) => n.name === seg)
        if (!hit) return []
        nodes = hit.children
      }
    }
    return nodes
  }

  return {
    // 来源与目录
    source,
    setSource,
    setSidebarEl: sidebarResize.setPanelEl,
    onSidebarResizeStart: sidebarResize.onResizeStart,
    sourceLabel,
    localName,
    pickLocalFolder,
    remote,
    remoteLabel,
    remoteRoot,
    onRemoteSourceClick,
    disconnectRemoteSource,
    tree,
    dir,
    setDir,
    crumbs,
    childDirs: childDirs(),
    createDirHere,
    renameCurrentDir,
    deleteCurrentDir,
    // 侧栏目录右键菜单
    dirMenu,
    setDirMenuEl,
    onDirContextMenu,
    dirMenuOpen,
    dirMenuNewSub,
    dirMenuRename,
    dirMenuDelete,
    // 列表与筛选
    shown,
    loading,
    tags,
    kindFilter,
    onKindFilter,
    tagFilter,
    onTagFilter,
    q,
    onSearch,
    view,
    setView,
    totalShown,
    // 画布选区
    selIds,
    selItems,
    selectItem,
    setContentEl,
    setMarqueeEl,
    onCanvasMouseDown,
    // 弹窗
    dialog,
    onDialogChange,
    onDialogConfirm,
    onDialogCancel,
    onDialogOverlayMouseDown,
    onDialogOverlayClick,
    onDialogKeyDown,
    // 资产拖拽
    draggingIds,
    onItemDragStart,
    onItemDragEnd,
    onItemDragOver,
    onItemDrop,
    onDirDragOver,
    onDirDrop,
    // 右键菜单
    ctxMenu,
    setCtxMenuEl,
    onItemContextMenu,
    onCanvasContextMenu,
    previewSel,
    renameSel,
    editTagsSel,
    copySel,
    pasteClipboard,
    clipboard,
    deleteSel,
    download,
    supportsTags,
    // 上传
    uploading,
    dropActive,
    pickFiles,
    pickFolder,
    onFilesInput,
    onFolderInput,
    // 灯箱
    lbItem,
    lbIndex,
    openLightbox,
    closeLightbox,
    stepLightbox,
    // 提示
    toast,
  }
}
