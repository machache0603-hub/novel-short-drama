import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  createVideoApiKey, listPublicVideoModels, listVideoApiKeys, revokeVideoApiKey,
  type PublicVideoModel, type VideoApiKey,
} from '../../../api/videoApi'
import { isAdminView } from '../../../utils/adminView'
import { apiExamples, errorMessage, keyRows, MAX_ACTIVE_KEYS, MEDIA_EXAMPLE, modelCapabilities } from './apiAccessView'

export function useApiAccess() {
  const readOnly = isAdminView()
  const [keys, setKeys] = useState<VideoApiKey[]>([])
  const [models, setModels] = useState<PublicVideoModel[]>([])
  const [keysLoaded, setKeysLoaded] = useState(false)
  const [loading, setLoading] = useState(!readOnly)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [modelError, setModelError] = useState('')
  const [notice, setNotice] = useState('')
  const [formError, setFormError] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [revealed, setRevealed] = useState<{ name: string; secret: string } | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<VideoApiKey | null>(null)
  const [copiedSecret, setCopiedSecret] = useState(false)
  const [copiedExample, setCopiedExample] = useState('')
  const [copyError, setCopyError] = useState('')
  const [modelId, setModelId] = useState('')
  const alive = useRef(true)
  const generation = useRef(0)
  const modalGeneration = useRef(0)
  const copyGeneration = useRef(0)

  useEffect(() => {
    alive.current = true
    if (readOnly) return () => { alive.current = false }
    const current = ++generation.current
    Promise.allSettled([listVideoApiKeys(), listPublicVideoModels()])
      .then(([nextKeys, nextModels]) => {
        if (!alive.current || current !== generation.current) return
        if (nextKeys.status === 'fulfilled') { setKeys(nextKeys.value); setKeysLoaded(true) }
        else setError(errorMessage(nextKeys.reason))
        if (nextModels.status === 'fulfilled') setModels(nextModels.value.data)
        else setModelError(errorMessage(nextModels.reason))
        setLoading(false)
      })
    return () => { alive.current = false }
  }, [readOnly])

  async function refresh() {
    if (busy || loading || readOnly || creating || revealed || revokeTarget) return
    const current = ++generation.current
    setLoading(true); setError(''); setModelError('')
    const [nextKeys, nextModels] = await Promise.allSettled([listVideoApiKeys(), listPublicVideoModels()])
    if (!alive.current || current !== generation.current) return
    if (nextKeys.status === 'fulfilled') { setKeys(nextKeys.value); setKeysLoaded(true) }
    else setError(errorMessage(nextKeys.reason))
    if (nextModels.status === 'fulfilled') setModels(nextModels.value.data)
    else setModelError(errorMessage(nextModels.reason))
    setLoading(false)
  }

  function closeModal() {
    if (busy) return
    modalGeneration.current++
    setCreating(false); setName(''); setRevealed(null); setRevokeTarget(null)
    setFormError(''); setCopiedSecret(false)
  }

  function openCreate() {
    if (readOnly || loading || busy || !keysLoaded || keys.filter(key => !key.revokedAt).length >= MAX_ACTIVE_KEYS) return
    modalGeneration.current++
    setCreating(true); setName(''); setFormError(''); setCopiedSecret(false)
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || loading || readOnly || !creating) return
    if (!name.trim()) { setFormError('请填写密钥名称，便于区分不同项目。'); return }
    setBusy(true); setFormError('')
    try {
      const result = await createVideoApiKey(name.trim())
      if (!alive.current) return
      setKeys(current => [result.key, ...current])
      modalGeneration.current++
      setCreating(false); setName(''); setCopiedSecret(false)
      setRevealed({ name: result.key.name, secret: result.secret })
    } catch (reason) {
      if (alive.current) setFormError(errorMessage(reason))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  async function revoke() {
    if (!revokeTarget || busy || loading || readOnly) return
    setBusy(true); setFormError('')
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
      if (alive.current && current === modalGeneration.current) setCopiedSecret(true)
    } catch {
      if (alive.current && current === modalGeneration.current) setFormError('无法访问剪贴板，请选中密钥后手动复制。')
    }
  }

  async function copyExample(id: string, content: string) {
    const current = ++copyGeneration.current
    setCopiedExample(''); setCopyError('')
    try {
      await navigator.clipboard.writeText(content)
      if (alive.current && current === copyGeneration.current) setCopiedExample(id)
    } catch {
      if (alive.current && current === copyGeneration.current) setCopyError('无法访问剪贴板，请选中示例手动复制。')
    }
  }

  const selectedModel = models.find(model => model.id === modelId) ?? models[0]
  const activeCount = keys.filter(key => !key.revokedAt).length
  return {
    readOnly, keys: keyRows(keys), models, selectedModel, capabilities: modelCapabilities(selectedModel),
    loading, busy, error, modelError, notice, creating, name, formError, revealed, revokeTarget,
    activeCount, maxKeys: MAX_ACTIVE_KEYS, canCreate: keysLoaded && !readOnly && !loading && !busy && activeCount < MAX_ACTIVE_KEYS,
    endpoint: `${window.location.origin}/v1`,
    examples: apiExamples(window.location.origin, selectedModel?.id ?? '替换为公开模型ID'),
    mediaExample: MEDIA_EXAMPLE, copiedExample, copiedSecret, copyError,
    refresh: () => void refresh(), openCreate, closeModal, setName,
    create: (event: FormEvent<HTMLFormElement>) => void create(event),
    requestRevoke: (key: VideoApiKey) => {
      if (readOnly || loading || busy || key.revokedAt) return
      modalGeneration.current++; setRevokeTarget(key); setFormError('')
    },
    confirmRevoke: () => void revoke(),
    copySecret: () => void copySecret(),
    copyExample: (id: string, content: string) => void copyExample(id, content),
    selectModel: (id: string) => { copyGeneration.current++; setModelId(id); setCopiedExample(''); setCopyError('') },
  }
}

export type ApiAccessController = ReturnType<typeof useApiAccess>
