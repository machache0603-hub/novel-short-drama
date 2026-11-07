import { fetchNodeResult, fetchRunOutputs, getWorkflow, type ApiNodeRun } from '../../../api/workflow'
import { ApiError } from '../../../api/http'
import { resultFromRun, type NodeResult } from './nodeResults'
import { imagePreviewUrl } from '../../../utils/mediaPreview'

const CACHE_SIZE = 64
const CACHE_LIFETIME = 5 * 60_000
const REQUEST_TIMEOUT = 20_000

async function readWithDeadline<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT)
  try { return await read(controller.signal) }
  catch (error) {
    if (controller.signal.aborted) throw new Error('读取版本超时，请重试', { cause: error })
    throw error
  } finally { clearTimeout(timer) }
}

function matchesResult(item: NodeResult, state: ApiNodeRun) {
  return (!item.state?.generationId || state.generationId === item.state.generationId)
    && (!item.assetId || state.outputAssetId === item.assetId)
}

/** Scoped to one mounted workflow, with source-state identity invalidating edited results. */
export function createNodeResultDetails(workflowId: string) {
  const cache = new Map<string, { result: NodeResult; at: number }>()
  const pending = new Map<string, Promise<NodeResult>>()
  const sources = new WeakMap<object, number>()
  let sourceVersion = 0
  let workflowRequest: ReturnType<typeof getWorkflow> | undefined

  function resultKey(item: NodeResult) {
    if (item.state && !sources.has(item.state)) sources.set(item.state, ++sourceVersion)
    return JSON.stringify([item.nodeId, item.id, item.runId, item.output, item.assetId, item.imageVersion?.snapshotTruncated, item.state && sources.get(item.state), item.state?.inputSnapshot, item.state?.videoSnapshot, item.state?.outputTruncated, item.state?.snapshotTruncated])
  }

  function read(item: NodeResult) {
    if (!item.truncated) return item
    const key = resultKey(item), entry = cache.get(key)
    if (!entry) return item
    if (Date.now() - entry.at > CACHE_LIFETIME) { cache.delete(key); return item }
    return entry.result
  }

  async function readState(item: NodeResult) {
    try {
      const stored = await readWithDeadline(signal => fetchNodeResult(workflowId,item.nodeId,item.id,signal))
      return stored.resultHistory?.find(result => result.id === item.id)?.state
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }
    // 视频快照不可编辑，只读取目标节点的运行输出，避免下载整张画布的正文。
    // 文字结果可能在运行后被修改，仍需优先读取节点保存的历史。
    const video = item.mime?.startsWith('video/') || !!item.state?.videoSnapshot
    if (video && item.runId && (item.assetId || item.state?.generationId)) {
      try {
        const state = (await readWithDeadline(signal => fetchRunOutputs(workflowId, item.runId!, [item.nodeId], signal)))[item.nodeId]
        if (state && !state.outputTruncated && !state.snapshotTruncated && matchesResult(item, state)) return state
      } catch (error) {
        // 旧运行过期时，完整版本可能仍保存在节点历史中。
        // 网络和鉴权失败不再触发一次更大的画布请求。
        if (!(error instanceof ApiError && error.status === 404)) throw error
      }
    }
    workflowRequest ??= readWithDeadline(signal => getWorkflow(workflowId, true, signal)).finally(() => { workflowRequest = undefined })
    const detail = await workflowRequest
    const stored = detail.workflow.nodes.find(node => node.id === item.nodeId)?.resultHistory?.find(result => result.id === item.id)
    if (stored || video) return stored?.state
    return item.runId ? (await readWithDeadline(signal => fetchRunOutputs(workflowId, item.runId!, [item.nodeId], signal)))[item.nodeId] : undefined
  }

  async function load(item: NodeResult): Promise<NodeResult> {
    const known = read(item)
    if (!known.truncated) return known
    const key = resultKey(item), current = pending.get(key)
    if (current) return current
    const promise = (async () => {
      if (item.imageVersion) {
        const stored = await readWithDeadline(signal => fetchNodeResult(workflowId,item.nodeId,item.id,signal))
        const full = stored.imageHistory?.find(version => version.id === item.id && version.attachment.assetId === item.assetId)
        if (!full || full.snapshotTruncated) throw new Error('该版本的完整记录暂不可用')
        const result: NodeResult = { ...item, imageVersion: { ...full, prompt: full.prompt ?? '' }, prompt: full.prompt ?? '', model: full.model, params: full.params, references: full.references?.map(ref => ref.name), truncated: false }
        remember(key,result)
        return result
      }
      const state = await readState(item)
      if (!state || state.outputTruncated || state.snapshotTruncated) throw new Error('该版本的完整记录暂不可用')
      if (!matchesResult(item, state)) throw new Error('该版本的完整记录已不可用')
      const result = { ...resultFromRun(item.nodeId, item.runId ?? '', item.createdAt, state), id: item.id }
      remember(key,result)
      return result
    })().finally(() => { pending.delete(key) })
    pending.set(key, promise)
    return promise
  }
  function remember(key: string, result: NodeResult) {
    cache.delete(key);cache.set(key,{result,at:Date.now()})
    while(cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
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
