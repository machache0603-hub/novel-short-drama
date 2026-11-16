import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { searchCanvas, type CanvasSearchEntry } from './canvasSearch'
import type { GroupView } from './workflowGroups'
import { useStableEvent } from './useStableEvent'

interface SearchDetails { workflowId: string; index: CanvasSearchEntry[]; entries?: CanvasSearchEntry[]; loading: boolean; error: string }

export function useCanvasSearch(workflowId: string, index: CanvasSearchEntry[], groups: GroupView[], onLocate: (id: string) => void, loadDetails: () => Promise<CanvasSearchEntry[]>, onClose?: () => void) {
  const [search, setSearch] = useState({ workflowId, query: '' })
  const [details, setDetails] = useState<SearchDetails | null>(null)
  const source = useRef({ workflowId, index })
  const pending = useRef<SearchDetails | null>(null)
  useLayoutEffect(() => { source.current = { workflowId, index } }, [workflowId, index])
  // Scope transient search to its canvas without resetting state in an effect.
  const query = search.workflowId === workflowId ? search.query : ''
  const currentDetails = details && details.workflowId === workflowId && details.index === index ? details : null
  const searchable = currentDetails?.entries ?? index
  const needsDetails = searchable.some(entry => entry.needsDetails)
  const matches = useMemo(() => searchCanvas(searchable, query), [searchable, query])
  const matchedIds = useMemo(() => new Set(matches.map(match => match.id)), [matches])
  const matchedGroupIds = useMemo(() => new Set(groups.filter(group => group.collapsed && group.nodeIds.some(id => matchedIds.has(id))).map(group => group.id)), [groups, matchedIds])
  const prepare = useStableEvent(() => {
    if (!needsDetails || (pending.current && pending.current.workflowId === workflowId && pending.current.index === index)) return
    const request: SearchDetails = { workflowId, index, loading: true, error: '' }
    pending.current = request
    setDetails(request)
    // Fetch only missing upstream text, once for this index. Never replace the graph.
    void loadDetails().then(entries => {
      if (source.current.workflowId === workflowId && source.current.index === index) setDetails({ ...request, entries, loading: false })
    }).catch(error => {
      if (source.current.workflowId === workflowId && source.current.index === index) setDetails({ ...request, loading: false, error: error instanceof Error ? error.message : '关联正文读取失败，请重试' })
    }).finally(() => { if (pending.current === request) pending.current = null })
  })
  useEffect(() => {
    if (!query.trim()) return
    const timer = setTimeout(prepare, 0)
    return () => clearTimeout(timer)
  }, [workflowId, index, query, prepare])
  function setQuery(value: string) {
    setSearch({ workflowId, query: value })
    if (value.trim()) prepare()
  }
  function clear() { setQuery('') }
  // 关闭按需显示的搜索框时一并清空，避免高亮留在画布上却看不到原因。
  function close() { clear(); onClose?.() }
  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter' && matches.length) { event.preventDefault(); onLocate(matches[0].id) }
    if (event.key === 'Escape') { event.preventDefault(); close() }
  }
  return { query, setQuery, clear, close, prepare, needsDetails, loading: currentDetails?.loading ?? false, error: currentDetails?.error ?? '', results: matches.slice(0, 50), resultCount: matches.length, matchedIds, matchedGroupIds, locate: onLocate, onSearchKey }
}

export type CanvasSearch = ReturnType<typeof useCanvasSearch>
