import { ApiError } from './http'
import { getWorkflow, type ApiWorkflowDetail } from './workflow'
import { adminViewAPIPath, isAdminView } from '../utils/adminView'
import { apiErrorMessage } from '../utils/siteErrors'
import { publicWorkflowResponse } from '../utils/workflowPublicErrors'
import { normalizeWorkflowDetail } from '../utils/workflowDetail'
import { canvasCacheEpoch, deleteCanvasSnapshot, readCanvasSnapshot, storeCanvasSnapshot } from '../utils/canvasSnapshotCache'

// 缓存只在服务器确认 304 后使用；离线、权限失效或切号不显示旧画布。
export async function getCanvasSnapshot(id: string, owner?: number, signal?: AbortSignal): Promise<ApiWorkflowDetail> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, 30_000)
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) controller.abort()
  try { return await readSnapshot(id, owner, controller.signal) }
  catch (error) {
    if (timedOut) throw new Error('画布加载超时，请重试', { cause: error })
    throw error
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
}

async function readSnapshot(id: string, owner: number | undefined, signal: AbortSignal): Promise<ApiWorkflowDetail> {
  const cacheOwner = !isAdminView() && owner && Number.isSafeInteger(owner) ? owner : undefined
  const epoch = cacheOwner ? canvasCacheEpoch(cacheOwner) : 0
  const assertCurrent = () => {
    signal.throwIfAborted()
    if (cacheOwner && canvasCacheEpoch(cacheOwner) !== epoch) throw new Error('账号已变化，请重新打开画布')
  }
  const known = cacheOwner ? await readCanvasSnapshot(cacheOwner, id) : undefined
  assertCurrent()
  const path = `/api/workflows/${encodeURIComponent(id)}/canvas`
  const response = await fetch(adminViewAPIPath(path), { credentials: 'include', cache: 'no-store', signal, headers: known ? { 'If-None-Match': known.etag } : {} })
  assertCurrent()
  if (response.status === 304 && known) return normalizeWorkflowDetail(known.detail)
  // 回滚到旧后端时仍可打开；实际删除/无权访问仍由原接口鉴权拒绝。
  if (response.status === 404 && response.headers.get('Content-Type')?.includes('text/plain')) return getWorkflow(id, false, signal)
  const body = await response.json() as { code: number; message?: string; data: ApiWorkflowDetail }
  assertCurrent()
  if (!response.ok || body.code !== 0) {
    if (cacheOwner && [401,403,404].includes(response.status)) void deleteCanvasSnapshot(cacheOwner,id)
    throw new ApiError(body.code, response.status, apiErrorMessage(body.code, body.message || '画布加载失败，请重试'))
  }
  const detail = normalizeWorkflowDetail(publicWorkflowResponse(path, body.data))
  if (detail.workflow.id !== id) throw new Error('画布响应不匹配，请重试')
  if (cacheOwner && canvasCacheEpoch(cacheOwner) === epoch && !signal?.aborted) void storeCanvasSnapshot(cacheOwner,id,response.headers.get('ETag') || '', detail,epoch).catch(() => {})
  return detail
}
