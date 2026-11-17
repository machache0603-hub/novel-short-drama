import { useEffect, useRef, useState } from 'react'
import { listRoutes, previewRouteCapabilities, saveRoute, restoreRoute, deleteRoute, type ModelRoute, type RouteCapabilities, type RouteData, type RouteMember } from '../../../../api/modelRoutes'
import { getModelPrices, type ModelPriceRow } from '../../../../api/modelPricing'
import { initialRouteProvider, routeModelOptions } from './modelOptions'
import { modelChangeBlock, routeActivity } from './routeEditing'
import { capabilityView } from './routeCapabilities'

const empty: RouteData = { groups: [], providers: [], textModels: [], imageModels: [], videoModels: [] }
const icons = ['✦', '◈', '▧', '▶', '✺', '◎']
const defaultIcon = (kind: string) => kind === 'video' ? '▶' : kind === 'text' ? '✺' : '✦'

export function useModelRoutes() {
  const [data, setData] = useState(empty), [form, setForm] = useState<ModelRoute | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [loading, setLoading] = useState(true)
  const [providerId, setProviderId] = useState(''), [prices, setPrices] = useState<ModelPriceRow[]>([])
  const [priceLoading, setPriceLoading] = useState(false), [priceError, setPriceError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<ModelRoute | null>(null), [deleteError, setDeleteError] = useState('')
  const [originalModel, setOriginalModel] = useState('')
  const [draftCaps, setDraftCaps] = useState<{ caps?: RouteCapabilities; loading: boolean; error: string }>({ loading: false, error: '' })
  const alive = useRef(true), priceGeneration = useRef(0), dataGeneration = useRef(0), capGeneration = useRef(0)
  const savedGroup = data.groups.find(group => group.id === form?.id)
  const changeBlockedReason = form?.id ? modelChangeBlock(savedGroup, form.revision) : ''
  const canChangeModel = !form?.id || !changeBlockedReason
  const modelChanged = !!form?.id && form.model !== originalModel
  const awaitingRequests = data.groups.some(group => !group.enabled && (group.activeRequests ?? 0) > 0)
  useEffect(() => {
    alive.current = true
    const generation = ++dataGeneration.current
    listRoutes().then(result => { if (alive.current && generation === dataGeneration.current) setData(result) }).catch(e => { if (alive.current && generation === dataGeneration.current) setError(e.message) }).finally(() => { if (alive.current && generation === dataGeneration.current) setLoading(false) })
    return () => { alive.current = false }
  }, [])

  useEffect(() => {
    if (!awaitingRequests || busy) return
    let cancelled = false, timer = 0
    async function poll() {
      const generation = ++dataGeneration.current
      try {
        const result = await listRoutes()
        if (!cancelled && alive.current && generation === dataGeneration.current) setData(result)
      } catch (reason) {
        if (!cancelled && alive.current && generation === dataGeneration.current) setError(reason instanceof Error ? reason.message : '刷新占用状态失败')
      } finally {
        if (!cancelled) timer = window.setTimeout(() => void poll(), 5000)
      }
    }
    timer = window.setTimeout(() => void poll(), 5000)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [awaitingRequests, busy])

  function resetPrices() {
    priceGeneration.current++
    setPrices([])
    setPriceLoading(false)
    setPriceError('')
  }

  async function loadPrices(kind: string, id: string) {
    const generation = ++priceGeneration.current
    setPrices([])
    setPriceError('')
    setPriceLoading(true)
    try {
      const result = await getModelPrices(kind, id)
      if (alive.current && generation === priceGeneration.current) setPrices(result.models)
    } catch (e) {
      if (alive.current && generation === priceGeneration.current) setPriceError(e instanceof Error ? e.message : '读取价格失败')
    } finally {
      if (alive.current && generation === priceGeneration.current) setPriceLoading(false)
    }
  }

  // 编辑草稿时由服务端只读计算有效能力（不保存、不访问上游）；只在事件处理中触发，过期响应丢弃。
  function previewDraft(next: ModelRoute | null, saved?: RouteCapabilities) {
    const generation = ++capGeneration.current
    if (!next || next.kind !== 'text' || !next.model || !next.members.length) { setDraftCaps({ loading: false, error: '' }); return }
    if (saved) { setDraftCaps({ caps: saved, loading: false, error: '' }); return }
    setDraftCaps({ loading: true, error: '' })
    previewRouteCapabilities(next)
      .then(caps => { if (alive.current && generation === capGeneration.current) setDraftCaps({ caps, loading: false, error: '' }) })
      .catch(e => { if (alive.current && generation === capGeneration.current) setDraftCaps({ loading: false, error: e instanceof Error ? e.message : '能力预览失败' }) })
  }

  async function refresh() {
    const generation = ++dataGeneration.current
    try { const result = await listRoutes(); if (alive.current && generation === dataGeneration.current) setData(result) }
    catch (e) { if (alive.current && generation === dataGeneration.current) setError(e instanceof Error ? e.message : '读取失败') }
    finally { if (alive.current && generation === dataGeneration.current) setLoading(false) }
  }

  function create(kind: ModelRoute['kind']) {
    setError('')
    setProviderId('')
    setOriginalModel('')
    resetPrices()
    setForm({ id: '', name: '', icon: defaultIcon(kind), kind, model: '', threshold: 5, enabled: true, revision: 0, members: [] })
    previewDraft(null)
  }

  function edit(group: ModelRoute) {
    setError('')
    setForm(structuredClone(group))
    setOriginalModel(group.model)
    previewDraft(group, data.textCapabilities?.[group.id])
    const id = initialRouteProvider(data, group)
    setProviderId(id)
    if (id) void loadPrices(group.kind, id)
    else resetPrices()
  }

  function chooseProvider(id: string) {
    if (!form || id === providerId) return
    const provider = data.providers.find(item => item.id === id && item.kind === form.kind)
    if (!provider || (form.id && !canChangeModel && !provider.models.includes(form.model))) return
    setProviderId(id)
    if (!form.id) { setForm({ ...form, model: '', members: [] }); previewDraft(null) }
    else if (canChangeModel && !provider.models.includes(form.model)) { setForm({ ...form, model: '', enabled: false }); previewDraft(null) }
    void loadPrices(form.kind, id)
  }

  function change(field: 'name' | 'kind' | 'icon', value: string) {
    if (field === 'kind' && form?.id) return
    if (field === 'kind') { setProviderId(''); resetPrices(); previewDraft(null) }
    setForm(group => group ? { ...group, [field]: value, ...(field === 'kind' ? { model: '', icon: defaultIcon(value), members: [] } : {}) } : group)
  }

  function chooseModel(model: string) {
    if (!form || !canChangeModel || model === form.model || !data.providers.some(provider => provider.id === providerId && provider.kind === form.kind && provider.models.includes(model))) return
    const next = { ...form, model, enabled: form.id ? false : form.enabled, members: [{ provider: providerId, priority: 10, failures: 0, blocked: false }] }
    setForm(next)
    previewDraft(next)
  }

  function threshold(value: string) { setForm(group => group ? { ...group, threshold: Number(value) } : group) }
  function enabled(value: boolean) { if (!modelChanged) setForm(group => group ? { ...group, enabled: value } : group) }
  function select(provider: string) {
    if (!form) return
    const next = { ...form, members: form.members.some(member => member.provider === provider) ? form.members.filter(member => member.provider !== provider) : [...form.members, { provider, priority: (form.members.length + 1) * 10, failures: 0, blocked: false }] }
    setForm(next)
    previewDraft(next)
  }
  function priority(provider: string, value: string) {
    if (!form) return
    const next = { ...form, members: form.members.map(member => member.provider === provider ? { ...member, priority: Number(value) } : member) }
    setForm(next)
    previewDraft(next)
  }
  function close() { resetPrices(); setProviderId(''); setOriginalModel(''); setForm(null); previewDraft(null) }

  function requestDelete(group: ModelRoute) {
    if (busy) return
    setDeleteError('')
    setDeleteTarget(structuredClone(group))
  }

  function cancelDelete() { if (!busy) { setDeleteTarget(null); setDeleteError('') } }

  async function confirmDelete() {
    if (!deleteTarget || busy) return
    const target = deleteTarget
    dataGeneration.current++
    setBusy(true); setDeleteError(''); setError('')
    try {
      await deleteRoute(target)
      if (!alive.current) return
      setData(current => ({ ...current, groups: current.groups.filter(group => group.id !== target.id) }))
      setDeleteTarget(null)
      await refresh()
    } catch (e) { if (alive.current) setDeleteError(e instanceof Error ? e.message : '删除失败') }
    finally { if (alive.current) setBusy(false) }
  }

  async function toggleEnabled(group: ModelRoute) {
    if (busy) return
    dataGeneration.current++
    setBusy(true); setError('')
    try {
      const updated = await saveRoute({ ...group, enabled: !group.enabled })
      if (!alive.current) return
      setData(current => ({ ...current, groups: current.groups.map(item => item.id === updated.id ? updated : item) }))
      await refresh()
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : '更新失败') }
    finally { if (alive.current) setBusy(false) }
  }

  async function save() {
    if (!form || busy) return
    if (modelChanged && (!canChangeModel || form.enabled)) {
      setError(changeBlockedReason || '更换型号时必须保持停用，保存后确认配置再启用。')
      return
    }
    dataGeneration.current++
    setBusy(true); setError('')
    try { await saveRoute(form); if (!alive.current) return; close(); await refresh() }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : '保存失败') }
    finally { if (alive.current) setBusy(false) }
  }

  async function restore(member: RouteMember) {
    if (!form?.id || busy) return
    dataGeneration.current++
    setBusy(true); setError('')
    try { await restoreRoute(form, member); if (!alive.current) return; close(); await refresh() }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : '恢复失败') }
    finally { if (alive.current) setBusy(false) }
  }

  const sourceProviders = data.providers.filter(provider => provider.kind === form?.kind && (canChangeModel || provider.models.includes(form.model)))
  const sourceProvider = sourceProviders.find(provider => provider.id === providerId)
  const models = routeModelOptions(data, form, sourceProvider, prices, priceLoading, !!priceError)
  const providers = data.providers.filter(provider => provider.kind === form?.kind && provider.models.includes(form?.model ?? ''))
  const members = form?.members.map(member => ({ ...member, name: data.providers.find(provider => provider.id === member.provider)?.name ?? member.provider })).sort((a, b) => a.priority - b.priority) ?? []
  return {
    icons, groups: data.groups.map(group => ({ ...group, activity: routeActivity(group), deleteBlocked: (group.activeRequests ?? 0) > 0, capabilities: group.kind === 'text' ? capabilityView(data.textCapabilities?.[group.id]) : undefined })), form,
    draftCapabilities: capabilityView(draftCaps.caps), draftCapabilitiesLoading: draftCaps.loading, draftCapabilitiesError: draftCaps.error,
    showDraftCapabilities: form?.kind === 'text' && !!form.model && form.members.length > 0, busy, error, loading, models, providers, members, sourceProviders, providerId, priceLoading, priceError, deleteTarget,
    canChangeModel, modelChanged, changeBlockedReason, awaitingRequests,
    formActivity: savedGroup ? routeActivity(savedGroup) : '',
    modelChangeNotice: '更换型号后分组保持停用，请确认服务商和参数后再启用。已有工作流保留原型号，重新生成前需重新选择模型并确认参数；历史结果不变。',
    deleteBody: deleteTarget ? `确定删除“${deleteTarget.name}”吗？删除后，该分组不再供用户选择，引用它的任务需要重新选择模型才能发起生成。已受理的生成任务会继续处理，已有工作流、使用记录和生成结果保留。${deleteError ? `\n删除失败：${deleteError}。请取消并刷新状态后重试。` : ''}` : '',
    modelPlaceholder: !providerId ? '请先选择服务商' : models.length ? '请选择该服务商的模型' : '该服务商暂无可用型号',
    create, edit, change, chooseProvider, chooseModel, threshold, enabled, select, priority,
    save: () => void save(), restore: (member: RouteMember) => void restore(member), refresh: () => { setError(''); void refresh() }, close,
    requestDelete, cancelDelete, confirmDelete: () => void confirmDelete(), toggleEnabled: (group: ModelRoute) => void toggleEnabled(group),
    retryPrices: () => { if (form && providerId) void loadPrices(form.kind, providerId) },
  }
}
