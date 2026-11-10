import { fetchAssetTree, listAssetPage } from '../../../api/asset'
import type { ApiAsset, ApiAssetPage, ApiDirNode } from '../../../api/asset'

export type PickerKind = '' | 'img' | 'video' | 'audio'
export interface PickerState {
  open: boolean; dirs: { path: string; label: string }[]; dir: string; q: string; kind: PickerKind
  items: ApiAsset[]; total: number; next: string; loading: boolean; loadingMore: boolean; error: string; viewKey: number
}
function flattenDirs(nodes: ApiDirNode[], depth = 0): PickerState['dirs'] {
  return nodes.flatMap(n => [{ path: n.path, label: `${'　'.repeat(depth)}${n.name}` }, ...flattenDirs(n.children, depth + 1)])
}

export function createAssetPickerData(api = { list: listAssetPage, tree: fetchAssetTree }) {
  let state: PickerState = { open: false, dirs: [], dir: '*', q: '', kind: '', items: [], total: 0, next: '', loading: false, loadingMore: false, error: '', viewKey: 0 }
  const listeners = new Set<() => void>()
  const pages = new Map<string, { at: number; page: ApiAssetPage }>()
  let listRequest: AbortController | undefined, treeRequest: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined, version = 0, treeTime = 0
  const emit = (patch: Partial<PickerState>) => { state = { ...state, ...patch }; listeners.forEach(fn => fn()) }
  function cancelList() { version++; clearTimeout(timer); timer = undefined; listRequest?.abort(); listRequest = undefined }
  async function load(after = '', fresh = false) {
    const current = ++version
    listRequest?.abort()
    const controller = new AbortController(); listRequest = controller
    const params = { dir: state.dir, q: state.q.trim(), kind: state.kind, after }
    const key = JSON.stringify(params), cached = pages.get(key)
    emit({ loading: !after, loadingMore: !!after, error: '' })
    try {
      const page = !fresh && cached && Date.now() - cached.at < 30_000 ? cached.page : await api.list(params, controller.signal)
      if (controller.signal.aborted || current !== version || !state.open) return
      pages.delete(key); pages.set(key, { page, at: Date.now() })
      while (pages.size > 20) pages.delete(pages.keys().next().value!)
      const items = after ? [...new Map([...state.items, ...page.items].map(item => [item.id, item])).values()] : page.items
      emit({ items, total: page.total, next: page.next, loading: false, loadingMore: false })
    } catch (error) {
      if (controller.signal.aborted || current !== version || !state.open) return
      emit({ loading: false, loadingMore: false, error: error instanceof Error ? error.message : '读取资产库失败，请重试' })
    }
  }
  async function loadTree() {
    if (Date.now() - treeTime < 30_000) return
    treeRequest?.abort(); const controller = new AbortController(); treeRequest = controller
    try {
      const tree = await api.tree(controller.signal)
      if (controller.signal.aborted || !state.open) return
      treeTime = Date.now(); emit({ dirs: flattenDirs(tree) })
    } catch { /* Files remain usable if only the directory tree fails. Reopen/refresh retries. */ }
  }
  function reset(patch: Partial<PickerState>, debounce = false) {
    cancelList()
    emit({ ...patch, items: [], next: '', total: 0, loading: true, loadingMore: false, error: '', viewKey: state.viewKey + 1 })
    if (debounce) timer = setTimeout(() => { timer = undefined; void load() }, 300)
    else void load()
  }
  const close = () => { cancelList(); treeRequest?.abort(); emit({ open: false, loading: false, loadingMore: false }) }
  return {
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    snapshot: () => state,
    open: (kind: PickerKind, q = '') => { reset({ open: true, dir: '*', q, kind }); void loadTree() },
    close,
    changeDir: (dir: string) => reset({ dir }),
    changeQuery: (q: string) => reset({ q }, true),
    loadMore: () => { if (state.open && state.next && !state.loading && !state.loadingMore && !state.error) void load(state.next) },
    retry: () => { if (state.open) void load(state.items.length ? state.next : '', true) },
    refresh: () => { pages.clear(); treeTime = 0; reset({}); void loadTree() },
    dispose: () => { cancelList(); treeRequest?.abort(); pages.clear(); listeners.clear() },
  }
}
