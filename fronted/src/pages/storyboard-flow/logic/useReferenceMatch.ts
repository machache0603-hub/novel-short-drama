import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react'
import type { FlowController } from './useStoryboardFlow'
import type { MatchCandidate, MatchRow, ReferenceMatchPlan } from './referenceMatch'
import { chooseReferenceCandidate, previewReferenceMatch, referenceMappingName, referenceMatchLengthError, referenceRowKind, referenceRowPending, stagedReferenceCandidate } from './referenceMatch'
import { REFERENCE_KIND_LABELS } from './referenceMappingBlock'
import { imageSubjectError, subjectKey, type ImageSubjectPatch } from './imageSubjects'
import { assetPreviewUrl, assetRawUrl, prepareAssetDownload } from '../../../api/asset'
import { aiRowNote } from './referenceAiMatch'
import { useReferenceAiMatch } from './useReferenceAiMatch'

export type MatchRowState = 'ready' | 'pending' | 'skipped' | 'off'
interface SubjectDraft { sourceId: string; name: string; look: string; isDefault: boolean }

function candidateView(candidate: MatchCandidate, i: number) {
  return { ...candidate, url: assetRawUrl(candidate.assetId), thumb: assetPreviewUrl(candidate.assetId),
    lookLabel: candidate.look || (candidate.subject ? '基础形象' : candidate.title),
    source: candidate.sourceId ? candidate.connected ? '已连线' : '画布图片 · 确认后连线' : candidate.staged ? '资产库 · 待添加' : '本任务参考图',
    label: `${i + 1}. ${candidate.title} · ${candidate.sourceId ? candidate.connected ? '已连线' : '画布图片' : candidate.staged ? '资产库 · 待添加' : '本任务参考图'}${candidate.blocked ? ` · ${candidate.blocked}` : ''}` }
}

function rowState(row: MatchRow): MatchRowState {
  if (row.skipped) return 'skipped'
  if (referenceRowPending(row)) return 'pending'
  return row.enabled && row.candidates.some(candidate => candidate.key === row.selected) ? 'ready' : 'off'
}

function shortStatus(row: MatchRow, state: MatchRowState, chosen?: MatchCandidate) {
  if (state === 'skipped') return '不引用'
  if (state === 'off') return row.matched ? '未使用' : '未提到 · 可加入'
  if (state === 'ready' && row.ai?.candidate && row.ai.candidate === row.selected && !row.manualSelection) return `AI 建议${chosen?.look ? ` · ${chosen.look}` : ''}`
  if (state === 'ready') return chosen?.look ? `形象：${chosen.look}` : row.retained ? '沿用上次' : row.manualSelection ? '已手动选图' : '已匹配'
  return row.lookGroup ? '待选形象' : row.fuzzy && row.candidates.length ? '名称相近 · 待选' : row.candidates.length ? '同名 · 待选' : '未找到图片'
}

const terms = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
const matchesTerms = (words: string[], names: string[]) => {
  const values = names.map(name => name.normalize('NFKC').toLocaleLowerCase())
  return words.every(word => values.some(value => value.includes(word)))
}

export type ReferenceMatchUi = ReturnType<typeof useReferenceMatch>

export function useReferenceMatch(flow: FlowController, nodeId: string) {
  const [plan, setPlan] = useState<ReferenceMatchPlan | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<number | null>(null)
  const [selecting, setSelecting] = useState<number | null>(null)
  const [pickerQuery, setPickerQuery] = useState('')
  const [pickerLimit, setPickerLimit] = useState(40)
  const [assetPicking, setAssetPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [skipArmed, setSkipArmed] = useState(false)
  const [subjectEdits, setSubjectEdits] = useState<ReadonlyMap<string, ImageSubjectPatch>>(new Map())
  const [subjectDraft, setSubjectDraft] = useState<SubjectDraft | null>(null)
  const [subjectOptions, setSubjectOptions] = useState<string[]>([])
  const validation = useRef<AbortController | null>(null)
  const ai = useReferenceAiMatch(plan, setPlan, flow.wfId, busy || !flow.canDisconnectReferences)
  const currentFlow = useRef(flow)
  useEffect(() => { currentFlow.current = flow }, [flow])
  const closeOwnedPicker = useRef<(() => void) | null>(null)
  useEffect(() => () => { validation.current?.abort(); closeOwnedPicker.current?.() }, [flow.wfId, nodeId])
  const replacement = useMemo(() => plan ? previewReferenceMatch(plan) : null, [plan])
  const target = flow.nodes.find(node => node.id === nodeId)
  const lengthError = replacement?.hasMappings ? referenceMatchLengthError(replacement.text, target, flow.videoModels.find(model => model.ref === target?.model)) : ''
  const previewSegments = useMemo(() => {
    const names = new Map(plan?.rows.flatMap(row => row.candidates.map(candidate => [candidate.assetId, candidate.title] as const)))
    return replacement?.segments.map(segment => ({ ...segment, title: segment.kind === 'name' ? '保留原名，在此插入参考图' : segment.kind === 'look' ? '原引用换成所选形象' : segment.kind ? '完整文件名替换为参考图' : '',
      text: segment.text.replace(/\{\{图片:[^:{}]+:([^{}]*)\}\}/g, '@$1').replace(/\{\{参考图:([^{}]+)\}\}/g, (_, id: string) => `@${names.get(id) || '本任务参考图'}`) })) ?? []
  }, [plan, replacement])
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }, [])

  function resetSession() { setError(''); setQuery(''); setActive(null); setSelecting(null); setSkipArmed(false); setSubjectEdits(new Map()); setSubjectDraft(null) }
  function open() {
    try {
      const next = flow.previewReferenceMatch(nodeId)
      ai.reset(); setPlan(next); resetSession()
      setSubjectOptions(flow.imageSubjectSuggestions().map(item => item.name))
    } catch (cause) { setError(cause instanceof Error ? cause.message : '匹配失败') }
  }
  function close() { ai.reset(); validation.current?.abort(); validation.current = null; closeOwnedPicker.current?.(); closeOwnedPicker.current = null; setPlan(null); resetSession(); setBusy(false) }

  const rows = plan?.rows.map((row, index) => {
    const candidates = row.candidates.map(candidateView)
    const chosen = candidates.find(candidate => candidate.key === row.selected)
    const state = rowState(row)
    const fileCount = replacement?.fileCounts.get(row.selected) ?? 0, nameCount = replacement?.nameCounts.get(row.selected) ?? 0, lookCount = replacement?.lookCounts.get(row.selected) ?? 0
    return { ...row, kind: referenceRowKind(row, plan!.prompt), index, candidates, chosen, state, pending: state === 'pending', status: shortStatus(row, state, chosen),
      mappingName: chosen ? referenceMappingName(row) : row.name.trim(), stableBound: !!row.stableKeys?.length && row.stableKeys.includes(row.selected),
      replacementCount: fileCount, insertionCount: nameCount, lookCount,
      // 已有稳定引用只能在同主体形象间切换，不开放任意选图。
      picker: !row.stableKeys?.length,
      reasonText: row.reason || (row.matched ? '正文中找到该名称' : '正文未提到，勾选“使用”可加入对应'),
      aiNote: aiRowNote(row), aiKey: row.ai?.candidate || '', aiPicked: !!row.ai?.candidate && row.ai.candidate === row.selected && !row.manualSelection,
      facts: [chosen?.sourceId && !chosen.connected ? '确认后自动连线' : '', fileCount ? `替换正文中 ${fileCount} 处文件名` : '',
        nameCount ? `在 ${nameCount} 处介绍名称后插入引用，原名保留` : '', lookCount ? `${lookCount} 处原引用换成所选形象` : '',
        chosen && chosen.fileName !== chosen.title ? `图片文件：${chosen.fileName}` : ''].filter(Boolean) }
  }) ?? []
  const words = terms(query)
  const listed = words.length ? rows.filter(row => matchesTerms(words, [row.name, row.originalName ?? '', ...row.filenames ?? [], ...row.candidates.flatMap(candidate => [candidate.title, candidate.name, candidate.fileName, candidate.subject ?? '', candidate.look ?? ''])])) : rows
  const isMain = (row: (typeof rows)[number]) => row.matched || row.retained || row.enabled || row.skipped
  const groups = REFERENCE_KIND_LABELS.map(group => ({ ...group, rows: listed.filter(row => isMain(row) && row.kind === group.kind) })).filter(group => group.rows.length)
  const others = listed.filter(row => !isMain(row))
  const ordered = [...groups.flatMap(group => group.rows), ...others]
  const activeIndex = active ?? (ordered.find(row => row.pending) ?? ordered[0] ?? rows[0])?.index ?? null
  const activeRow = activeIndex === null ? null : rows[activeIndex] ?? null

  // 处理完一条后跳到下一条待处理项（按左栏顺序循环）；没有待处理项时停在当前条目。
  function advanceFrom(index: number, next: MatchRow[]) {
    const order = ordered.map(row => row.index)
    const at = order.indexOf(index)
    const after = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))]
    const pending = after.find(i => i !== index && referenceRowPending(next[i]))
    if (pending !== undefined) setActive(pending)
  }
  function commitRows(updater: (rows: MatchRow[]) => MatchRow[], advance?: number) {
    if (!plan) return
    const nextRows = updater(plan.rows)
    setPlan({ ...plan, rows: nextRows })
    setError(''); setSkipArmed(false)
    if (advance !== undefined) advanceFrom(advance, nextRows)
  }
  function update(index: number, patch: Partial<MatchRow>, advance = false) {
    if (busy) return
    const decision = patch.enabled === false ? { skipped: true } : patch.enabled === true || patch.selected ? { skipped: false, enabled: true } : {}
    commitRows(previous => previous.map((row, i) => i === index ? { ...row, ...patch, ...decision } : row), advance ? index : undefined)
  }
  // 卡片点选视为手动选择：之后的 AI 匹配不会覆盖。
  function pick(index: number, key: string) { update(index, { selected: key, manualSelection: true }, true) }
  function skip(index: number) { update(index, { enabled: false }, true) }
  function choose(index: number, candidate: MatchCandidate) {
    if (!plan || busy) return
    try {
      const row = chooseReferenceCandidate(plan.rows[index], candidate)
      commitRows(previous => previous.map((item, i) => i === index ? row : item), index)
      setSelecting(null)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '选图失败') }
  }
  function select(index: number) { setActive(index); setSelecting(null); setSubjectDraft(null) }
  function openManual(index: number) { setActive(index); setSelecting(index); setPickerQuery(''); setPickerLimit(40); setError(''); setSubjectDraft(null) }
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

  // 弹窗里顺手标注所选画布图片的主体/形象：先更新本次核对的显示与对应名称，确认时与匹配结果一起保存。
  function editSubject() {
    const chosen = activeRow?.chosen
    if (!activeRow || !chosen?.sourceId) return
    setSubjectDraft({ sourceId: chosen.sourceId, name: chosen.subject ?? activeRow.name, look: chosen.look ?? '', isDefault: !!chosen.lookDefault })
  }
  function changeSubjectDraft(patch: Partial<SubjectDraft>) { setSubjectDraft(previous => previous && { ...previous, ...patch }); setError('') }
  function applySubjectDraft() {
    if (!plan || !subjectDraft) return
    const candidate = plan.available?.find(item => item.sourceId === subjectDraft.sourceId)
    const keywords = candidate?.lookKeywords ?? []
    const message = imageSubjectError(subjectDraft.name, subjectDraft.look, keywords)
    if (message) { setError(message); return }
    const name = subjectDraft.name.trim(), look = subjectDraft.look.trim(), key = subjectKey(name)
    const patchCandidate = (item: MatchCandidate): MatchCandidate => {
      if (item.sourceId === subjectDraft.sourceId) return { ...item, subject: name || undefined, look: name && look ? look : undefined, lookDefault: !!name && subjectDraft.isDefault || undefined }
      return subjectDraft.isDefault && item.subject && subjectKey(item.subject) === key ? { ...item, lookDefault: undefined } : item
    }
    setPlan({ ...plan, available: plan.available?.map(patchCandidate), rows: plan.rows.map(row => ({ ...row, candidates: row.candidates.map(patchCandidate) })) })
    const edits = new Map(subjectEdits)
    if (subjectDraft.isDefault) for (const [id, edit] of edits) if (edit.default && subjectKey(edit.name) === key) edits.set(id, { ...edit, default: false })
    edits.set(subjectDraft.sourceId, { name, look, keywords, default: subjectDraft.isDefault })
    setSubjectEdits(edits); setSubjectDraft(null); setError('')
  }

  const pendingCount = rows.filter(row => row.pending).length
  async function confirm() {
    if (!plan || validation.current) return
    if (lengthError) { setError(lengthError); return }
    // 未处理项需要再点一次确认，明确表示这些条目本次跳过（不写入正文、不连线）。
    if (pendingCount && !skipArmed) { setSkipArmed(true); return }
    const finalPlan = pendingCount ? { ...plan, rows: plan.rows.map(row => referenceRowPending(row) ? { ...row, enabled: false, skipped: true } : row) } : plan
    const controller = new AbortController(); validation.current = controller; setBusy(true); setError('')
    try {
      // 只做有时限的权限/类型 HEAD 核验，不下载或上传图片正文。
      const staged = finalPlan.rows.filter(row => row.enabled && !row.skipped).flatMap(row => row.candidates.find(candidate => candidate.key === row.selected)?.staged ?? [])
      for (const item of staged) await prepareAssetDownload(item.assetId, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]), item)
      if (controller.signal.aborted) return
      currentFlow.current.confirmReferenceMatch(finalPlan, subjectEdits); close()
    } catch (cause) { if (!controller.signal.aborted) { setError(cause instanceof Error ? cause.message : '保存失败'); setQuery(''); setSkipArmed(false) } }
    finally { if (validation.current === controller) { validation.current = null; setBusy(false) } }
  }
  function back() { setSelecting(null) }
  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation()
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); if (subjectDraft) setSubjectDraft(null); else if (selecting !== null) setSelecting(null); else close() }
  }
  function onCancel(event: SyntheticEvent) { event.preventDefault(); event.stopPropagation(); if (selecting !== null) setSelecting(null); else close() }
  const pickerWords = terms(pickerQuery)
  const pickerItems = (plan?.available ?? []).filter(candidate => matchesTerms(pickerWords, [candidate.title, candidate.fileName, candidate.name, candidate.subject ?? '', candidate.look ?? '']))
  const enabledCount = rows.filter(row => row.enabled && !row.skipped).length
  // 进度只统计正文提到或已勾选的条目，未提及的画布图片不计入。
  const mainRows = rows.filter(isMain)
  const readyCount = mainRows.filter(row => row.state === 'ready').length
  return { plan, assetPicking, busy, selecting, selectedRow: selecting === null ? null : rows[selecting] ?? null, activeRow, select, openManual, choose, pick, skip, openAssets, back,
    pickerQuery, searchPicker: (value: string) => { setPickerQuery(value); setPickerLimit(40) }, pickerItems: pickerItems.slice(0, pickerLimit).map(candidateView), pickerTotal: pickerItems.length, morePicker: () => setPickerLimit(limit => limit + 40),
    previewSegments, pendingCount, skipArmed, groups, others, total: rows.length, mainTotal: mainRows.length, shown: listed.length, readyCount, query, setQuery, clearSearch: () => setQuery(''),
    hiddenSelectedCount: rows.filter(row => row.enabled).length - listed.filter(row => row.enabled).length,
    replacementCount: replacement?.fileCount ?? 0, insertionCount: replacement?.nameCount ?? 0, lookCount: replacement?.lookCount ?? 0, changeCount: replacement?.count ?? 0, conflict: replacement?.conflicts[0],
    error, open, close, update, confirm, setDialogEl, onKeyDown, onCancel, count: enabledCount, lengthError, subjectDraft, subjectOptions, editSubject, changeSubjectDraft, applySubjectDraft,
    cancelSubjectDraft: () => setSubjectDraft(null), subjectEditCount: subjectEdits.size,
    confirmLabel: busy ? '正在核验图片…' : skipArmed && pendingCount ? `跳过 ${pendingCount} 项并确认` : '确认匹配并替换',
    kindLabel: (kind: string) => REFERENCE_KIND_LABELS.find(item => item.kind === kind)?.label ?? '其他',
    ai, stopPropagation: (event: SyntheticEvent) => event.stopPropagation() }
}
