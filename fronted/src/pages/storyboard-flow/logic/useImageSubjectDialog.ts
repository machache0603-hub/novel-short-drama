import { useCallback, useState, type KeyboardEvent, type SyntheticEvent } from 'react'
import type { FlowNode } from './types'
import { currentImage } from './imageTask'
import { assetPreviewUrl } from '../../../api/asset'
import { imageSubjectError, imageSubjectOf, parseLookKeywords, subjectKey, SUBJECT_LOOK_MAX, SUBJECT_NAME_MAX, type ImageSubjectPatch } from './imageSubjects'

export interface ImageSubjectDialogProps {
  nodes: FlowNode[]
  suggestions: () => { name: string; looks: string[] }[]
  onSave: (patches: ReadonlyMap<string, ImageSubjectPatch | null>) => void
  onClose: () => void
}

interface RowDraft { id: string; title: string; thumb: string; look: string; keywords: string; isDefault: boolean }

function initialState(nodes: FlowNode[]) {
  const subjects = nodes.map(node => imageSubjectOf(node))
  const names = [...new Set(subjects.filter(Boolean).map(subject => subject!.name))]
  const rows: RowDraft[] = nodes.map((node, index) => {
    const subject = subjects[index], image = currentImage(node)
    return { id: node.id, title: node.title, thumb: image ? assetPreviewUrl(image.attachment.assetId) : '', look: subject?.look ?? '', keywords: subject?.keywords.join('，') ?? '', isDefault: !!subject?.isDefault }
  })
  // 多张图片原本属于不同主体时不预填，留空保存则各自保留原主体名。
  return { name: names.length === 1 ? names[0] : '', mixed: names.length > 1, manual: nodes.some(node => !!node.imageSubject?.name.trim()), rows, originals: new Map(nodes.map((node, index) => [node.id, subjects[index]?.name ?? ''])) }
}

export function useImageSubjectDialog({ nodes, suggestions, onSave, onClose }: ImageSubjectDialogProps) {
  const [state, setState] = useState(() => initialState(nodes))
  const [options] = useState(suggestions)
  const [error, setError] = useState('')
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }, [])
  const looksFor = options.find(option => subjectKey(option.name) === subjectKey(state.name))?.looks ?? []

  function setName(name: string) { setState(previous => ({ ...previous, name })); setError('') }
  function updateRow(id: string, patch: Partial<RowDraft>) {
    setState(previous => ({ ...previous, rows: previous.rows.map(row => row.id === id ? { ...row, ...patch } : patch.isDefault ? { ...row, isDefault: false } : row) }))
    setError('')
  }
  function toggleDefault(id: string) {
    const row = state.rows.find(item => item.id === id)
    if (row) updateRow(id, { isDefault: !row.isDefault })
  }
  function patches() {
    const result = new Map<string, ImageSubjectPatch | null>()
    for (const row of state.rows) {
      const name = state.name.trim() || (state.mixed ? state.originals.get(row.id) ?? '' : '')
      const keywords = parseLookKeywords(row.keywords)
      const message = imageSubjectError(name, row.look, keywords)
      if (message) throw new Error(state.rows.length > 1 ? `「${row.title}」：${message}` : message)
      result.set(row.id, name ? { name, look: row.look.trim(), keywords, default: row.isDefault } : null)
    }
    return result
  }
  function save() {
    try { onSave(patches()) } catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败') }
  }
  function clearAll() { onSave(new Map(state.rows.map(row => [row.id, null]))) }
  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation()
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); onClose() }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); save() }
  }
  function onCancel(event: SyntheticEvent) { event.preventDefault(); onClose() }
  return { setDialogEl, name: state.name, mixed: state.mixed, rows: state.rows, setName, updateRow, toggleDefault, save, clearAll, close: onClose, onKeyDown, onCancel, error,
    subjectOptions: options.map(option => option.name), lookOptions: looksFor, nameMax: SUBJECT_NAME_MAX, lookMax: SUBJECT_LOOK_MAX, multiple: state.rows.length > 1,
    hasManual: state.manual, stopPropagation: (event: SyntheticEvent) => event.stopPropagation() }
}
