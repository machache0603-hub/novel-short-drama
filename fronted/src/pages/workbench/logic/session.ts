// 工作区会话持久化:刷新页面后恢复文件来源、本地目录授权、打开的标签页与目录展开状态。
// 本地目录句柄(FileSystemDirectoryHandle)只能结构化克隆进 IndexedDB;其余轻量状态存 localStorage。
import type { SourceKind } from './types'

const SESSION_KEY = 'mojian-wb-session'
const DB_NAME = 'mojian-workbench'
const STORE = 'handles'
const HANDLE_KEY = 'local-dir'
const ACTIVE_BINDING_KEY = 'active-local-dir-binding'
const BINDING_KEY_PREFIX = 'local-dir-binding:'
const BINDING_LOCK = 'mojian-workbench-local-dir-binding-lock'
let bindingQueue: Promise<void> = Promise.resolve()

export interface WorkbenchDirBinding {
  handle: FileSystemDirectoryHandle
  scopeId: string
}

export interface SavedTab {
  source: SourceKind
  path: string
  name: string
  scrollTop?: number // 本文件编辑画布的纵向滚动位置;旧存档缺省时按 0 处理
}

export interface SavedSession {
  source: SourceKind
  tabs: SavedTab[]
  active: string | null // `${source}:${path}`
  expanded: string[]
}

export function loadSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    return raw ? (JSON.parse(raw) as SavedSession) : null
  } catch {
    return null
  }
}

export function saveSession(s: SavedSession) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(s))
  } catch {
    // 配额满等异常忽略:持久化失败不影响正常编辑
  }
}

// 滚动不触发 React 状态变化,单独轻量回写当前标签的位置。
// 只修改已在会话中的标签,避免已关闭文件被延迟定时器重新写回。
export function saveTabScroll(source: SourceKind, path: string, scrollTop: number) {
  const session = loadSession()
  if (!session) return
  let found = false
  const tabs = session.tabs.map((tab) => {
    if (tab.source !== source || tab.path !== path) return tab
    found = true
    return { ...tab, scrollTop: Math.max(0, Math.round(scrollTop)) }
  })
  if (found) saveSession({ ...session, tabs })
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function newScopeId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now()}-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`
}

function isDirBinding(value: unknown): value is WorkbenchDirBinding {
  if (!value || typeof value !== 'object') return false
  const binding = value as Partial<WorkbenchDirBinding>
  return binding.handle?.kind === 'directory' && typeof binding.scopeId === 'string' && binding.scopeId.length > 0
}

async function sameDirectory(a: FileSystemDirectoryHandle, b: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    return await a.isSameEntry(b)
  } catch {
    return false
  }
}

async function withBindingLock<T>(task: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(BINDING_LOCK, task)
  const running = bindingQueue.then(task, task)
  bindingQueue = running.then(() => undefined, () => undefined)
  return running
}

async function writeDirBinding(binding: WorkbenchDirBinding): Promise<void> {
  const db = await openDB()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      store.put(binding.handle, HANDLE_KEY) // 保留旧键，兼容未刷新页签。
      store.put(binding, ACTIVE_BINDING_KEY)
      store.put(binding, BINDING_KEY_PREFIX + binding.scopeId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

async function loadAllDirBindings(): Promise<WorkbenchDirBinding[]> {
  try {
    const db = await openDB()
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly')
        const req = tx.objectStore(STORE).getAll()
        req.onsuccess = () => {
          const unique = new Map<string, WorkbenchDirBinding>()
          for (const value of req.result as unknown[]) {
            if (isDirBinding(value)) unique.set(value.scopeId, value)
          }
          resolve([...unique.values()])
        }
        req.onerror = () => reject(req.error)
      })
    } finally {
      db.close()
    }
  } catch {
    return []
  }
}

async function loadDirBindingUnlocked(): Promise<WorkbenchDirBinding | null> {
  try {
    const db = await openDB()
    let active: unknown
    let legacyHandle: FileSystemDirectoryHandle | null = null
    try {
      ;[active, legacyHandle] = await Promise.all([
        new Promise<unknown>((resolve, reject) => {
          const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(ACTIVE_BINDING_KEY)
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        }),
        new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
          const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(HANDLE_KEY)
          req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle | undefined) ?? null)
          req.onerror = () => reject(req.error)
        }),
      ])
    } finally {
      db.close()
    }
    if (isDirBinding(active)) return active
    if (!legacyHandle) return null
    const migrated = { handle: legacyHandle, scopeId: newScopeId() }
    await writeDirBinding(migrated)
    return migrated
  } catch {
    return null
  }
}

export function saveDirHandle(handle: FileSystemDirectoryHandle): Promise<WorkbenchDirBinding> {
  return withBindingLock(async () => {
    await loadDirBindingUnlocked() // 先完成旧版单句柄迁移。
    const bindings = await loadAllDirBindings()
    let binding: WorkbenchDirBinding | undefined
    for (const candidate of bindings) {
      if (await sameDirectory(candidate.handle, handle)) {
        binding = { ...candidate, handle }
        break
      }
    }
    binding ??= { handle, scopeId: newScopeId() }
    await writeDirBinding(binding)
    return binding
  })
}

export function loadDirBinding(): Promise<WorkbenchDirBinding | null> {
  return withBindingLock(loadDirBindingUnlocked)
}

export async function loadDirHandle(): Promise<FileSystemDirectoryHandle | null> {
  return (await loadDirBinding())?.handle ?? null
}

// queryDirPermission 查询句柄读写授权;granted 时无需用户手势即可直接使用。
export async function queryDirPermission(handle: FileSystemDirectoryHandle): Promise<PermissionState> {
  if (!handle.queryPermission) return 'prompt'
  try {
    return await handle.queryPermission({ mode: 'readwrite' })
  } catch {
    return 'prompt'
  }
}

// requestDirPermission 申请读写授权(必须由用户手势触发,如点击「重新连接」)。
export async function requestDirPermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  if (!handle.requestPermission) return false
  try {
    return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted'
  } catch {
    return false
  }
}
