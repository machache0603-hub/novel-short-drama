import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react'
import type { FlowController } from './useStoryboardFlow'
import type { MatchCandidate, MatchRow, ReferenceMatchPlan } from './referenceMatch'
import { chooseReferenceCandidate, previewReferenceMatch, referenceMatchLengthError, referenceRowKind, referenceRowPending, stagedReferenceCandidate } from './referenceMatch'
import { REFERENCE_MAPPING_GROUPS, type ReferenceMappingKind } from './referenceMappingBlock'
import { assetPreviewUrl, assetRawUrl, prepareAssetDownload } from '../../../api/asset'

function candidateView(candidate: MatchCandidate, i: number) {
  return { ...candidate, url: assetRawUrl(candidate.assetId), thumb: assetPreviewUrl(candidate.assetId), label: `${i + 1}. ${candidate.title} · ${candidate.sourceId ? candidate.connected ? '已连线' : '画布图片' : candidate.staged ? '资产库 · 待添加' : '本任务参考图'}${candidate.blocked ? ` · ${candidate.blocked}` : ''}` }
}

export function useReferenceMatch(flow: FlowController, nodeId: string) {
  const [plan, setPlan] = useState<ReferenceMatchPlan | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [selecting, setSelecting] = useState<number | null>(null)
  const [pickerQuery, setPickerQuery] = useState('')
  const [pickerLimit, setPickerLimit] = useState(40)
  const [assetPicking, setAssetPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const validation = useRef<AbortController | null>(null)
  const currentFlow = useRef(flow)
  useEffect(() => { currentFlow.current = flow }, [flow])
  const closeOwnedPicker = useRef<(() => void) | null>(null)
  useEffect(() => () => { validation.current?.abort(); closeOwnedPicker.current?.() }, [flow.wfId, nodeId])
  const replacement = useMemo(() => plan ? previewReferenceMatch(plan) : null, [plan])
  const target = flow.nodes.find(node => node.id === nodeId)
  const lengthError = replacement?.hasMappings ? referenceMatchLengthError(replacement.text, target, flow.videoModels.find(model => model.ref === target?.model)) : ''
  const previewSegments = useMemo(() => {
    const names = new Map(plan?.rows.flatMap(row => row.candidates.map(candidate => [candidate.assetId, candidate.title] as const)))
    return replacement?.segments.map(segment => ({ ...segment, text: segment.text.replace(/\{\{图片:[^:{}]+:([^{}]*)\}\}/g, '@$1')
      .replace(/\{\{参考图:([^{}]+)\}\}/g, (_, id: string) => `@${names.get(id) || '本任务参考图'}`) })) ?? []
  }, [plan, replacement])
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }, [])
  function open() {
    try { setPlan(flow.previewReferenceMatch(nodeId)); setError(''); setQuery(''); setShowAll(false); setSelecting(null) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '匹配失败') }
  }
  function close() { validation.current?.abort(); validation.current = null; closeOwnedPicker.current?.(); closeOwnedPicker.current = null; setPlan(null); setError(''); setQuery(''); setSelecting(null); setBusy(false) }
  function update(index: number, patch: Partial<MatchRow>) {
    if (busy) return
    const decision = patch.enabled === false ? { skipped: true } : patch.enabled === true || patch.selected ? { skipped: false, enabled: true } : {}
    setPlan(previous => previous && ({ ...previous, rows: previous.rows.map((row, i) => i === index ? { ...row, ...patch, ...decision } : row) }))
    setError('')
  }
  function changeKind(index: number, value: string) {
    if (REFERENCE_MAPPING_GROUPS.some(group => group.kind === value)) update(index, { kind: value as ReferenceMappingKind })
  }
  function choose(index: number, candidate: MatchCandidate) {
    if (!plan || busy) return
    try { const row = chooseReferenceCandidate(plan.rows[index], candidate); update(index, row); setSelecting(null) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '选图失败') }
  }
  function openManual(index: number) { setSelecting(index); setPickerQuery(''); setPickerLimit(40); setError('') }
  function openAssets() {
    if (selecting === null || !plan) return
    const index = selecting, original = plan
    setAssetPicking(true)
    flow.openMentionAssetPicker(nodeId, items => {
      if (items.length !== 1) return false
      const candidate = (original.available ?? []).find(item => item.assetId === items[0].assetId && !item.sourceId) ?? stagedReferenceCandidate(items[0])
      choose(index, candidate)
      closeOwnedPicker.current = null
      setAssetPicking(false)
      return true
    }, () => { closeOwnedPicker.current = null; setAssetPicking(false) }, 'match')
    closeOwnedPicker.current = flow.closeAssetPicker
  }
  async function confirm() {
    if (!plan || validation.current) return
    if (lengthError) { setError(lengthError); return }
    const controller = new AbortController(); validation.current = controller; setBusy(true); setError('')
    try {
      // 只做有时限的权限/类型 HEAD 核验，不下载或上传图片正文。
      const staged = plan.rows.filter(row => row.enabled && !row.skipped).flatMap(row => row.candidates.find(candidate => candidate.key === row.selected)?.staged ?? [])
      for (const item of staged) await prepareAssetDownload(item.assetId, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]), item)
      if (controller.signal.aborted) return
      currentFlow.current.confirmReferenceMatch(plan); close()
    } catch (cause) { if (!controller.signal.aborted) { setError(cause instanceof Error ? cause.message : '保存失败'); setQuery('') } }
    finally { if (validation.current === controller) { validation.current = null; setBusy(false) } }
  }
  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation()
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); if (selecting !== null) setSelecting(null); else close() }
  }
  function onCancel(event: SyntheticEvent) { event.preventDefault(); event.stopPropagation(); if (selecting !== null) setSelecting(null); else close() }
  const rows = plan?.rows.map((row, index) => {
    const candidates = row.candidates.map(candidateView)
    const chosen = candidates.find(candidate => candidate.key === row.selected)
    const pending = referenceRowPending(row)
    const status = row.skipped ? '本条不引用图片' : row.manualSelection && chosen ? '已选图 · 待确认' : row.manualOnly ? chosen ? '已选图 · 待确认' : '待指定图片' : row.fuzzy ? chosen ? '已选图 · 待确认' : candidates.length ? '模糊匹配 · 待选图' : '未找到图片' : row.matched ? chosen ? '名称匹配' : candidates.length ? '同名图片 · 待选图' : '未找到图片' : '手动添加'
    return { ...row, kind: referenceRowKind(row, plan!.prompt), index, candidates, status, pending, replacementCount: replacement?.fileCounts.get(row.selected) ?? 0, insertionCount: replacement?.nameCounts.get(row.selected) ?? 0, chosen }
  }) ?? []
  const terms = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const visibleRows = terms.length ? rows.filter(row => {
    const names = [row.name, row.originalName ?? '', ...row.filenames ?? [], ...row.candidates.flatMap(candidate => [candidate.title, candidate.name, candidate.fileName])].map(name => name.normalize('NFKC').toLocaleLowerCase())
    return terms.every(term => names.some(name => name.includes(term)))
  }) : showAll ? rows : rows.filter(row => row.matched || row.retained || row.enabled)
  const hiddenSelectedCount = rows.filter(row => row.enabled).length - visibleRows.filter(row => row.enabled).length
  const pendingCount = rows.filter(row => row.pending).length
  const pickerTerms = pickerQuery.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const pickerItems = (plan?.available ?? []).filter(candidate => pickerTerms.every(term => [candidate.title, candidate.fileName, candidate.name].some(name => name.normalize('NFKC').toLocaleLowerCase().includes(term))))
  return { plan, assetPicking, busy, selecting, selectedRow: selecting === null ? null : rows[selecting], openManual, choose, openAssets, back: () => setSelecting(null), pickerQuery, searchPicker: (q: string) => { setPickerQuery(q); setPickerLimit(40) }, pickerItems: pickerItems.slice(0, pickerLimit).map(candidateView), pickerTotal: pickerItems.length, morePicker: () => setPickerLimit(limit => limit + 40), previewSegments, pendingCount, showAll, toggleShowAll: () => setShowAll(value => !value), replacementCount: replacement?.fileCount ?? 0, insertionCount: replacement?.nameCount ?? 0, changeCount: replacement?.count ?? 0, conflict: replacement?.conflicts[0], rows: visibleRows, total: rows.length, query, setQuery, clearSearch: () => setQuery(''), hiddenSelectedCount, error, open, close, update, confirm, setDialogEl, onKeyDown, onCancel,
    count: rows.filter(row => row.enabled).length, kindOptions: REFERENCE_MAPPING_GROUPS.map(group => ({ value: group.kind, label: group.kind === 'other' ? '其他' : group.label })), changeKind, lengthError,
    stopPropagation: (event: SyntheticEvent) => event.stopPropagation() }
}
