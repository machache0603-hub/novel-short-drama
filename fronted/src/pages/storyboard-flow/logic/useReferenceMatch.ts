import { useCallback, useMemo, useState, type KeyboardEvent, type SyntheticEvent } from 'react'
import type { FlowController } from './useStoryboardFlow'
import type { MatchRow, ReferenceMatchPlan } from './referenceMatch'
import { previewReferenceReplacement } from './referenceMatch'
import { assetPreviewUrl, assetRawUrl } from '../../../api/asset'

export function useReferenceMatch(flow: FlowController, nodeId: string) {
  const [plan, setPlan] = useState<ReferenceMatchPlan | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const replacement = useMemo(() => plan ? previewReferenceReplacement(plan) : null, [plan])
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }, [])
  function open() {
    try { setPlan(flow.previewReferenceMatch(nodeId)); setError(''); setQuery(''); setShowAll(false) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '匹配失败') }
  }
  function close() { setPlan(null); setError(''); setQuery('') }
  function update(index: number, patch: Partial<MatchRow>) {
    setPlan(previous => previous && ({ ...previous, rows: previous.rows.map((row, i) => i === index ? { ...row, ...patch } : row) }))
    setError('')
  }
  function confirm() {
    if (!plan) return
    try { flow.confirmReferenceMatch(plan); close() }
    catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败'); setQuery('') }
  }
  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation()
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); close() }
  }
  function onCancel(event: SyntheticEvent) { event.preventDefault(); event.stopPropagation(); close() }
  const rows = plan?.rows.map((row, index) => {
    const candidates = row.candidates.map((candidate, i) => ({ ...candidate, url: assetRawUrl(candidate.assetId), thumb: assetPreviewUrl(candidate.assetId), label: `${i + 1}. ${candidate.title} · ${candidate.sourceId ? candidate.connected ? '已连线' : '画布图片' : '本任务参考图'}${candidate.blocked ? ` · ${candidate.blocked}` : ''}` }))
    return { ...row, index, candidates, replacementCount: replacement?.counts.get(row.selected) ?? 0, blocked: candidates.every(candidate => !!candidate.blocked), chosen: candidates.find(candidate => candidate.key === row.selected) }
  }) ?? []
  const terms = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const visibleRows = terms.length ? rows.filter(row => {
    const names = [row.name, ...row.candidates.flatMap(candidate => [candidate.title, candidate.name, candidate.fileName])].map(name => name.normalize('NFKC').toLocaleLowerCase())
    return terms.every(term => names.some(name => name.includes(term)))
  }) : showAll ? rows : rows.filter(row => row.matched || row.retained || row.enabled)
  const hiddenSelectedCount = rows.filter(row => row.enabled).length - visibleRows.filter(row => row.enabled).length
  return { plan, showAll, toggleShowAll: () => setShowAll(value => !value), replacementCount: replacement?.count ?? 0, conflict: replacement?.conflicts[0], rows: visibleRows, total: rows.length, query, setQuery, clearSearch: () => setQuery(''), hiddenSelectedCount, error, open, close, update, confirm, setDialogEl, onKeyDown, onCancel,
    count: rows.filter(row => row.enabled).length,
    stopPropagation: (event: SyntheticEvent) => event.stopPropagation() }
}
