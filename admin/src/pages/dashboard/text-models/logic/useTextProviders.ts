import { useEffect, useRef, useState } from 'react'
import { discoverTextModels, enableTextProvider, listTextProviders, saveTextProvider, type ProviderCatalogModel, type TextExecutionSettings, type TextModelSettings, type TextProvider, type TextProviderForm } from '../../../../api/textProviders'
import { listRoutes, saveRoute } from '../../../../api/modelRoutes'
import { errorMessage } from '../../../../api/http'
import { cleanSettings, parseModels, toggleValue, type ToggleValue } from './textSettings'
import { applyConnectionPreset, availableConnectionName, catalogRows, connectionBase, effectiveCatalogProtocol, emptyConnection, newModelRoute } from './providerSetup'

export function useTextProviders() {
  const [items, setItems] = useState<TextProvider[]>([]), [form, setForm] = useState<TextProviderForm>(emptyConnection)
  const [modelsText, setModelsText] = useState(''), [editing, setEditing] = useState(''), [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const [step, setStep] = useState<'connection' | 'models' | 'pricing'>('connection'), [setupProvider, setSetupProvider] = useState<TextProvider | null>(null)
  const [catalog, setCatalog] = useState<ProviderCatalogModel[]>([]), [catalogNotice, setCatalogNotice] = useState(''), [catalogError, setCatalogError] = useState(''), [fetching, setFetching] = useState(false), [modelSearch, setModelSearch] = useState('')
  const alive = useRef(true), epoch = useRef(0), discovery = useRef<AbortController | null>(null), saving = useRef(false)
  useEffect(() => {
    alive.current = true
    listTextProviders().then(result => { if (alive.current) setItems(result.list) }).catch(e => { if (alive.current) setError(errorMessage(e, '读取文本服务商失败')) }).finally(() => { if (alive.current) setLoading(false) })
    return () => { alive.current = false; discovery.current?.abort() }
  }, [])
  function resetCatalog() { epoch.current++; discovery.current?.abort(); setFetching(false); setCatalog([]); setCatalogNotice(''); setCatalogError(''); setModelSearch('') }
  function change(field: keyof TextProviderForm, value: string) {
    if (field === 'base' || field === 'key') resetCatalog()
    setForm(previous => ({ ...previous, [field]: value })); setError(''); setMessage('')
  }
  function create() {
    resetCatalog(); setEditing(''); setForm({ ...emptyConnection(), name: availableConnectionName('OpenAI', items.map(item => item.name)) }); setModelsText(''); setSetupProvider(null); setStep('connection'); setOpen(true); setError(''); setMessage('')
  }
  function edit(item: TextProvider) {
    resetCatalog(); setEditing(item.id)
    setForm({ name: item.name, base: item.base, models: [...item.models], key: '', settings: { ...item.settings }, modelSettings: structuredClone(item.modelSettings ?? {}), executionSettings: { ...item.executionSettings }, modelExecutionSettings: structuredClone(item.modelExecutionSettings ?? {}) })
    setModelsText(item.models.join(', ')); setSetupProvider(item); setStep('connection'); setOpen(true); setError(''); setMessage('')
  }
  function manage(item: TextProvider) { edit(item); setStep('pricing') }
  function close() { if (!busy) { resetCatalog(); setOpen(false); setForm(emptyConnection()); setModelsText(''); setSetupProvider(null); setError('') } }
  function choosePreset(id: string) { resetCatalog(); setForm(previous => applyConnectionPreset(previous, id, items.filter(item => item.id !== editing).map(item => item.name))); setError('') }
  function changeDefault(field: keyof TextModelSettings, value: string) {
    if (field === 'protocol' || field === 'gateway') resetCatalog()
    setForm(previous => ({ ...previous, settings: { ...previous.settings, [field]: value || undefined } }))
  }
  async function fetchModels() {
    if (saving.current) return
    setCatalogError('')
    const current = ++epoch.current
    const controller = new AbortController()
    discovery.current?.abort(); discovery.current = controller
    try {
      const base = connectionBase(form.base, items.find(item => item.id === editing)?.base)
      if (!form.key.trim() && !editing) throw new Error('请先填写 API Key')
      setFetching(true); setForm(previous => ({ ...previous, base }))
      const result = await discoverTextModels({ providerId: editing || undefined, base, key: form.key.trim(), protocol: effectiveCatalogProtocol(form), gateway: form.settings.gateway }, controller.signal)
      if (!alive.current || current !== epoch.current) return
      setCatalog(result.models); setCatalogNotice(result.notice || (result.models.length ? `已读取 ${result.models.length} 个模型。目录返回不代表每个型号都支持当前推理协议，请选择已开通的对话模型。` : '上游返回了空列表，可手动填写模型 ID。')); setStep('models')
    } catch (e) { if (alive.current && current === epoch.current && !controller.signal.aborted) setCatalogError(errorMessage(e, '获取模型失败')) }
    finally { if (alive.current && current === epoch.current && !controller.signal.aborted) setFetching(false) }
  }
  const formModels = parseModels(modelsText), modelRows = catalogRows(catalog, formModels, modelSearch)
  function toggleModel(model: string) { setModelsText(text => { const values = parseModels(text); return (values.includes(model) ? values.filter(id => id !== model) : [...values, model]).join(', ') }) }
  function selectVisible(selected: boolean) {
    const visible = new Set(modelRows.map(model => model.id))
    setModelsText(text => selected ? [...new Set([...parseModels(text), ...visible])].join(', ') : parseModels(text).filter(id => !visible.has(id)).join(', '))
  }
  function changeModel(model: string, field: keyof TextModelSettings, value: string) {
    setForm(previous => {
      const current = { ...previous.modelSettings[model] }
      if (field === 'tools' || field === 'vision') current[field] = toggleValue(value as ToggleValue)
      else if (field === 'thinkingBudget') current.thinkingBudget = Number(value) || undefined
      else (current as Record<string, unknown>)[field] = value || undefined
      if (field === 'thinking' && value !== 'enabled') delete current.thinkingBudget
      return { ...previous, modelSettings: { ...previous.modelSettings, [model]: current } }
    })
  }
  function changeExecution(model: string, field: keyof TextExecutionSettings, value: string) {
    setForm(previous => {
      const current = { ...(model ? previous.modelExecutionSettings?.[model] : previous.executionSettings) }
      if (field === 'supportsTools') current.supportsTools = toggleValue(value as ToggleValue)
      else if (field === 'maxOutputTokens') current.maxOutputTokens = value === '' ? undefined : Number(value)
      else current.outputTokenParameter = value || undefined
      return model ? { ...previous, modelExecutionSettings: { ...previous.modelExecutionSettings, [model]: current } } : { ...previous, executionSettings: current }
    })
  }
  function providerChanged(item: TextProvider) {
    setItems(previous => previous.some(p => p.id === item.id) ? previous.map(p => p.id === item.id ? item : p) : [...previous, item]); setSetupProvider(item)
  }
  async function save(setup = false) {
    if (saving.current || fetching) return
    const models = parseModels(modelsText)
    if (!form.name.trim() || !form.base.trim() || !models.length) { setError('请填写服务商名称、API 地址并选择至少一个模型'); return }
    if (setup && models.length > 100) { setError('一次快速接入最多 100 个型号，请缩小选择；更多型号可分次接入'); return }
    const executions = [form.executionSettings, ...Object.values(form.modelExecutionSettings ?? {})]
    if (executions.some(value => value?.maxOutputTokens !== undefined && (!Number.isInteger(value.maxOutputTokens) || value.maxOutputTokens < 1 || value.maxOutputTokens > 65536))) { setError('输出上限须为 1–65536 的整数；留空沿用协议默认'); return }
    saving.current = true; setBusy(true); setError(''); setMessage('')
    try {
      const base = connectionBase(form.base, items.find(item => item.id === editing)?.base)
      const modelSettings = Object.fromEntries(models.map(model => [model, cleanSettings(form.modelSettings[model])]).filter(([, value]) => Object.keys(value as TextModelSettings).length > 0))
      const modelExecutionSettings = Object.fromEntries(models.filter(model => form.modelExecutionSettings?.[model]).map(model => [model, form.modelExecutionSettings![model]]))
      let result = await saveTextProvider(editing, { ...form, base, models, settings: cleanSettings(form.settings), modelSettings, modelExecutionSettings })
      if (!alive.current) return
      providerChanged(result); setEditing(result.id); setForm(previous => ({ ...previous, base, key: '' }))
      if (!setup) { setOpen(false); setForm(emptyConnection()); setMessage('连接已保存，原启用状态保持；可随时进入“模型与计费”继续配置。'); return }
      setStep('pricing')
      if (!result.enabled) { await enableTextProvider(result.id, true); result = { ...result, enabled: true }; if (alive.current) providerChanged(result) }
      const routes = await listRoutes(), failed: string[] = []
      for (const model of models) {
        if (!alive.current) break
        if (routes.groups.some(group => group.kind === 'text' && group.model === model)) continue
        try { routes.groups.push(await saveRoute(newModelRoute(model, result.id))) } catch (e) { failed.push(`${model}：${errorMessage(e)}`) }
      }
      if (alive.current) { setSetupProvider({ ...result }); setMessage('连接已启用。新型号已建立单渠道分组，未定价时不会外呼；已有分组不自动加入渠道或改价。'); if (failed.length) setError(`连接已保存，以下型号需在列表重试接入：${failed.join('；')}`) }
    } catch (e) { if (alive.current) setError(errorMessage(e, '保存失败，草稿已保留')) }
    finally { saving.current = false; if (alive.current) setBusy(false) }
  }
  async function toggle(item: TextProvider) {
    if (saving.current) return
    saving.current = true; setBusy(true); setError('')
    try { await enableTextProvider(item.id, !item.enabled); if (alive.current) { providerChanged({ ...item, enabled: !item.enabled }); setMessage(item.enabled ? '已停用，历史任务保留' : '连接已启用，模型价格和分组保留') } }
    catch (e) { if (alive.current) setError(errorMessage(e)) }
    finally { saving.current = false; if (alive.current) setBusy(false) }
  }
  return { items, form, modelsText, setModelsText, editing, open, loading, busy, error, message, step, setStep, setupProvider, modelRows, catalogNotice, catalogError, fetching, modelSearch, setModelSearch, change, choosePreset, create, edit, manage, close, saveOnly: () => void save(), saveAndSetup: () => void save(true), toggle, changeDefault, changeModel, formModels, changeExecution, fetchModels, toggleModel, selectVisible, providerChanged }
}
