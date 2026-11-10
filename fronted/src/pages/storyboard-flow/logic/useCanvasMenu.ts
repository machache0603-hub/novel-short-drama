import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type SyntheticEvent } from 'react'
import { listTrashedWorkflows, listWorkflows, restoreWorkflow, type ApiTrashedWorkflow, type ApiWfListItem } from '../../../api/workflow'
import { filterCanvases, orderedCanvases } from './canvasMenu'

export interface CanvasMenuProps {
  currentId: string
  name?: string
  items: ApiWfListItem[]
  canManage: boolean
  busy?: boolean
  align?: 'end'
  onSelect: (id: string) => void
  onCreate: (name: string) => void
  onTrash: (item: ApiWfListItem) => void
  onList: (items: ApiWfListItem[]) => void
  onRestored: (item: ApiWfListItem) => void
}
type Dialog = { kind: 'create' } | { kind: 'trash'; item: ApiWfListItem } | { kind: 'recycle' } | null

export function useCanvasMenu(props: CanvasMenuProps) {
  const id = useId()
  const root = useRef<HTMLDivElement | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const [opened, setOpened] = useState(false)
  const [order, setOrder] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [name, setName] = useState('未命名画布')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [restoring, setRestoring] = useState('')
  const [trash, setTrash] = useState<ApiTrashedWorkflow[]>([])
  const [trashQuery, setTrashQuery] = useState('')
  const sequence = useRef(0)
  const mutation = useRef(false)
  useEffect(() => () => { sequence.current++ }, [])
  const setRootEl = useCallback((el: HTMLDivElement | null) => { root.current = el }, [])
  const setTriggerEl = useCallback((el: HTMLButtonElement | null) => { trigger.current = el }, [])
  const focusSearch = useCallback((el: HTMLInputElement | null) => { el?.focus({ preventScroll: true }) }, [])
  const focusName = useCallback((el: HTMLInputElement | null) => { el?.focus({ preventScroll: true }); el?.select() }, [])
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }, [])
  const closeMenu = useCallback(() => { sequence.current++; setOpened(false) }, [])
  const items = useMemo(() => filterCanvases(orderedCanvases(props.items, props.currentId, order), query), [props.items, props.currentId, order, query])
  async function toggle() {
    if (props.busy) return
    if (opened) { closeMenu(); return }
    if (root.current) root.current.style.setProperty('--canvas-menu-room', `${Math.max(120, window.innerHeight - root.current.getBoundingClientRect().bottom - 22)}px`)
    setOrder(orderedCanvases(props.items, props.currentId).map(item => item.id))
    setQuery(''); setError(''); setOpened(true)
    const ticket = ++sequence.current
    try { const list = await listWorkflows(); if (ticket === sequence.current) props.onList(list) }
    catch (cause) { if (ticket === sequence.current) setError(cause instanceof Error ? cause.message : '画布列表加载失败') }
  }
  useEffect(() => {
    if (!opened) return
    const outside = (event: Event) => { if (event.target instanceof Node && !root.current?.contains(event.target)) closeMenu() }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', closeMenu)
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', closeMenu) }
  }, [opened, closeMenu])
  function closeDialog() {
    if (mutation.current) return
    sequence.current++; setDialog(null); setError(''); setLoading(false)
    trigger.current?.focus({ preventScroll: true })
  }
  function choose(id: string) { closeMenu(); trigger.current?.focus({ preventScroll: true }); props.onSelect(id) }
  function create() { closeMenu(); setError(''); setName('未命名画布'); setDialog({ kind: 'create' }) }
  function askTrash(item: ApiWfListItem) { closeMenu(); setError(''); setDialog({ kind: 'trash', item }) }
  async function loadTrash() {
    const ticket = ++sequence.current
    setLoading(true); setError('')
    try { const result = await listTrashedWorkflows(); if (ticket === sequence.current) setTrash(result) }
    catch (cause) { if (ticket === sequence.current) setError(cause instanceof Error ? cause.message : '回收站加载失败') }
    finally { if (ticket === sequence.current) setLoading(false) }
  }
  function recycle() { closeMenu(); setTrash([]); setTrashQuery(''); setDialog({ kind: 'recycle' }); void loadTrash() }
  async function restore(item: ApiTrashedWorkflow) {
    if (mutation.current) return
    mutation.current = true; setRestoring(item.id); setError('')
    const ticket = ++sequence.current
    try {
      const restored = await restoreWorkflow(item.id)
      if (ticket !== sequence.current) return
      setTrash(previous => previous.filter(row => row.id !== item.id)); props.onRestored(restored)
    } catch (cause) { if (ticket === sequence.current) setError(cause instanceof Error ? cause.message : '恢复失败') }
    finally { mutation.current = false; if (ticket === sequence.current) setRestoring('') }
  }
  function confirm(event: FormEvent) {
    event.preventDefault(); event.stopPropagation()
    if (!props.canManage || props.busy) return
    if (dialog?.kind === 'create') {
      if (!name.trim()) { setError('请输入画布名称'); return }
      closeDialog(); props.onCreate(name.trim())
    } else if (dialog?.kind === 'trash') { const item = dialog.item; closeDialog(); props.onTrash(item) }
  }
  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation()
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (dialog) closeDialog()
      else { closeMenu(); trigger.current?.focus({ preventScroll: true }) }
    }
    if (opened && event.key === 'ArrowDown' && event.target instanceof HTMLInputElement) {
      event.preventDefault(); root.current?.querySelector<HTMLButtonElement>('[data-canvas-item]')?.focus()
    }
  }
  function onCancel(event: SyntheticEvent) { event.preventDefault(); event.stopPropagation(); closeDialog() }
  function onBlur(event: React.FocusEvent) { if (!dialog && !event.currentTarget.contains(event.relatedTarget)) closeMenu() }
  return { id, opened, query, setQuery, items, dialog, name, setName, error, loading, restoring, trash: filterCanvases(trash, trashQuery), trashQuery, setTrashQuery,
    title: props.name || props.items.find(item => item.id === props.currentId)?.name || '我的画布',
    setRootEl, setTriggerEl, setDialogEl, focusName, focusSearch, toggle, closeDialog, choose, create, askTrash, recycle, loadTrash, restore, confirm, onKeyDown, onCancel, onBlur,
    stop: (event: SyntheticEvent) => event.stopPropagation() }
}
