import { fetchRunOutputs, getWorkflow } from '../../../api/workflow'
import { resultFromRun, type NodeResult } from './nodeResults'
import { imagePreviewUrl } from '../../../utils/mediaPreview'

const CACHE_SIZE = 64
const CACHE_LIFETIME = 5 * 60_000

/** Scoped to one mounted workflow, with source-state identity invalidating edited results. */
export function createNodeResultDetails(workflowId: string) {
  const cache = new Map<string, { result: NodeResult; at: number }>()
  const pending = new Map<string, Promise<NodeResult>>()
  const sources = new WeakMap<object, number>()
  let sourceVersion = 0
  let workflowRequest: ReturnType<typeof getWorkflow> | undefined

  function resultKey(item: NodeResult) {
    if (item.state && !sources.has(item.state)) sources.set(item.state, ++sourceVersion)
    return JSON.stringify([item.nodeId, item.id, item.runId, item.output, item.state && sources.get(item.state), item.state?.inputSnapshot, item.state?.videoSnapshot, item.state?.outputTruncated, item.state?.snapshotTruncated])
  }

  function read(item: NodeResult) {
    if (!item.truncated) return item
    const key = resultKey(item), entry = cache.get(key)
    if (!entry) return item
    if (Date.now() - entry.at > CACHE_LIFETIME) { cache.delete(key); return item }
    return entry.result
  }

  async function load(item: NodeResult): Promise<NodeResult> {
    const known = read(item)
    if (!known.truncated) return known
    const key = resultKey(item), current = pending.get(key)
    if (current) return current
    const promise = (async () => {
      // Adjacent versions share the same request instead of downloading the workflow again.
      workflowRequest ??= getWorkflow(workflowId, true).finally(() => { workflowRequest = undefined })
      const detail = await workflowRequest
      const stored = detail.workflow.nodes.find(node => node.id === item.nodeId)?.resultHistory?.find(result => result.id === item.id)
      const state = stored?.state ?? (item.runId ? (await fetchRunOutputs(workflowId, item.runId, [item.nodeId]))[item.nodeId] : undefined)
      if (!state || state.outputTruncated || state.snapshotTruncated) throw new Error('该版本的完整记录暂不可用')
      if ((item.state?.generationId && state.generationId !== item.state.generationId) || (item.assetId && state.outputAssetId !== item.assetId)) throw new Error('该版本的完整记录已不可用')
      const result = { ...resultFromRun(item.nodeId, item.runId ?? '', item.createdAt, state), id: item.id }
      cache.delete(key)
      cache.set(key, { result, at: Date.now() })
      while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
      return result
    })().finally(() => { pending.delete(key) })
    pending.set(key, promise)
    return promise
  }
  return { read, load }
}

/** Warm adjacent image previews only; media originals load on explicit playback/view. */
export function createResultMediaPreloader() {
  const images = new Map<string, HTMLImageElement>()
  return (items: NodeResult[], index: number) => {
    if (typeof Image === 'undefined') return
    for (const offset of [-1, 1]) {
      const item = items[(index + offset + items.length) % items.length]
      if (!item?.url || !item.mime?.startsWith('image/') || images.has(item.url)) continue
      const preview = imagePreviewUrl(item.url, item.assetId, 1024)
      if (!preview) continue
      const image = new Image()
      image.src = preview
      images.set(item.url, image)
      void image.decode().catch(() => { images.delete(item.url!) })
      while (images.size > 4) images.delete(images.keys().next().value!)
    }
  }
}
