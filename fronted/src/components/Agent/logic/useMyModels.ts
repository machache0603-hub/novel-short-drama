import { useRef, useState, type FormEvent } from 'react'
import { createModel, deleteModel, discoverMyModels, listModels, updateModel, type MyModelCatalog } from '../../../api/workflow'
import { errorText } from './notice'
import { applyProvider, catalogProtocol, emptyForm, emptyRow, formFromConnection, groupConnections, rowRequest, suggestedProtocol, validateForm, type Connection, type ConnectionForm, type ModelRow } from './myModels'
import type { ReferencePriceForm } from './referencePrice'

/** 获取到的上游目录一次最多渲染这么多行，其余通过搜索查找。 */
export const CATALOG_RENDER_LIMIT = 300

// “我的模型”管理：选择服务商 → 填写地址与 Key → 由服务器读取上游模型目录并勾选 → 保存后出现在助手的模型菜单。
// 也可以手动添加模型 ID。Key 只保存在本组件内存中直到提交，提交后立即清空；不写入任何浏览器存储。
export function useMyModels(onSaved: (ref?: string) => void) {
  const [open, setOpen] = useState(false), [connections, setConnections] = useState<Connection[] | null>(null)
  const [form, setForm] = useState<ConnectionForm | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [catalog, setCatalog] = useState<MyModelCatalog | null>(null), [catalogBusy, setCatalogBusy] = useState(false), [catalogError, setCatalogError] = useState('')
  const [catalogQuery, setCatalogQuery] = useState(''), [expanded, setExpanded] = useState<string | null>(null)
  const generation = useRef(0), catalogGeneration = useRef(0)
  async function reload() {
    const version = ++generation.current
    try { const list = await listModels(); if (version === generation.current) setConnections(groupConnections(list)) }
    catch (e) { if (version === generation.current) setMessage(errorText(e, '读取我的模型失败')) }
  }
  function resetCatalog() { catalogGeneration.current++; setCatalog(null); setCatalogBusy(false); setCatalogError(''); setCatalogQuery(''); setExpanded(null) }
  function show() { setOpen(true); setForm(null); setMessage(''); setConfirmDelete(null); resetCatalog(); void reload() }
  function hide() { if (busy) return; setOpen(false); setForm(null); setMessage(''); setConfirmDelete(null); resetCatalog() }
  function startNew() { setForm(emptyForm()); setMessage(''); resetCatalog() }
  function startEdit(connection: Connection) { setForm(formFromConnection(connection)); setMessage(''); resetCatalog() }
  function cancelForm() { if (!busy) { setForm(null); setMessage(''); resetCatalog() } }
  function pickProvider(id: string) { setForm(f => f && applyProvider(f, id)); resetCatalog() }
  function setField(key: 'name' | 'base' | 'key' | 'gateway', value: string) {
    setForm(f => f && { ...f, [key]: value })
    // 地址、Key 或网关变化后，旧目录不再对应当前连接。
    if (key !== 'name') { catalogGeneration.current++; setCatalog(null); setCatalogError(''); setCatalogBusy(false) }
  }
  function setRow(index: number, key: keyof ModelRow, value: string) {
    setForm(f => f && { ...f, rows: f.rows.map((row, i) => {
      if (i !== index) return row
      const next = { ...row, [key]: value } as ModelRow
      // 选择系列时预填常见协议；用户可再改为中转站实际提供的协议。
      if (key === 'family') next.protocol = suggestedProtocol(next.family)
      return next
    }) })
  }
  function addRow() { const row = emptyRow('', form?.provider); setForm(f => f && { ...f, rows: [...f.rows, row] }); setExpanded(row.uid) }
  function setReference(index: number, reference: ReferencePriceForm) { setForm(f => f && { ...f, rows: f.rows.map((row, i) => i === index ? { ...row, reference } : row) }) }
  function removeRow(index: number) { setForm(f => f && { ...f, rows: f.rows.filter((_, i) => i !== index), removed: f.rows[index]?.id ? [...f.removed, f.rows[index].id!] : f.removed }) }
  function toggleRow(uid: string) { setExpanded(value => value === uid ? null : uid) }
  // 勾选 / 取消目录中的模型：已保存的模型取消后在保存时删除。
  function toggleModel(id: string) {
    setForm(f => {
      if (!f) return f
      const index = f.rows.findIndex(row => row.model.trim() === id)
      if (index < 0) return { ...f, rows: [...f.rows, emptyRow(id, f.provider)] }
      const row = f.rows[index]
      return { ...f, rows: f.rows.filter((_, i) => i !== index), removed: row.id ? [...f.removed, row.id] : f.removed }
    })
  }
  function selectModels(ids: string[], selected: boolean) {
    setForm(f => {
      if (!f) return f
      if (selected) {
        const have = new Set(f.rows.map(row => row.model.trim()))
        return { ...f, rows: [...f.rows, ...ids.filter(id => !have.has(id)).map(id => emptyRow(id, f.provider))] }
      }
      const drop = new Set(ids), removed = f.rows.filter(row => drop.has(row.model.trim()) && row.id).map(row => row.id!)
      return { ...f, rows: f.rows.filter(row => !drop.has(row.model.trim())), removed: [...f.removed, ...removed] }
    })
  }
  async function fetchCatalog() {
    if (!form || catalogBusy) return
    const base = form.base.trim(), key = form.key.trim()
    if (!/^https:\/\/[^\s/]+/i.test(base)) { setCatalogError('请先填写 https:// 开头的 API 地址'); return }
    if (!key && !form.connectionId) { setCatalogError('请先填写 API Key'); return }
    const version = ++catalogGeneration.current
    setCatalogBusy(true); setCatalogError('')
    try {
      const result = await discoverMyModels({ connectionId: key ? undefined : form.connectionId, base, key: key || undefined, protocol: catalogProtocol(form), gateway: form.gateway })
      if (version === catalogGeneration.current) setCatalog(result)
    } catch (e) { if (version === catalogGeneration.current) setCatalogError(errorText(e, '获取模型列表失败')) }
    finally { if (version === catalogGeneration.current) setCatalogBusy(false) }
  }
  async function save() {
    if (!form || busy) return
    const problem = validateForm(form)
    if (problem) { setMessage(problem); return }
    setBusy(true); setMessage('')
    let firstRef: string | undefined
    try {
      let connectionId = form.connectionId
      const key = form.key.trim()
      for (const [index, row] of form.rows.entries()) {
        // 第一条带上新填的 Key（新连接创建 / 已有连接更换），服务器同步到同一连接；其余留空沿用。
        const request = rowRequest(form, row, connectionId, index === 0 ? key : '')
        const saved = row.id ? await updateModel(row.id, request) : await createModel(request)
        connectionId = saved.connectionId || connectionId
        firstRef ??= saved.ref
      }
      for (const id of form.removed) await deleteModel(id)
      setForm(null); resetCatalog()
      await reload()
      onSaved(firstRef)
    } catch (e) { setMessage(errorText(e, '保存失败')) }
    finally { setBusy(false) }
  }
  function submit(event: FormEvent) { event.preventDefault(); void save() }
  function askDelete(id: string) { setConfirmDelete(id) }
  function cancelDelete() { setConfirmDelete(null) }
  async function removeConnection(connection: Connection) {
    if (busy) return
    setBusy(true); setMessage(''); setConfirmDelete(null)
    try { for (const model of connection.models) if (model.id) await deleteModel(model.id); await reload(); onSaved() }
    catch (e) { setMessage(errorText(e, '删除失败')) }
    finally { setBusy(false) }
  }
  // 目录视图：按搜索词筛选，标出已勾选；一次最多渲染 CATALOG_RENDER_LIMIT 行。
  const selectedIds = new Set(form?.rows.map(row => row.model.trim()) ?? [])
  const query = catalogQuery.trim().toLowerCase()
  const matched = catalog ? catalog.models.filter(item => !query || item.id.toLowerCase().includes(query) || (item.name ?? '').toLowerCase().includes(query)) : []
  const catalogView = catalog ? {
    total: catalog.models.length, notice: catalog.notice ?? '', truncated: catalog.truncated,
    items: matched.slice(0, CATALOG_RENDER_LIMIT).map(item => ({ ...item, selected: selectedIds.has(item.id) })),
    hiddenByLimit: Math.max(0, matched.length - CATALOG_RENDER_LIMIT), matchedIds: matched.map(item => item.id),
    allMatchedSelected: matched.length > 0 && matched.every(item => selectedIds.has(item.id)),
    selectedCount: catalog.models.filter(item => selectedIds.has(item.id)).length,
  } : null
  return { open, show, hide, connections, form, busy, message, confirmDelete, startNew, startEdit, cancelForm, pickProvider, setField, setRow, setReference, addRow, removeRow, toggleRow, expanded, save, submit, askDelete, cancelDelete, removeConnection,
    catalogView, catalogBusy, catalogError, catalogQuery, setCatalogQuery, fetchCatalog, toggleModel, selectModels }
}
export type MyModels = ReturnType<typeof useMyModels>
