import { useEffect, useRef, useState } from 'react'
import { listImageModels, listModels, listVideoModels } from '../../../api/workflow'
import { useStableEvent } from './useStableEvent'
import { TASK_DEFAULT_CATALOG_TTL, TASK_DEFAULT_LOAD_TIMEOUT, type CatalogKind, type TaskDefaultCatalogCache } from './taskDefaultLoading'

const KINDS: CatalogKind[] = ['text', 'image', 'video']

export function useTaskDefaultCatalog(initial: TaskDefaultCatalogCache, onLoaded: (cache: TaskDefaultCatalogCache) => void) {
  const [cache, setCache] = useState(initial)
  const [pending, setPending] = useState<Partial<Record<CatalogKind, boolean>>>({})
  const [errors, setErrors] = useState<Partial<Record<CatalogKind, string>>>({})
  const requests = useRef(new Map<CatalogKind, AbortController>())
  const loaded = useStableEvent(onLoaded)
  const load = useStableEvent(async (kind: CatalogKind, force = false) => {
    if (requests.current.has(kind) && !force) return
    const saved = cache[kind]
    if (!force && saved && Date.now() - saved.loadedAt < TASK_DEFAULT_CATALOG_TTL) return
    requests.current.get(kind)?.abort()
    const controller = new AbortController()
    requests.current.set(kind, controller)
    const timer = window.setTimeout(() => controller.abort(), TASK_DEFAULT_LOAD_TIMEOUT)
    setPending(previous => ({ ...previous, [kind]: true }))
    setErrors(previous => ({ ...previous, [kind]: '' }))
    try {
      const signal = controller.signal
      const entry: TaskDefaultCatalogCache = kind === 'image'
        ? { image: { items: (await listImageModels(signal)).list, loadedAt: Date.now() } }
        : kind === 'video'
          ? { video: { items: (await listVideoModels(signal)).list.filter(model => model.protocol !== 'mock'), loadedAt: Date.now() } }
          : { text: { items: await listModels(signal), loadedAt: Date.now() } }
      if (requests.current.get(kind) !== controller) return
      setCache(previous => ({ ...previous, ...entry })); loaded(entry)
    } catch {
      if (requests.current.get(kind) === controller) setErrors(previous => ({ ...previous, [kind]: controller.signal.aborted ? '模型列表加载超时，请重试。' : '模型列表暂时无法加载，请重试。' }))
    } finally {
      window.clearTimeout(timer)
      if (requests.current.get(kind) === controller) { requests.current.delete(kind); setPending(previous => ({ ...previous, [kind]: false })) }
    }
  })
  useEffect(() => {
    let active = true
    const activeRequests = requests.current
    void Promise.resolve().then(() => { if (active) KINDS.forEach(kind => void load(kind)) })
    return () => { active = false; activeRequests.forEach(controller => controller.abort()); activeRequests.clear() }
  }, [load])
  return {
    catalog: { text: cache.text?.items ?? [], image: cache.image?.items ?? [], video: cache.video?.items ?? [] },
    ready: { text: !!cache.text, image: !!cache.image, video: !!cache.video }, pending, errors,
    retry: (kind: CatalogKind) => void load(kind, true), reload: () => KINDS.forEach(kind => void load(kind, true)),
  }
}
