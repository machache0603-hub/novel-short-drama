import { useEffect, useState } from 'react'
import { enableTextProvider, listTextProviders, saveTextProvider, type TextModelSettings, type TextProvider, type TextProviderForm } from '../../../../api/textProviders'
import { cleanSettings, parseModels, toggleValue, type ToggleValue } from './textSettings'

const empty: TextProviderForm = {
  name: 'DeepSeek',
  base: 'https://api.deepseek.com/v1',
  models: ['deepseek-chat'],
  key: '',
  settings: {},
  modelSettings: {},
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
    setForm({ name: item.name, base: item.base, models: [...item.models], key: '', settings: { ...item.settings }, modelSettings: { ...item.modelSettings } })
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
    const models = parseModels(modelsText)
    if (!form.name.trim() || !form.base.trim() || models.length === 0) {
      setError('请填写服务商名称、API 地址和至少一个模型 ID')
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      // 只提交当前模型列表中的型号覆盖，并去掉空字段；未配置的保持原有按地址推断的调用方式。
      const modelSettings = Object.fromEntries(models.map(model => [model, cleanSettings(form.modelSettings[model])]).filter(([, value]) => Object.keys(value as TextModelSettings).length > 0))
      const result = await saveTextProvider(editing, { ...form, models, settings: cleanSettings(form.settings), modelSettings })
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

  // 服务商默认（系列 / 协议 / 网关）与按型号覆盖（系列、协议、能力、思考参数）。
  function changeDefault(field: keyof TextModelSettings, value: string) {
    setForm((previous) => ({ ...previous, settings: { ...previous.settings, [field]: value || undefined } }))
  }
  function changeModel(model: string, field: keyof TextModelSettings, value: string) {
    setForm((previous) => {
      const current = { ...previous.modelSettings[model] }
      if (field === 'tools' || field === 'vision') current[field] = toggleValue(value as ToggleValue)
      else if (field === 'thinkingBudget') current.thinkingBudget = Number(value) || undefined
      else (current as Record<string, unknown>)[field] = value || undefined
      // 思考预算只用于 enabled 模式；换成其他模式时清除，避免保存时被后端判为无效配置。
      if (field === 'thinking' && value !== 'enabled') delete current.thinkingBudget
      return { ...previous, modelSettings: { ...previous.modelSettings, [model]: current } }
    })
  }
  const formModels = parseModels(modelsText)

  return { items, availableModels, form, modelsText, setModelsText, addModel, editing, open, loading, busy, error, message, change, create, edit, close, save, toggle, changeDefault, changeModel, formModels }
}
