import { useEffect, useState } from 'react'
import { enableTextProvider, listTextProviders, saveTextProvider, type TextProvider, type TextProviderForm } from '../../../../api/textProviders'

const empty: TextProviderForm = {
  name: 'DeepSeek',
  base: 'https://api.deepseek.com/v1',
  models: ['deepseek-chat'],
  key: '',
}

export function useTextProviders() {
  const [items, setItems] = useState<TextProvider[]>([])
  const [availableModels, setAvailableModels] = useState<string[]>([])
  const [form, setForm] = useState<TextProviderForm>(empty)
  const [modelsText, setModelsText] = useState(empty.models.join(', '))
  const [editing, setEditing] = useState('')
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let active = true
    listTextProviders().then((result) => {
      if (!active) return
      setItems(result.list)
      setAvailableModels(result.models)
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : '读取文本服务商失败')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [])

  function change(field: keyof TextProviderForm, value: string) {
    setForm((previous) => ({ ...previous, [field]: value }))
    setError('')
    setMessage('')
  }

  function create() {
    setEditing('')
    setForm(empty)
    setModelsText(empty.models.join(', '))
    setOpen(true)
    setError('')
    setMessage('')
  }

  function edit(item: TextProvider) {
    setEditing(item.id)
    setForm({ name: item.name, base: item.base, models: [...item.models], key: '' })
    setModelsText(item.models.join(', '))
    setOpen(true)
    setError('')
    setMessage('')
  }

  function close() {
    if (busy) return
    setOpen(false)
    setForm(empty)
    setModelsText(empty.models.join(', '))
    setError('')
  }

  async function save() {
    if (busy) return
    const models = modelsText.split(',').map((model) => model.trim()).filter(Boolean)
    if (!form.name.trim() || !form.base.trim() || models.length === 0) {
      setError('请填写服务商名称、API 地址和至少一个模型 ID')
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await saveTextProvider(editing, { ...form, models })
      setItems((previous) => editing ? previous.map((item) => item.id === editing ? result : item) : [...previous, result])
      setOpen(false)
      setForm(empty)
      setModelsText(empty.models.join(', '))
      setMessage(editing ? '配置已保存' : '已保存，当前停用。确认配置后点击启用。')
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function toggle(item: TextProvider) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await enableTextProvider(item.id, !item.enabled)
      setItems((previous) => previous.map((current) => current.id === item.id ? { ...current, enabled: !item.enabled } : current))
      setMessage(item.enabled ? '已停用，历史任务保留' : '文本服务商已启用，请到管理分组发布对应模型')
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  // 点击常用型号时追加到逗号分隔的模型列表，已存在则不重复添加。
  function addModel(model: string) {
    setModelsText((value) => value.split(',').map((part) => part.trim()).filter(Boolean).includes(model) ? value : `${value.trim()}${value.trim() ? ', ' : ''}${model}`)
  }

  return { items, availableModels, form, modelsText, setModelsText, addModel, editing, open, loading, busy, error, message, change, create, edit, close, save, toggle }
}
