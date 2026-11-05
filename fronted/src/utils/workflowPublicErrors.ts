import type { ApiLogEntry, ApiNodeRun, ApiRun, ApiRunUpdate, ApiWfNode, ApiWorkflowDetail } from '../api/workflow'
import { generationError, siteErrors } from './siteErrors'

function state(value: ApiNodeRun): ApiNodeRun { return { ...value, error: generationError(value.error) } }
function states(values: Record<string, ApiNodeRun> | null) {
  return values ? Object.fromEntries(Object.entries(values).map(([id, value]) => [id, state(value)])) : values
}
function log(value: ApiLogEntry): ApiLogEntry {
  if (['error', 'warn', 'warning'].includes(value.level)) return { ...value, message: generationError(value.message) }
  return value.message.includes('接入 ') ? { ...value, message: '本站任务开始执行。' } : value
}
function run<T extends ApiRun | ApiRunUpdate>(value: T): T {
  return { ...value, states: states(value.states), logs: value.logs?.map(log) ?? value.logs }
}
function node(value: ApiWfNode): ApiWfNode {
  return { ...value, imageGeneration: value.imageGeneration ? { ...value.imageGeneration, error: generationError(value.imageGeneration.error), notice: value.imageGeneration.notice ? '本站正在处理此任务，请稍后查看状态。' : value.imageGeneration.notice } : value.imageGeneration,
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
  } else if (/\/image-generation(?:\/(?:pause|resume))?$/.test(path)) result = node(data as ApiWfNode)
  else if (/\/runs\/[^/]+\/outputs$/.test(path)) result = states(data as Record<string, ApiNodeRun>)
  else if (/\/(?:runs|history)\/[^/]+(?:\/updates)?$/.test(path)) result = run(data as ApiRun)
  else if (/\/history$/.test(path) && Array.isArray(data) && !input.includes('summary=1')) result = data.map(run)
  else if ('workflow' in Object(data)) result = detail(data as ApiWorkflowDetail)
  return result
}
