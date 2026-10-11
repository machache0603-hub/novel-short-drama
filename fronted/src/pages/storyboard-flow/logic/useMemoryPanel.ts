import { useMemo, useState } from 'react'
import { buildMemoryPool, filterMemoryEntries, MEMORY_FILTER_OPTIONS, type MemoryFilter, type MemoryPanelTab } from './memoryPool'
import type { FlowController } from './useStoryboardFlow'

export function useMemoryPanel(flow: FlowController) {
  const [tab, setTab] = useState<MemoryPanelTab>('entries')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<MemoryFilter>('all')
  const [copyMessage, setCopyMessage] = useState('')
  const pool = useMemo(() => buildMemoryPool(flow.memory, flow.nodes), [flow.memory, flow.nodes])
  const entries = useMemo(() => filterMemoryEntries(pool.entries, query, filter), [pool.entries, query, filter])
  const locked = !flow.loaded || !flow.wfId || flow.runStatus === 'running' || flow.memoryBusy
  function changeTab(value: MemoryPanelTab) { setTab(value); setCopyMessage('') }
  function changeFilter(value: string) { if (value === 'all' || value === 'effective' || value === 'empty') setFilter(value) }
  function addMemory() { setTab('entries'); flow.newMemoryEntry() }
  async function copyContext() {
    try { await navigator.clipboard.writeText(pool.context); setCopyMessage('已复制当前共享上下文') }
    catch { setCopyMessage('复制失败，请选择下方文本手动复制') }
  }
  return { tab, changeTab, query, setQuery, filter, changeFilter, filterOptions: MEMORY_FILTER_OPTIONS, pool, entries, locked, addMemory, copyContext, copyMessage }
}
