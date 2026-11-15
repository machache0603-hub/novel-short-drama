import type { ApiNodeRun, ApiRun, ApiRunUpdate, ApiWfNode, ApiWorkflowDetail } from '../api/workflow'
import { generationError, siteErrors } from './siteErrors'
import { imageErrorCode, imageErrorMessage } from './imageErrors'

function state(value: ApiNodeRun): ApiNodeRun { return { ...value, errorCode: imageErrorCode(value.error, value.errorCode), error: generationError(value.error) } }
function states(values: Record<string, ApiNodeRun> | null) {
  return values ? Object.fromEntries(Object.entries(values).map(([id, value]) => [id, state(value)])) : values
}
function run<T extends ApiRun | ApiRunUpdate>(value: T): T {
  const output = { ...value, states: states(value.states) }
  // 丢弃旧响应中的画布日志，任务状态和结果继续复用。
  Reflect.deleteProperty(output, 'logs')
  Reflect.deleteProperty(output, 'logOffset')
  return output
}
function node(value: ApiWfNode): ApiWfNode {
  const code = imageErrorCode(value.imageGeneration?.error, value.imageGeneration?.errorCode)
  const notice = imageErrorCode(value.imageGeneration?.notice, value.imageGeneration?.noticeCode)
  return { ...value, imageGeneration: value.imageGeneration ? { ...value.imageGeneration, errorCode: code, error: code ? imageErrorMessage(code) : '', noticeCode: notice, notice: notice ? imageErrorMessage(notice) : value.imageGeneration.notice } : value.imageGeneration,
    resultHistory: value.resultHistory?.map(item => ({ ...item, state: state(item.state) })) }
}
function detail(value: ApiWorkflowDetail): ApiWorkflowDetail {
  return { ...value, workflow: { ...value.workflow, nodes: value.workflow.nodes?.map(node) ?? value.workflow.nodes }, lastRun: value.lastRun ? run(value.lastRun) : value.lastRun }
}

// Only known response shapes are visited. Prompt/output strings, names, prices
// and arbitrary user JSON are not scanned or rewritten.
export function publicWorkflowResponse<T>(input: string, data: T): T
export function publicWorkflowResponse(input: string, data: unknown): unknown {
  if (!data || typeof data !== 'object' || !input.startsWith('/api/workflows')) return data
  const path = input.split('?')[0]
  let result: unknown = data
  if (path === '/api/workflows/example') {
    const value = data as { detail: ApiWorkflowDetail }; result = { ...value, detail: detail(value.detail) }
  } else if (/\/video-models(?:\/[^/]+)?$/.test(path)) {
    const clean = (value: { configError?: string }) => ({ ...value, configError: value.configError ? siteErrors.model : value.configError })
    result = 'list' in Object(data) ? { ...data, list: (data as { list: { configError?: string }[] }).list?.map(clean) } : clean(data as { configError?: string })
  } else if (/\/image-generation(?:\/(?:pause|resume))?$/.test(path) || /\/nodes\/[^/]+\/(?:results\/[^/]+|video-result)$/.test(path)) result = node(data as ApiWfNode)
  else if (/\/runs\/[^/]+\/outputs$/.test(path)) result = states(data as Record<string, ApiNodeRun>)
  else if (/\/(?:runs|history)\/[^/]+(?:\/updates)?$/.test(path)) result = run(data as ApiRun)
  else if (/\/history$/.test(path) && Array.isArray(data) && !input.includes('summary=1')) result = data.map(run)
  else if ('workflow' in Object(data)) result = detail(data as ApiWorkflowDetail)
  return result
}
