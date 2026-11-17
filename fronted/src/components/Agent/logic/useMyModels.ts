import { useRef, useState, type FormEvent } from 'react'
import { createModel, deleteModel, listModels, updateModel } from '../../../api/workflow'
import { errorText } from './notice'
import { emptyForm, emptyRow, formFromConnection, groupConnections, rowRequest, suggestedProtocol, validateForm, type Connection, type ConnectionForm, type ModelRow } from './myModels'

// “我的模型”管理：列出本人连接，新增、编辑、删除；保存后通知助手刷新模型菜单并选中刚保存的模型。
// Key 只保存在本组件内存中直到提交，提交后立即清空；不写入任何浏览器存储。
export function useMyModels(onSaved: (ref?: string) => void) {
  const [open, setOpen] = useState(false), [connections, setConnections] = useState<Connection[] | null>(null)
  const [form, setForm] = useState<ConnectionForm | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const generation = useRef(0)
  async function reload() {
    const version = ++generation.current
    try { const list = await listModels(); if (version === generation.current) setConnections(groupConnections(list)) }
    catch (e) { if (version === generation.current) setMessage(errorText(e, '读取我的模型失败')) }
  }
  function show() { setOpen(true); setForm(null); setMessage(''); setConfirmDelete(null); void reload() }
  function hide() { if (busy) return; setOpen(false); setForm(null); setMessage(''); setConfirmDelete(null) }
  function startNew() { setForm(emptyForm()); setMessage('') }
  function startEdit(connection: Connection) { setForm(formFromConnection(connection)); setMessage('') }
  function cancelForm() { if (!busy) { setForm(null); setMessage('') } }
  function setField(key: 'name' | 'base' | 'key' | 'gateway', value: string) { setForm(f => f && { ...f, [key]: value }) }
  function setRow(index: number, key: keyof ModelRow, value: string) {
    setForm(f => f && { ...f, rows: f.rows.map((row, i) => {
      if (i !== index) return row
      const next = { ...row, [key]: value } as ModelRow
      // 选择系列时预填常见协议；用户可再改为中转站实际提供的协议。
      if (key === 'family') next.protocol = suggestedProtocol(next.family)
      return next
    }) })
  }
  function addRow() { setForm(f => f && { ...f, rows: [...f.rows, emptyRow()] }) }
  function removeRow(index: number) { setForm(f => f && { ...f, rows: f.rows.filter((_, i) => i !== index), removed: f.rows[index]?.id ? [...f.removed, f.rows[index].id!] : f.removed }) }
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
      setForm(null)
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
  return { open, show, hide, connections, form, busy, message, confirmDelete, startNew, startEdit, cancelForm, setField, setRow, addRow, removeRow, save, submit, askDelete, cancelDelete, removeConnection }
}
export type MyModels = ReturnType<typeof useMyModels>
