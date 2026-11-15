import type { ApiImageState } from '../../../api/workflow'

type Fetch = (workflowId: string, nodeIds: readonly string[], signal: AbortSignal) => Promise<ApiImageState[]>
interface Waiter { resolve: (state: ApiImageState | undefined) => void; reject: (error: unknown) => void }
interface Batch { workflowId: string; waiters: Map<string, Waiter[]>; timer: ReturnType<typeof setTimeout> }

// 同一时刻多个图片块的状态查询合并为一次（再由 API 按 256 个/6000 字节、最多四路切分）。
// 只查询正在跟踪的节点，取消画布时中止在途请求；不回退整张画布读取。
export function createImageStateReader(fetchStates: Fetch, delay = 25) {
  let batch: Batch | undefined
  const controllers = new Set<AbortController>()
  function flush(current: Batch) {
    if (batch === current) batch = undefined
    clearTimeout(current.timer)
    const controller = new AbortController()
    controllers.add(controller)
    const ids = [...current.waiters.keys()]
    fetchStates(current.workflowId, ids, controller.signal).then(states => {
      const byId = new Map(states.map(state => [state.nodeId, state]))
      for (const [id, waiters] of current.waiters) for (const waiter of waiters) waiter.resolve(byId.get(id))
    }, error => {
      for (const waiters of current.waiters.values()) for (const waiter of waiters) waiter.reject(error)
    }).finally(() => controllers.delete(controller))
  }
  return {
    read(workflowId: string, nodeId: string): Promise<ApiImageState | undefined> {
      if (batch && batch.workflowId !== workflowId) flush(batch)
      if (!batch) {
        const next: Batch = { workflowId, waiters: new Map(), timer: setTimeout(() => flush(next), delay) }
        batch = next
      }
      const current = batch
      return new Promise((resolve, reject) => {
        const waiters = current.waiters.get(nodeId) ?? []
        waiters.push({ resolve, reject }); current.waiters.set(nodeId, waiters)
      })
    },
    cancel() {
      if (batch) { clearTimeout(batch.timer); for (const waiters of batch.waiters.values()) for (const waiter of waiters) waiter.resolve(undefined); batch = undefined }
      for (const controller of controllers) controller.abort()
      controllers.clear()
    },
  }
}
