import { useEffect, useRef, useState } from 'react'
import { listVideoProviders, saveVideoProvider, enableVideoProvider, syncVideoProvider, type ProviderForm, type VideoProvider } from '../../../../api/videoProviders'
import { catalogOptions, MIAOWU, providerCard, SEEDANCE, YIHONG } from './modelCatalog'

const empty: ProviderForm = { name: '', protocol: SEEDANCE, base: '', publicBase: '', models: [], key: '', autoSync: true }

export function useVideoProviders() {
  const [items, setItems] = useState<VideoProvider[]>([])
  const [protocols, setProtocols] = useState<string[]>([])
  const [modelsByProtocol, setModelsByProtocol] = useState<Record<string, string[]>>({})
  const [form, setForm] = useState<ProviderForm>(empty)
  const [editing, setEditing] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [syncing, setSyncing] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    let cancelled = false
    listVideoProviders().then(result => {
      if (!cancelled) {
        setItems(result.list)
        setProtocols(result.protocols)
        setModelsByProtocol(result.modelsByProtocol)
      }
    }).catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : '加载失败') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true; alive.current = false }
  }, [])

  function change(field: 'name' | 'protocol' | 'base' | 'publicBase' | 'key', value: string) {
    setForm(previous => field === 'protocol' ? {
      ...previous,
      protocol: value,
      models: value === MIAOWU ? [] : [...(modelsByProtocol[value] || [])],
      autoSync: true,
      ...(value === YIHONG ? { publicBase: '' } : {}),
    } : { ...previous, [field]: value })
    setError('')
    setMessage('')
  }

  function changeAutoSync(value: boolean) { setForm(previous => ({ ...previous, autoSync: value })) }
  function select(model: string) { setForm(previous => ({ ...previous, models: previous.models.includes(model) ? previous.models.filter(item => item !== model) : [...previous.models, model] })) }
  function create() {
    setEditing('')
    setForm({ ...empty, models: [...(modelsByProtocol[SEEDANCE] || [])] })
    setOpen(true)
    setError('')
    setMessage('')
  }
  function edit(item: VideoProvider) {
    setEditing(item.id)
    setForm({ name: item.name, protocol: item.protocol || SEEDANCE, base: item.base, publicBase: item.publicBase, models: [...item.models], key: '', autoSync: item.autoSync ?? true })
    setOpen(true)
    setError('')
    setMessage('')
  }
  async function save() {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await saveVideoProvider(editing, form)
      if (!alive.current) return
      setItems(previous => editing ? previous.map(item => item.id === editing ? result : item) : [...previous, result])
      setForm(empty)
      setOpen(false)
      setMessage(result.protocol === MIAOWU ? '配置已保存。可点击“立即同步”更新上游目录；确认本站售价后，在管理分组绑定并启用模型。' : editing ? '配置已保存并生效' : '已保存，当前停用。确认配置后点击启用。')
    } catch (err) { if (alive.current) setError(err instanceof Error ? err.message : '保存失败') }
    finally { if (alive.current) setBusy(false) }
  }
  async function toggle(item: VideoProvider) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await enableVideoProvider(item.id, !item.enabled)
      if (alive.current) {
        setItems(previous => previous.map(provider => provider.id === item.id ? { ...provider, enabled: !item.enabled } : provider))
        setMessage(item.enabled ? '已停用，历史任务保留，禁止新生成' : '服务商已启用；请在模型路由组绑定指定型号并启用后发布给用户')
      }
    } catch (err) { if (alive.current) setError(err instanceof Error ? err.message : '操作失败') }
    finally { if (alive.current) setBusy(false) }
  }
  async function sync(item: VideoProvider) {
    if (busy) return
    setBusy(true)
    setSyncing(item.id)
    setError('')
    setMessage('')
    try {
      const result = await syncVideoProvider(item.id)
      if (!alive.current) return
      setItems(previous => previous.map(provider => provider.id === item.id ? result : provider))
      setMessage(result.syncError ? '同步未完成，保留上次成功目录。请查看服务商卡片中的失败原因。' : '上游模型目录已同步，已有本站售价保留。新增模型需在管理分组绑定并启用后发布。')
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : '同步失败')
      try {
        const result = await listVideoProviders()
        if (alive.current) setItems(result.list)
      } catch { /* Keep the last usable catalog and the original sync error. */ }
    } finally { if (alive.current) { setBusy(false); setSyncing('') } }
  }

  const editingProvider = items.find(item => item.id === editing && item.protocol === form.protocol)
  const modelOptions = form.protocol === MIAOWU ? catalogOptions(editingProvider) : (modelsByProtocol[form.protocol] || []).map(model => ({ model, status: '', unavailable: false, detail: '' }))
  return {
    items: items.map(providerCard), protocols, form, editing, open, busy, syncing, loading, error, message, modelOptions,
    isYihong: form.protocol === YIHONG, isMiaowu: form.protocol === MIAOWU,
    apiPlaceholder: form.protocol === MIAOWU ? 'https://api.miaowuai.store（也支持 /v1）' : form.protocol === YIHONG ? 'https://yihongapi.com（也支持 /v1）' : 'https://你的服务商域名',
    change, changeAutoSync, select, create, edit, save: () => void save(), toggle: (item: VideoProvider) => void toggle(item), sync: (item: VideoProvider) => void sync(item),
    close: () => { setOpen(false); setForm(empty); setError('') },
  }
}
