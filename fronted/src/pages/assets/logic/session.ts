// assets 页面会话持久化:刷新后恢复来源、本地目录授权与所在目录。
// 本地目录句柄只能结构化克隆进 IndexedDB;其余轻量状态存 localStorage。
import type { SourceKind } from './types'

const SESSION_KEY = 'mojian-assets-session'
const DB_NAME = 'mojian-assets'
const STORE = 'handles'
const HANDLE_KEY = 'local-dir'
const ACTIVE_BINDING_KEY = 'active-local-dir-binding'
const BINDING_KEY_PREFIX = 'local-dir-binding:'
const DIR_REV_KEY = 'mojian-assets-local-dir-revision'
const DIR_CHANGED_EVENT = 'mojian-assets-local-dir-changed'
const BINDING_LOCK = 'mojian-assets-local-dir-binding-lock'

// React StrictMode、同页快速切换及多个页签都可能同时恢复目录句柄。
// 页签内队列是 navigator.locks 不可用时的回落；Chrome 下 navigator.locks 还会跨页签串行化。
let bindingQueue: Promise<void> = Promise.resolve()

function withBindingLock<T>(task: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(BINDING_LOCK, task)
  const running = bindingQueue.then(task, task)
  bindingQueue = running.then(() => undefined, () => undefined)
  return running
}

// 每个本地资产根目录都有独立且稳定的角色卡作用域。
// legacyUnscoped 只用于首次升级：将历史上未分目录的角色卡归入当前旧目录。
export interface AssetDirBinding {
  handle: FileSystemDirectoryHandle
  scopeId: string
  legacyUnscoped: boolean
  // 该作用域已有角色卡数据。同一目录曾因并发产生多个作用域时，
  // 必须优先保留有数据的绑定，不能让新建的空作用域抢占。
  hasCharacterData?: boolean
}

export interface SavedSession {
  source: SourceKind
  dir: string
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
    // 配额满等异常忽略:持久化失败不影响正常使用
  }
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function newScopeId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now()}-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`
}

function isDirBinding(value: unknown): value is AssetDirBinding {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<AssetDirBinding>
  return item.handle?.kind === 'directory' && typeof item.scopeId === 'string' && item.scopeId.length > 0
}

async function sameDirectory(a: FileSystemDirectoryHandle, b: FileSystemDirectoryHandle) {
  try {
    return await a.isSameEntry(b)
  } catch {
    return false
  }
}

async function writeBinding(binding: AssetDirBinding) {
  const db = await openDB()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      store.put(binding.handle, HANDLE_KEY) // 保留旧键，兼容未同步刷新的页签。
      store.put(binding, ACTIVE_BINDING_KEY)
      store.put(binding, BINDING_KEY_PREFIX + binding.scopeId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

async function removeBindingScopes(scopeIds: string[]) {
  if (scopeIds.length === 0) return
  const db = await openDB()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      for (const scopeId of scopeIds) store.delete(BINDING_KEY_PREFIX + scopeId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

function notifyDirChange() {
  // IndexedDB 提交完成后再发通知，避免锦囊切页时抢先读到旧绑定。
  try {
    localStorage.setItem(DIR_REV_KEY, `${Date.now()}:${Math.random()}`)
  } catch {
    // localStorage 不可用时，同页签事件仍然有效。
  }
  window.dispatchEvent(new Event(DIR_CHANGED_EVENT))
}

async function saveDirHandleUnlocked(handle: FileSystemDirectoryHandle): Promise<AssetDirBinding> {
  // 先触发旧版单句柄迁移，避免用户升级后第一次操作就换目录时丢失旧目录的绑定记录。
  await loadDirBindingUnlocked()
  const bindings = await loadAllDirBindings()
  const matches: AssetDirBinding[] = []
  for (const candidate of bindings) {
    if (await sameDirectory(candidate.handle, handle)) {
      matches.push(candidate)
    }
  }
  let binding = matches.find((candidate) => candidate.hasCharacterData) ?? matches[0]
  if (binding) binding = { ...binding, handle }
  binding ??= { handle, scopeId: newScopeId(), legacyUnscoped: false }
  await writeBinding(binding)
  return binding
}

export function saveDirHandle(handle: FileSystemDirectoryHandle): Promise<AssetDirBinding> {
  return withBindingLock(async () => {
    const binding = await saveDirHandleUnlocked(handle)
    notifyDirChange()
    return binding
  })
}

// 监听资产库本地根目录变化：自定义事件覆盖同页签，storage 事件覆盖其他页签。
export function subscribeDirHandleChange(listener: (handle: FileSystemDirectoryHandle) => void | Promise<void>) {
  return subscribeDirBindingChange((binding) => listener(binding.handle))
}

// 锦囊需要同时获取目录句柄和稳定作用域，才能在换目录时换角色卡库。
export function subscribeDirBindingChange(listener: (binding: AssetDirBinding) => void | Promise<void>) {
  let stopped = false
  async function notify() {
    const binding = await loadDirBinding()
    if (!stopped && binding) await listener(binding)
  }
  const onLocal = () => void notify()
  const onStorage = (event: StorageEvent) => {
    if (event.key === DIR_REV_KEY) void notify()
  }
  window.addEventListener(DIR_CHANGED_EVENT, onLocal)
  window.addEventListener('storage', onStorage)
  return () => {
    stopped = true
    window.removeEventListener(DIR_CHANGED_EVENT, onLocal)
    window.removeEventListener('storage', onStorage)
  }
}

async function loadAllDirBindings(): Promise<AssetDirBinding[]> {
  try {
    const db = await openDB()
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly')
        const req = tx.objectStore(STORE).getAll()
        req.onsuccess = () => {
          const unique = new Map<string, AssetDirBinding>()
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

// 供角色卡页校验历史目录映射。只返回句柄与本地作用域，不读文件内容。
export function listDirBindings(): Promise<AssetDirBinding[]> {
  return withBindingLock(loadAllDirBindings)
}

async function normalizeActiveBinding(active: AssetDirBinding): Promise<AssetDirBinding> {
  const bindings = await loadAllDirBindings()
  const duplicates: AssetDirBinding[] = []
  for (const candidate of bindings) {
    if (candidate.scopeId !== active.scopeId && await sameDirectory(candidate.handle, active.handle)) {
      duplicates.push(candidate)
    }
  }
  if (duplicates.length === 0) return active

  // 优先保留已确认有角色卡的作用域；旧版认领标志仅作为次级判断。
  // 否则同一目录因并发产生空作用域后，会把真实数据绑定删掉。
  const group = [active, ...duplicates]
  const canonical = group.find((candidate) => candidate.hasCharacterData)
    ?? (active.legacyUnscoped ? duplicates.find((candidate) => !candidate.legacyUnscoped) : undefined)
    ?? active
  const normalized = { ...canonical, handle: active.handle }
  await removeBindingScopes(
    [active, ...duplicates]
      .filter((candidate) => candidate.scopeId !== normalized.scopeId)
      .map((candidate) => candidate.scopeId),
  )
  await writeBinding(normalized)
  return normalized
}

async function loadDirBindingUnlocked(): Promise<AssetDirBinding | null> {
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
    if (isDirBinding(active)) return normalizeActiveBinding(active)
    if (!legacyHandle) return null

    // 老版只保存了一个目录句柄：建立首个作用域，等锦囊将旧角色卡归入它。
    const migrated: AssetDirBinding = {
      handle: legacyHandle,
      scopeId: newScopeId(),
      legacyUnscoped: true,
    }
    await writeBinding(migrated)
    return migrated
  } catch {
    return null
  }
}

export function loadDirBinding(): Promise<AssetDirBinding | null> {
  return withBindingLock(loadDirBindingUnlocked)
}

export async function loadDirHandle(): Promise<FileSystemDirectoryHandle | null> {
  return (await loadDirBinding())?.handle ?? null
}

// 后端已成功将旧角色卡归入该目录后，永久清除一次性迁移标记。
export async function markDirBindingClaimed(scopeId: string): Promise<void> {
  await withBindingLock(async () => {
    const active = await loadDirBindingUnlocked()
    if (!active || active.scopeId !== scopeId || !active.legacyUnscoped) return
    await writeBinding({ ...active, legacyUnscoped: false })
  })
}

// 角色卡页成功读到数据后给当前目录打保护标记，
// 防止后续 StrictMode / 多页签并发恢复时新空作用域覆盖它。
export async function markDirBindingHasCharacterData(scopeId: string): Promise<void> {
  await withBindingLock(async () => {
    const active = await loadDirBindingUnlocked()
    if (!active || active.scopeId !== scopeId || active.hasCharacterData) return
    await writeBinding({ ...active, hasCharacterData: true })
  })
}

// 修复历史空作用域：只有目标作用域尚未绑定其他目录，
// 或已绑定的就是当前同一目录时才允许修复，避免把角色卡抢到其他目录。
export function bindDirToCharacterScope(
  handle: FileSystemDirectoryHandle,
  scopeId: string,
): Promise<AssetDirBinding | null> {
  return withBindingLock(async () => {
    const bindings = await loadAllDirBindings()
    const target = bindings.find((candidate) => candidate.scopeId === scopeId)
    if (target && !(await sameDirectory(target.handle, handle))) return null

    const sameDir: AssetDirBinding[] = []
    for (const candidate of bindings) {
      if (candidate.scopeId !== scopeId && await sameDirectory(candidate.handle, handle)) sameDir.push(candidate)
    }
    await removeBindingScopes(
      sameDir.filter((candidate) => !candidate.hasCharacterData).map((candidate) => candidate.scopeId),
    )
    const binding: AssetDirBinding = {
      handle,
      scopeId,
      legacyUnscoped: false,
      hasCharacterData: true,
    }
    await writeBinding(binding)
    return binding
  })
}

export interface CharacterScopeRepairResult {
  activeBinding: AssetDirBinding
  dataBinding: AssetDirBinding
}

// 纠正「有数据作用域绑到了错误目录」：
// - 数据作用域改绑到已经由媒体路径校验通过的 correctHandle；
// - 错误目录保留为独立空作用域，不会继续显示这批角色卡；
// - 全部 IndexedDB 写入放在同一事务，不留半修复状态。
export function repairCharacterScopeDirectory(
  scopeId: string,
  correctHandle: FileSystemDirectoryHandle,
): Promise<CharacterScopeRepairResult | null> {
  return withBindingLock(async () => {
    const active = await loadDirBindingUnlocked()
    if (!active) return null
    const bindings = await loadAllDirBindings()
    const correctBindings: AssetDirBinding[] = []
    for (const candidate of bindings) {
      if (await sameDirectory(candidate.handle, correctHandle)) correctBindings.push(candidate)
    }
    // 正确目录若已明确属于另一批有数据角色卡，禁止抢占。
    if (correctBindings.some((candidate) => candidate.scopeId !== scopeId && candidate.hasCharacterData)) return null

    const oldDataBinding = bindings.find((candidate) => candidate.scopeId === scopeId)
    const oldHandleIsCorrect = oldDataBinding
      ? await sameDirectory(oldDataBinding.handle, correctHandle)
      : false
    const dataBinding: AssetDirBinding = {
      handle: correctHandle,
      scopeId,
      legacyUnscoped: false,
      hasCharacterData: true,
    }
    const wrongReplacement = oldDataBinding && !oldHandleIsCorrect
      ? {
          handle: oldDataBinding.handle,
          scopeId: newScopeId(),
          legacyUnscoped: false,
        } satisfies AssetDirBinding
      : null
    const activeIsCorrect = await sameDirectory(active.handle, correctHandle)
    const activeBinding = activeIsCorrect
      ? dataBinding
      : active.scopeId === scopeId && wrongReplacement
        ? wrongReplacement
        : active

    const db = await openDB()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite')
        const store = tx.objectStore(STORE)
        store.delete(BINDING_KEY_PREFIX + scopeId)
        for (const candidate of correctBindings) {
          if (candidate.scopeId !== scopeId) store.delete(BINDING_KEY_PREFIX + candidate.scopeId)
        }
        store.put(dataBinding, BINDING_KEY_PREFIX + scopeId)
        if (wrongReplacement) store.put(wrongReplacement, BINDING_KEY_PREFIX + wrongReplacement.scopeId)
        store.put(activeBinding.handle, HANDLE_KEY)
        store.put(activeBinding, ACTIVE_BINDING_KEY)
        store.put(activeBinding, BINDING_KEY_PREFIX + activeBinding.scopeId)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
    return { activeBinding, dataBinding }
  })
}

// 当当前目录与其所绑定角色卡的媒体路径明确不匹配时，
// 立即将当前目录换成新的空作用域。原数据作用域只删本地错误映射，
// 后端角色卡数据完全不动，稍后可由真正包含媒体的目录重新认领。
export function detachCharacterScopeFromActiveDirectory(scopeId: string): Promise<AssetDirBinding | null> {
  return withBindingLock(async () => {
    const active = await loadDirBindingUnlocked()
    if (!active || active.scopeId !== scopeId) return null
    const replacement: AssetDirBinding = {
      handle: active.handle,
      scopeId: newScopeId(),
      legacyUnscoped: false,
    }
    const db = await openDB()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite')
        const store = tx.objectStore(STORE)
        store.delete(BINDING_KEY_PREFIX + scopeId)
        store.put(replacement.handle, HANDLE_KEY)
        store.put(replacement, ACTIVE_BINDING_KEY)
        store.put(replacement, BINDING_KEY_PREFIX + replacement.scopeId)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
    return replacement
  })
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

// requestDirPermission 申请读写授权(必须由用户手势触发,如点击「本地目录」)。
export async function requestDirPermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  if (!handle.requestPermission) return false
  try {
    return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted'
  } catch {
    return false
  }
}
