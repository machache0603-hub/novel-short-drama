import { useCallback, useId, useRef, useState } from 'react'
import type { ChangeEvent, ClipboardEvent, DragEvent, FocusEvent, KeyboardEvent, MouseEvent } from 'react'
import type { NodeView, NodeAttachment } from './types'
import type { VideoReference } from './videoModes'
import { chipHtml, mentionQueryInEditor, placeCaretAtEnd, refHtmlToText, refTextToHtml, refreshReferenceChips, selectMentionRange } from './refInput'
import { videoInputMetas, videoInputReferences } from './videoInputReferences'
import { imageNodeToken } from './imageNaming'
import type { VideoInputReference } from './videoInputReferences'
import type { ComposerReferenceSources } from './composerReferenceSources'
import { captureReferenceInsertion, restoreReferenceInsertion, type ReferenceInsertion } from './referenceInsertion'
import { assetPreviewUrl } from '../../../api/asset'
import { useStableEvent } from './useStableEvent'
import { isAdminView } from '../../../utils/adminView'
import { formatTaskInput } from './formatTaskInput'
import { useTaskInput } from './useTaskInput'
import { useTaskImagePaste } from './useTaskImagePaste'
import { useMentionAssets } from './useMentionAssets'
import type { UploadTaskImages } from './useTaskImagePaste'

export interface MentionMenuItem {
  key: string; name: string; source: string; thumb?: string; kind?: string
  action?: 'canvas' | 'assets' | 'back'; reference?: VideoInputReference; image?: NodeAttachment; sourceId?: string
}
export type MentionView = 'linked' | 'canvas' | 'assets'

export function useVideoComposer(node: Pick<NodeView, 'id' | 'role' | 'attachments' | 'inputReadOnly' | 'inputLoading' | 'inputContent'> & Partial<Pick<NodeView, 'videoSubmitting'>>, refs: VideoReference[], onCommit: (id: string, value: string) => void, onUpload: UploadTaskImages, onRestore: (id: string) => Promise<boolean>, attachments: NodeAttachment[] = node.attachments, sources?: ComposerReferenceSources) {
  const readOnly = node.inputReadOnly || node.videoSubmitting === true || isAdminView()
  const input = useTaskInput({ ...node, inputReadOnly: readOnly }, onCommit)
  const editor = useRef<HTMLDivElement | null>(null)
  const inserting = useRef(false)
  const rendered = useRef({ text: input.value, metas: '' })
  const files = useRef<HTMLInputElement | null>(null)
  const [error, setError] = useState('')
  const [mention, setMention] = useState<string | null>(null)
  const [mentionView, setMentionView] = useState<MentionView>('linked')
  const [sourceSearch, setSourceSearch] = useState<{ canvas: string | null; assets: string | null }>({ canvas: null, assets: null })
  const searchEl = useRef<HTMLInputElement | null>(null)
  const menuInsertion = useRef<{ saved: ReferenceInsertion; scope: string } | null>(null)
  const pendingInsertion = useRef<{ saved: ReferenceInsertion; scope: string } | null>(null)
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
  const mentionSearch = (mentionView === 'linked' ? null : sourceSearch[mentionView]) ?? mention ?? ''
  const mentionAssets = useMentionAssets(sources?.scope ?? node.id, mention !== null && mentionView === 'assets' && !!sources && !readOnly, mentionSearch)
  const mentionRootItems: MentionMenuItem[] = mention === null ? [] : [
    ...(sources ? [
      { key: 'canvas', name: '从画布选择', source: '引用画布中的图片', action: 'canvas' as const },
      { key: 'assets', name: '从资产库选择', source: '搜索并选择图片，可多选', action: 'assets' as const },
    ] : []),
    ...candidates.map(reference => ({ ...reference, key: reference.assetId, reference })),
  ]
  const mentionItems: MentionMenuItem[] = mention === null ? [] : mentionView !== 'linked' && sources ? [
    { key: 'back', name: '返回参考来源', source: '', action: 'back' },
    ...(mentionView === 'canvas'
      ? sources.canvas().filter(item => `${item.label} ${item.image.name}`.toLowerCase().includes(mentionSearch.trim().toLowerCase())).map(item => ({ key: item.nodeId, name: item.label, source: item.image.name, thumb: item.thumb, image: item.image, sourceId: item.nodeId }))
      : mentionAssets.items.filter(item => item.kind === 'img').map(item => ({ key: item.id, name: item.name, source: item.dir, thumb: assetPreviewUrl(item.id, 256), image: { assetId: item.id, name: item.name, kind: item.kind, mime: item.mime, size: item.size } }))),
  ] : mentionRootItems
  const activeIndex = Math.min(active, Math.max(mentionItems.length - 1, 0))
  const activeId = mention !== null && mentionItems.length ? `${menuId}-${activeIndex}` : undefined
  const { onPaste, pastingImages, pasteError } = useTaskImagePaste({ ...node, inputReadOnly: readOnly, inputLoading: loading || restoring }, onUpload, onPastedInput, onTextPaste)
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
  const setMentionSearchEl = useCallback((el: HTMLInputElement | null) => { searchEl.current = el }, [])
  function rememberMentionInsertion() {
    const root = editor.current
    if (!root || readOnly || loading || restoring || menuInsertion.current) return
    const saved = captureReferenceInsertion(root)
    if (saved) menuInsertion.current = { saved, scope: sources?.scope ?? node.id }
  }
  function restoreMentionInsertion(cancel = false) {
    const saved = menuInsertion.current
    if (!saved) return true
    if (saved.scope !== (sources?.scope ?? node.id) || editor.current !== saved.saved.root || !restoreReferenceInsertion(saved.saved, cancel)) {
      setError('输入内容已变化，请重新打开 @ 选择参考图。')
      return false
    }
    menuInsertion.current = null
    return true
  }
  function updateMentionSearch(value: string) {
    if (mentionView === 'linked') return
    setSourceSearch(previous => ({ ...previous, [mentionView]: value }))
    setActive(1)
  }
  function clearMentionSearch() { updateMentionSearch(''); searchEl.current?.focus({ preventScroll: true }) }
  async function upload(selected: File[]) {
    if (!selected.length) return
    setError('')
    try { await onUpload(node.id, selected) } catch (err) { setError(err instanceof Error ? err.message : '参考图上传失败，请重试。') }
  }
  function onInput() {
    const el = editor.current
    if (!el || inserting.current || el.dataset.insertingImage || readOnly || loading || restoring) return
    const text = refHtmlToText(el)
    menuInsertion.current = null
    setSourceSearch({ canvas: null, assets: null })
    rendered.current = { text, metas: metaKey }
    input.update(text)
    const query = mentionQueryInEditor(el)?.query ?? null
    setMention(query)
    if (query === null) setMentionView('linked')
    setActive(mentionView === 'linked' && query && references.some(ref => ref.name.toLowerCase().includes(query.toLowerCase())) ? sources ? 2 : 0 : 0)
  }
  function insertReferences(selected: VideoInputReference[]) {
    const el = editor.current
    if (!el || !selected.length || readOnly || loading || restoring) return
    if (!restoreMentionInsertion()) return
    el.focus()
    const hit = mentionQueryInEditor(el)
    if (hit) selectMentionRange(hit)
    else {
      const selection = window.getSelection()
      if (!selection?.rangeCount || !el.contains(selection.getRangeAt(0).startContainer)) placeCaretAtEnd(el)
    }
    // 原子插入结束后再更新草稿，避免同步 input 事件的重渲染打断浏览器放置光标。
    inserting.current = true
    try { document.execCommand('insertHTML', false, selected.map(ref => chipHtml(ref.name, ref) + '&nbsp;').join('') + '<span data-video-caret></span>') }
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
    setMentionView('linked')
    requestAnimationFrame(() => {
      if (document.activeElement !== el || !el.contains(caret.startContainer)) return
      selection?.removeAllRanges()
      selection?.addRange(caret)
    })
  }
  function insertReference(ref: VideoInputReference | undefined) { if (ref) insertReferences([ref]) }
  const acceptExternalReferences = useStableEvent((items: NodeAttachment[], sourceId?: string) => {
    const pending = pendingInsertion.current
    if (!pending || !sources || pending.scope !== sources.scope || editor.current !== pending.saved.root || readOnly || loading || restoring || pastingImages) return false
    const previousFocus = document.activeElement
    if (!restoreReferenceInsertion(pending.saved)) { setError('输入内容已变化，请重新打开 @ 选择参考图。'); return false }
    if (!sources.add(items, sourceId)) {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true })
      return false
    }
    const selected = [...new Map(items.map(item => [item.assetId, item])).values()].map(item => sourceId
      ? { ...item, nodeId: sourceId, token: imageNodeToken(sourceId, item.name), thumb: assetPreviewUrl(item.assetId), source: '画布图片' }
      : references.find(ref => ref.assetId === item.assetId) ?? { ...item, token: `{{参考图:${item.assetId}}}`, thumb: assetPreviewUrl(item.assetId), source: '本任务参考图' })
    insertReferences(selected)
    // The picker closes outside the editor. Commit now as well as on blur so
    // closing/switching the editor immediately cannot lose these references.
    onCommit(node.id, refHtmlToText(pending.saved.root))
    pendingInsertion.current = null
    setError('')
    return true
  })
  const cancelExternalReferences = useStableEvent(() => {
    const pending = pendingInsertion.current
    pendingInsertion.current = null
    if (pending && sources?.scope === pending.scope && editor.current === pending.saved.root) restoreReferenceInsertion(pending.saved, true)
  })
  function prepareExternalReference() {
    if (readOnly || loading || restoring || pastingImages || !restoreMentionInsertion()) return false
    const el = editor.current
    const saved = el && captureReferenceInsertion(el)
    if (!saved || !sources || readOnly || loading || restoring || pastingImages) return false
    pendingInsertion.current = { saved, scope: sources.scope }
    return true
  }
  function insert(index: number) { insertReference(references.find((ref) => ref.assetId === refs[index]?.assetId)) }
  function openReferences() {
    const el = editor.current
    if (!el || readOnly || loading || restoring) return
    el.focus({ preventScroll: true })
    const selection = window.getSelection()
    if (!selection?.rangeCount || !el.contains(selection.getRangeAt(0).startContainer)) placeCaretAtEnd(el)
    if (!mentionQueryInEditor(el)) document.execCommand('insertText', false, '@')
    setMentionView('linked')
    onInput()
  }
  function openMentionSource(view: MentionView) {
    if (view !== mentionView && !restoreMentionInsertion(true)) { commit(); return }
    setMentionView(view); setActive(0)
  }
  function closeMentionSource(index?: number) {
    if (!restoreMentionInsertion(true)) { commit(); return }
    setMentionView('linked'); setActive(index ?? (mentionView === 'assets' ? 1 : 0))
  }
  function highlightMentionRoot(index: number) { if (mentionView === 'linked') setActive(index) }
  function openMentionAssets() {
    if (!prepareExternalReference()) return
    setMention(null)
    sources?.openAssets(acceptExternalReferences, cancelExternalReferences)
  }
  function pickMentionItem(item: MentionMenuItem | undefined) {
    if (!item) return
    if (item.action === 'back') { closeMentionSource(); return }
    if (item.action === 'canvas') { openMentionSource('canvas'); return }
    if (item.action === 'assets') { openMentionAssets(); return }
    if (item.image) {
      if (prepareExternalReference()) acceptExternalReferences([item.image], item.sourceId)
      return
    }
    insertReference(item.reference)
  }
  function pickMention(index: number) { pickMentionItem(mentionItems[index]) }
  function pickMentionRoot(index: number) { pickMentionItem(mentionRootItems[index]) }
  function onKeyDown(event: KeyboardEvent) {
    if (mention === null || event.nativeEvent.isComposing) return
    if (event.key === 'Escape' || event.key === 'ArrowLeft' && mentionView !== 'linked') {
      event.preventDefault(); event.stopPropagation()
      if (mentionView !== 'linked') closeMentionSource(); else setMention(null)
    }
    else if (mentionItems.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'ArrowRight'].includes(event.key)) {
      if (event.key === 'ArrowRight' && !mentionItems[activeIndex].action) return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'ArrowRight' && mentionItems[activeIndex].action === 'assets') openMentionSource('assets')
      else if (event.key === 'Enter' || event.key === 'Tab' || event.key === 'ArrowRight') pickMention(activeIndex)
      else setActive((activeIndex + (event.key === 'ArrowDown' ? 1 : mentionItems.length - 1)) % mentionItems.length)
    }
  }
  function onMentionSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') { event.preventDefault(); closeMentionSource(); return }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
    event.preventDefault()
    const count = mentionItems.length - 1
    if (!count) return
    if (event.key === 'Enter') pickMention(Math.max(1, activeIndex))
    else setActive(activeIndex < 1 ? event.key === 'ArrowDown' ? 1 : count : (activeIndex - 1 + (event.key === 'ArrowDown' ? 1 : count - 1)) % count + 1)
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
    if (readOnly || loading || restoring) return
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
    if (!el || readOnly || loading || restoring || pastingImages) return
    const text = formatTaskInput(refHtmlToText(el))
    el.innerHTML = refTextToHtml(text, metas)
    rendered.current = { text, metas: metaKey }
    input.update(text)
    onCommit(node.id, text)
    setMention(null)
    placeCaretAtEnd(el)
  }
  function commit() { menuInsertion.current = null; setMention(null); setMentionView('linked'); setSourceSearch({ canvas: null, assets: null }); input.commit() }
  function onEditorBlur(event: FocusEvent<HTMLDivElement>) {
    if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-reference-mention]')?.id === menuId) { rememberMentionInsertion(); return }
    commit()
  }
  function onEditorFocus() { menuInsertion.current = null }
  async function restoreInput() {
    if (restoring || pastingImages) return
    setRestoring(true)
    try {
      if (await onRestore(node.id)) { input.discard(); setMention(null); requestAnimationFrame(() => editor.current?.focus()) }
    } finally { setRestoring(false) }
  }
  return { readOnly, referenceMetas: metas, formatInput, highlightMention: setActive, insertMedia: (assetId: string) => insertReference(references.find(ref => ref.assetId === assetId)), openReferences, value, initialMarkup, error: pasteError || error, pastingImages, mention: mention !== null, mentionView, mentionItems, mentionRootItems, mentionAssets, openMentionSource, closeMentionSource, openMentionAssets, pickMentionRoot, highlightMentionRoot, menuId, activeId, activeIndex, candidates, dragging, dirty: input.dirty, loading, restoring, restoreInput, setEditorEl, setFileEl, onInput, onKeyDown, insert, pickMention, onFiles, onPaste, onDrop, onDragOver, preserveCaret,
    mentionSearch, setMentionSearchEl, rememberMentionInsertion, updateMentionSearch, clearMentionSearch, onMentionSearchKeyDown, onEditorBlur, onEditorFocus,
    onDragLeave: () => setDragging(false), pick: () => files.current?.click(), commit, closeMention: () => setMention(null) }
}
