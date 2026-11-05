import { useEffect, useRef, useState, type FormEvent } from 'react'
import { fetchAdminUsers, type AdminUser } from '../../../../api/admin'
import {
  createVideoApiKey, listVideoApiKeys, listVideoApiModels, revokeVideoApiKey,
  saveVideoApiModel, syncVideoApiModels,
  type VideoApiKey, type VideoApiModel, type VideoApiModelInput, type VideoApiModels, type VideoApiRoute,
} from '../../../../api/videoApi'
import { capabilityRows, errorMessage, keyRows, modelRows, quickStart } from './videoApiView'

interface MappingDraft extends VideoApiModelInput { editing: boolean }
interface KeyDraft { name: string; userId: string }
const emptyModels: VideoApiModels = { models: [], routes: [] }

export function useVideoApi() {
  const [data, setData] = useState<VideoApiModels>(emptyModels)
  const [keys, setKeys] = useState<VideoApiKey[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [formError, setFormError] = useState('')
  const [mapping, setMapping] = useState<MappingDraft | null>(null)
  const [upstreamTarget, setUpstreamTarget] = useState<VideoApiRoute | null>(null)
  const [keyDraft, setKeyDraft] = useState<KeyDraft | null>(null)
  const [revealed, setRevealed] = useState<{ name: string; secret: string } | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<VideoApiKey | null>(null)
  const [users, setUsers] = useState<AdminUser[]>([])
  const [userQuery, setUserQuery] = useState('')
  const [userLoading, setUserLoading] = useState(false)
  const [userError, setUserError] = useState('')
  const [userTotal, setUserTotal] = useState(0)
  const [copied, setCopied] = useState(false)
  const alive = useRef(true)
  const generation = useRef(0)
  const userGeneration = useRef(0)
  const modalGeneration = useRef(0)

  useEffect(() => {
    alive.current = true
    const current = ++generation.current
    Promise.all([listVideoApiModels(), listVideoApiKeys()])
      .then(([models, nextKeys]) => {
        if (!alive.current || current !== generation.current) return
        setData(models)
        setKeys(nextKeys)
      })
      .catch((reason: unknown) => {
        if (alive.current && current === generation.current) setError(errorMessage(reason))
      })
      .finally(() => {
        if (alive.current && current === generation.current) setLoading(false)
      })
    return () => {
      alive.current = false
    }
  }, [])

  async function refresh() {
    if (busy || loading || mapping || upstreamTarget || keyDraft || revealed || revokeTarget) return
    const current = ++generation.current
    setLoading(true)
    setError('')
    try {
      const [models, nextKeys] = await Promise.all([listVideoApiModels(), listVideoApiKeys()])
      if (!alive.current || current !== generation.current) return
      setData(models)
      setKeys(nextKeys)
    } catch (reason) {
      if (alive.current && current === generation.current) setError(errorMessage(reason))
    } finally {
      if (alive.current && current === generation.current) setLoading(false)
    }
  }

  async function sync() {
    if (busy || loading) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const models = await syncVideoApiModels()
      if (!alive.current) return
      const added = models.models.filter(model => !data.models.some(existing => existing.id === model.id)).length
      setData(models)
      setNotice(added ? `已添加 ${added} 个模型映射，已有映射保持不变。` : '同步完成，没有新的 Seedance 分组。已有映射保持不变。')
    } catch (reason) {
      if (alive.current) setError(errorMessage(reason))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  function closeModal() {
    if (busy) return
    userGeneration.current++
    modalGeneration.current++
    setMapping(null)
    setUpstreamTarget(null)
    setKeyDraft(null)
    setRevealed(null)
    setFormError('')
    setCopied(false)
  }

  function editMapping(model?: VideoApiModel) {
    if (busy || loading) return
    modalGeneration.current++
    setFormError('')
    setMapping(model
      ? { ...model, editing: true }
      : { id: '', name: '', routeRef: '', enabled: true, editing: false })
  }

  function changeMapping(field: 'id' | 'name' | 'routeRef', value: string) {
    setMapping(current => current ? { ...current, [field]: value } : null)
    setFormError('')
  }

  async function saveMapping(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!mapping || busy || loading) return
    if (!mapping.id.trim() || !mapping.name.trim() || !mapping.routeRef) {
      setFormError('请填写固定模型 ID、展示名称并选择分组。')
      return
    }
    setBusy(true)
    setFormError('')
    try {
      const model = await saveVideoApiModel({
        id: mapping.id.trim(), name: mapping.name.trim(), routeRef: mapping.routeRef, enabled: mapping.enabled,
      }, mapping.editing)
      if (!alive.current) return
      setData(current => ({
        ...current,
        models: mapping.editing ? current.models.map(item => item.id === model.id ? model : item) : [...current.models, model],
      }))
      setMapping(null)
      setNotice(`模型映射 ${model.id} 已保存。`)
    } catch (reason) {
      if (alive.current) setFormError(errorMessage(reason))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  async function toggleModel(model: VideoApiModel) {
    if (busy || loading) return
    setBusy(true)
    setError('')
    try {
      const updated = await saveVideoApiModel({ ...model, enabled: !model.enabled }, true)
      if (!alive.current) return
      setData(current => ({ ...current, models: current.models.map(item => item.id === updated.id ? updated : item) }))
      setNotice(`${updated.id} 已${updated.enabled ? '启用' : '停用'}。`)
    } catch (reason) {
      if (alive.current) setError(errorMessage(reason))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  async function searchUsers(query: string) {
    const current = ++userGeneration.current
    setUserLoading(true)
    setUserError('')
    try {
      const page = await fetchAdminUsers({ query: query.trim(), status: 'active', page: 1, pageSize: 50 })
      if (!alive.current || current !== userGeneration.current) return
      setUsers(page.list)
      setUserTotal(page.total)
    } catch (reason) {
      if (alive.current && current === userGeneration.current) setUserError(errorMessage(reason))
    } finally {
      if (alive.current && current === userGeneration.current) setUserLoading(false)
    }
  }

  function openKeyForm() {
    modalGeneration.current++
    setKeyDraft({ name: '', userId: '' })
    setUserQuery('')
    setUsers([])
    setFormError('')
    void searchUsers('')
  }

  async function saveKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!keyDraft || busy) return
    const userId = Number(keyDraft.userId)
    if (!keyDraft.name.trim() || !Number.isSafeInteger(userId) || userId <= 0) {
      setFormError('请填写密钥名称并选择所属用户。')
      return
    }
    setBusy(true)
    setFormError('')
    try {
      const result = await createVideoApiKey(keyDraft.name.trim(), userId)
      if (!alive.current) return
      setKeys(current => [result.key, ...current])
      setKeyDraft(null)
      modalGeneration.current++
      setCopied(false)
      setRevealed({ name: result.key.name, secret: result.secret })
    } catch (reason) {
      if (alive.current) setFormError(errorMessage(reason))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  async function revoke() {
    if (!revokeTarget || busy) return
    setBusy(true)
    setFormError('')
    try {
      const updated = await revokeVideoApiKey(revokeTarget.id)
      if (!alive.current) return
      setKeys(current => current.map(key => key.id === updated.id ? updated : key))
      setRevokeTarget(null)
      setNotice(`密钥“${updated.name}”已撤销。`)
    } catch (reason) {
      if (alive.current) setFormError(errorMessage(reason))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  async function copySecret() {
    if (!revealed) return
    const current = modalGeneration.current
    setFormError('')
    try {
      await navigator.clipboard.writeText(revealed.secret)
      if (alive.current && current === modalGeneration.current) setCopied(true)
    } catch {
      if (alive.current && current === modalGeneration.current) setFormError('无法访问剪贴板，请选中密钥后手动复制。')
    }
  }

  const route = data.routes.find(item => item.ref === mapping?.routeRef)
  const exampleModel = data.models.find(model => model.enabled && data.routes.some(route => route.ref === model.routeRef))?.id ?? 'seedance-2.0'
  return {
    models: modelRows(data), keys: keyRows(keys), routes: data.routes, loading, busy, error, notice, formError,
    mapping, keyDraft, revealed, copied, revokeTarget, upstreamTarget, selectedRoute: route,
    users, userQuery, userLoading, userError, userTotal,
    selectedUser: users.find(user => String(user.id) === keyDraft?.userId),
    capabilities: capabilityRows(route),
    mappingUnavailable: !!mapping?.routeRef && !route,
    activeCount: keys.filter(key => !key.revokedAt).length,
    endpoint: `${window.location.origin}/v1`,
    sample: quickStart(window.location.origin, exampleModel),
    refresh: () => void refresh(), sync: () => void sync(),
    editMapping, changeMapping, closeModal,
    openUpstream: (model: VideoApiModel) => {
      if (busy || loading) return
      const selected = data.routes.find(route => route.ref === model.routeRef)
      if (selected) setUpstreamTarget(selected)
    },
    setMappingEnabled: (enabled: boolean) => setMapping(current => current ? { ...current, enabled } : null),
    saveMapping: (event: FormEvent<HTMLFormElement>) => void saveMapping(event),
    toggleModel: (model: VideoApiModel) => void toggleModel(model),
    openKeyForm,
    changeKey: (field: keyof KeyDraft, value: string) => setKeyDraft(current => current ? { ...current, [field]: value } : null),
    saveKey: (event: FormEvent<HTMLFormElement>) => void saveKey(event),
    setUserQuery,
    searchUsers: () => { setKeyDraft(current => current ? { ...current, userId: '' } : null); void searchUsers(userQuery) },
    copySecret: () => void copySecret(),
    requestRevoke: (key: VideoApiKey) => { setFormError(''); setRevokeTarget(key) },
    cancelRevoke: () => { if (!busy) { setRevokeTarget(null); setFormError('') } },
    confirmRevoke: () => void revoke(),
    revokeBody: revokeTarget ? `撤销“${revokeTarget.name}”（用户 #${revokeTarget.userId}）后，该密钥将无法继续调用 API，且不能恢复。${formError ? `\n${formError}` : ''}` : '',
  }
}

export type VideoApiController = ReturnType<typeof useVideoApi>
