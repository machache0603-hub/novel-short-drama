import { useCallback, useId, useRef, useState } from 'react'
import type { ChangeEvent, ClipboardEvent, DragEvent, KeyboardEvent, MouseEvent } from 'react'
import type { NodeView, NodeAttachment } from './types'
import type { VideoReference } from './videoModes'
import { chipHtml, mentionQueryInEditor, placeCaretAtEnd, refHtmlToText, refTextToHtml, refreshReferenceChips, selectMentionRange } from './refInput'
import { videoInputMetas, videoInputReferences } from './videoInputReferences'
import { formatTaskInput } from './formatTaskInput'
import { useTaskInput } from './useTaskInput'
import { useTaskImagePaste } from './useTaskImagePaste'
import type { UploadTaskImages } from './useTaskImagePaste'

export function useVideoComposer(node: Pick<NodeView, 'id' | 'role' | 'attachments' | 'inputReadOnly' | 'inputLoading' | 'inputContent'>, refs: VideoReference[], onCommit: (id: string, value: string) => void, onUpload: UploadTaskImages, onRestore: (id: string) => Promise<boolean>, attachments: NodeAttachment[] = node.attachments) {
  const input = useTaskInput(node, onCommit)
  const editor = useRef<HTMLDivElement | null>(null)
  const inserting = useRef(false)
  const rendered = useRef({ text: input.value, metas: '' })
  const files = useRef<HTMLInputElement | null>(null)
  const [error, setError] = useState('')
  const [mention, setMention] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const menuId = useId()
  const loading = node.inputLoading && !input.dirty
  const value = input.value
  const references = videoInputReferences(refs, attachments)
  const metas = videoInputMetas(refs, attachments)
  const metaKey = JSON.stringify(metas)
  const [initialMarkup] = useState(() => ({ __html: refTextToHtml(value, metas) }))
  const candidates = mention === null ? [] : references.filter((ref) => ref.name.toLowerCase().includes(mention.toLowerCase()))
  const activeIndex = Math.min(active, Math.max(candidates.length - 1, 0))
  const activeId = mention !== null && candidates.length ? `${menuId}-${activeIndex}` : undefined
  const { onPaste, pastingImages, pasteError } = useTaskImagePaste({ ...node, inputLoading: loading || restoring }, onUpload, onPastedInput, onTextPaste)
  function setEditorEl(el: HTMLDivElement | null) {
    editor.current = el
    if (!el || (rendered.current.text === value && rendered.current.metas === metaKey)) return
    if (rendered.current.metas !== metaKey) {
      refreshReferenceChips(el, metas)
      rendered.current.metas = metaKey
    }
    if (rendered.current.text === value) return
    // 输入期间由 DOM 持有光标和原子引用；仅外部正文或附件信息变化时刷新。
    if (el.dataset.imagePasting || (input.dirty && document.activeElement === el)) return
    el.innerHTML = refTextToHtml(value, metas)
    rendered.current = { text: value, metas: metaKey }
  }
  const setFileEl = useCallback((el: HTMLInputElement | null) => { files.current = el }, [])
  async function upload(selected: File[]) {
    if (!selected.length) return
    setError('')
    try { await onUpload(node.id, selected) } catch (err) { setError(err instanceof Error ? err.message : '参考图上传失败，请重试。') }
  }
  function onInput() {
    const el = editor.current
    if (!el || inserting.current || el.dataset.insertingImage || node.inputReadOnly || loading || restoring) return
    const text = refHtmlToText(el)
    rendered.current = { text, metas: metaKey }
    input.update(text)
    setMention(mentionQueryInEditor(el)?.query ?? null)
    setActive(0)
  }
  function insertReference(ref: typeof references[number] | undefined) {
    const el = editor.current
    if (!el || !ref || node.inputReadOnly || loading || restoring) return
    el.focus()
    const hit = mentionQueryInEditor(el)
    if (hit) selectMentionRange(hit)
    else {
      const selection = window.getSelection()
      if (!selection?.rangeCount || !el.contains(selection.getRangeAt(0).startContainer)) placeCaretAtEnd(el)
    }
    // 原子插入结束后再更新草稿，避免同步 input 事件的重渲染打断浏览器放置光标。
    inserting.current = true
    try { document.execCommand('insertHTML', false, chipHtml(ref.name, ref) + '&nbsp;<span data-video-caret></span>') }
    finally { inserting.current = false }
    const selection = window.getSelection()
    const marker = el.querySelector('[data-video-caret]')
    const caret = document.createRange()
    if (marker) { caret.setStartBefore(marker); marker.remove() }
    else { caret.selectNodeContents(el) }
    caret.collapse(!!marker)
    selection?.removeAllRanges()
    selection?.addRange(caret)
    onInput()
    setMention(null)
    requestAnimationFrame(() => {
      if (document.activeElement !== el || !el.contains(caret.startContainer)) return
      selection?.removeAllRanges()
      selection?.addRange(caret)
    })
  }
  function insert(index: number) { insertReference(references.find((ref) => ref.assetId === refs[index]?.assetId)) }
  function openReferences() {
    const el = editor.current
    if (!el || node.inputReadOnly || loading || restoring) return
    el.focus({ preventScroll: true })
    const selection = window.getSelection()
    if (!selection?.rangeCount || !el.contains(selection.getRangeAt(0).startContainer)) placeCaretAtEnd(el)
    if (!mentionQueryInEditor(el)) document.execCommand('insertText', false, '@')
    onInput()
  }
  function pickMention(index: number) { insertReference(candidates[index]) }
  function onKeyDown(event: KeyboardEvent) {
    if (mention === null || event.nativeEvent.isComposing) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMention(null) }
    else if (candidates.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(event.key)) {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Enter' || event.key === 'Tab') pickMention(activeIndex)
      else setActive((activeIndex + (event.key === 'ArrowDown' ? 1 : candidates.length - 1)) % candidates.length)
    }
  }
  function onFiles(event: ChangeEvent<HTMLInputElement>) { const selected = Array.from(event.target.files ?? []); event.target.value = ''; void upload(selected) }
  function onPastedInput(id: string, text: string) {
    rendered.current = { text, metas: metaKey }
    input.update(text)
    onCommit(id, text)
    setMention(null)
  }
  function onTextPaste(event: ClipboardEvent) {
    event.preventDefault()
    if (node.inputReadOnly || loading || restoring) return
    // 外部粘贴仅接受纯文本，避免复制进不可编辑 DOM 或执行外部 HTML。
    document.execCommand('insertText', false, event.clipboardData.getData('text/plain'))
    onInput()
  }
  function onDrop(event: DragEvent) {
    event.preventDefault()
    setDragging(false)
    if (event.dataTransfer.files.length) void upload(Array.from(event.dataTransfer.files))
  }
  function onDragOver(event: DragEvent) { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }
  function preserveCaret(event: MouseEvent) { event.preventDefault() }
  function formatInput() {
    const el = editor.current
    if (!el || node.inputReadOnly || loading || restoring || pastingImages) return
    const text = formatTaskInput(refHtmlToText(el))
    el.innerHTML = refTextToHtml(text, metas)
    rendered.current = { text, metas: metaKey }
    input.update(text)
    onCommit(node.id, text)
    setMention(null)
    placeCaretAtEnd(el)
  }
  function commit() { setMention(null); input.commit() }
  async function restoreInput() {
    if (restoring || pastingImages) return
    setRestoring(true)
    try {
      if (await onRestore(node.id)) { input.discard(); setMention(null); requestAnimationFrame(() => editor.current?.focus()) }
    } finally { setRestoring(false) }
  }
  return { referenceMetas: metas, formatInput, highlightMention: setActive, insertMedia: (assetId: string) => insertReference(references.find(ref => ref.assetId === assetId)), openReferences, value, initialMarkup, error: pasteError || error, pastingImages, mention: mention !== null, menuId, activeId, activeIndex, candidates, dragging, dirty: input.dirty, loading, restoring, restoreInput, setEditorEl, setFileEl, onInput, onKeyDown, insert, pickMention, onFiles, onPaste, onDrop, onDragOver, preserveCaret,
    onDragLeave: () => setDragging(false), pick: () => files.current?.click(), commit, closeMention: () => setMention(null) }
}
