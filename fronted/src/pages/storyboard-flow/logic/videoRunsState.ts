import type { ApiRun, ApiNodeRun } from '../../../api/workflow'
import type { TaskCardMessage } from './taskCardFeedback'
import { VideoSubmissionPendingError } from './videoSubmissionJournal'

export interface VideoRunView { id: string; nodeId: string; status: string; state: ApiNodeRun }
export interface VideoRunsSnapshot {
  runs: ReadonlyMap<string, VideoRunView>
  submitting: ReadonlySet<string>
  feedback: ReadonlyMap<string, TaskCardMessage>
}
interface Ticket { workflowId: string; epoch: number; revisions: Map<string, number> }
interface Pending { workflowId: string; epoch: number }
interface Entry { run: ApiRun; fingerprint: string }
export interface VideoRunsOptions {
  read: (workflowId: string, signal: AbortSignal, nodeIds: readonly string[]) => Promise<ApiRun[]>
  readRun: (workflowId: string, runId: string, signal: AbortSignal) => Promise<ApiRun>
  submit: (nodeId: string, current: () => boolean, retryRunId?: string) => Promise<string | undefined>
  complete: (workflowId: string, nodeId: string, runId: string) => void
  change: (snapshot: VideoRunsSnapshot) => void
  visible: () => boolean
}

const queued = (): ApiNodeRun => ({ status: 'queued', output: '', tokens: 0, durationMs: 0 })
export const emptyVideoRuns = (): VideoRunsSnapshot => ({ runs: new Map(), submitting: new Set(), feedback: new Map() })

// 各节点独立提交；草稿一致性由服务端版本及持久化受理编号保护。
// Status reads are multiplexed; adding B never cancels A's tracking.
export function createVideoRuns(options: VideoRunsOptions) {
  const entries = new Map<string, Entry>(), pending = new Map<string, Pending>()
  const feedback = new Map<string, TaskCardMessage>(), revisions = new Map<string, number>()
  let workflowId = '', epoch = 0, alive = false, batch = 0, dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let reading: { controller: AbortController; again: boolean } | undefined
  const revision = (id: string) => revisions.get(id) ?? 0
  const touch = (id: string) => revisions.set(id, revision(id) + 1)
  const current = (ticket: Pick<Ticket, 'workflowId' | 'epoch'>) => alive && workflowId === ticket.workflowId && epoch === ticket.epoch
  const capture = (): Ticket => ({ workflowId, epoch, revisions: new Map(revisions) })
  const running = () => [...entries.values()].some(entry => entry.run.status === 'running')
  function publish() {
    if (!alive) return
    if (batch) { dirty = true; return }
    const runs = new Map<string, VideoRunView>()
    for (const [nodeId, entry] of entries) runs.set(nodeId, { id: entry.run.id, nodeId, status: entry.run.status, state: entry.run.states[nodeId] })
    options.change({ runs, submitting: new Set(pending.keys()), feedback: new Map(feedback) })
  }
  function transact(action: () => void) {
    batch++
    try { action() } finally { batch--; if (!batch && dirty) { dirty = false; publish() } }
  }
  function apply(run: ApiRun) {
    const nodeId = run.videoNodeId, state = nodeId && run.states[nodeId]
    if (!nodeId || !run.id || !state) return
    const previous = entries.get(nodeId)
    const scoped = { ...run, states: { [nodeId]: state } }
    const fingerprint = JSON.stringify([run.id, run.status, run.startedAt, state])
    if (previous?.fingerprint === fingerprint) return
    entries.set(nodeId, { run: scoped, fingerprint }); touch(nodeId); publish()
    if (previous?.run.id === run.id && previous.run.status === 'running' && run.status !== 'running') {
      options.complete(workflowId, nodeId, run.id)
    }
  }
  function reconcile(runs: ApiRun[], ticket = capture(), requestRead = true) {
    if (!current(ticket)) return
    const accepted = new Set(runs.flatMap(run => run.videoNodeId && revision(run.videoNodeId) === (ticket.revisions.get(run.videoNodeId) ?? 0) ? [run.videoNodeId] : []))
    transact(() => {
      for (const run of runs) if (run.videoNodeId && accepted.has(run.videoNodeId)) apply(run)
    })
    if (requestRead) wake()
  }
  async function tick() {
    if (!alive || !workflowId || reading || !running() || !options.visible()) return
    const ticket = capture(), attempt = { controller: new AbortController(), again: false }
    reading = attempt
    try {
      const ids = [...entries].flatMap(([id, entry]) => entry.run.status === 'running' ? [id] : [])
      if (!ids.length) return
      const wanted = new Set(ids)
      const runs = (await options.read(ticket.workflowId, attempt.controller.signal, ids)).filter(run => !!run.videoNodeId && wanted.has(run.videoNodeId))
      if (!current(ticket) || attempt.controller.signal.aborted) return
      // Legacy jobs need no migration. If a completed old run has fallen out of
      // the short history projection, read its original ID, never resubmit it.
      const missing = [...entries.entries()].filter(([id, entry]) => entry.run.status === 'running' && !runs.some(run => run.videoNodeId === id)).slice(0, 4)
      const fallback = await Promise.allSettled(missing.map(async ([id, entry]) => {
        const run = await options.readRun(ticket.workflowId, entry.run.id, attempt.controller.signal)
        return run.id === entry.run.id ? { ...run, videoNodeId: id } : undefined
      }))
      if (!current(ticket) || attempt.controller.signal.aborted) return
      for (const result of fallback) if (result.status === 'fulfilled' && result.value) runs.push(result.value)
      reconcile(runs, ticket, false)
    } catch {
      // Keep each original ID and state across transport errors.
    } finally {
      if (reading === attempt) {
        reading = undefined
        if (current(ticket) && running() && options.visible()) timer = setTimeout(() => void tick(), attempt.again ? 0 : 900)
      }
    }
  }
  function wake(nodeId?: string) {
    if (nodeId) touch(nodeId)
    clearTimeout(timer)
    if (reading) { reading.again = true; return }
    if (alive && running() && options.visible()) void tick()
  }
  function watch(nodeId: string, runId: string, force = false) {
    if (!alive || !workflowId || !nodeId || !runId) return
    const old = entries.get(nodeId)
    if (old?.run.id === runId) { feedback.delete(nodeId); publish(); wake(); return }
    if (!force && (old?.run.status === 'running' || pending.has(nodeId))) return
    feedback.delete(nodeId)
    apply({ id: runId, videoNodeId: nodeId, status: 'running', startedAt: '', states: { [nodeId]: queued() } })
    wake()
  }
  function submit(nodeId: string, retryRunId?: string) {
    if (!alive || !workflowId || pending.has(nodeId) || entries.get(nodeId)?.run.status === 'running') return false
    const request: Pending = { workflowId, epoch }
    const valid = () => current(request) && pending.get(nodeId) === request
    pending.set(nodeId, request); touch(nodeId)
    feedback.set(nodeId, { label: '正在提交', message: '正在保存提示词并提交此任务。' }); publish()
    const work = async () => {
      if (!valid()) return
      try {
        const id = await options.submit(nodeId, valid, retryRunId)
        if (valid() && id) { watch(nodeId, id, true); feedback.delete(nodeId) }
      } catch (error) {
        if (valid()) feedback.set(nodeId, { label: error instanceof VideoSubmissionPendingError ? '提交待核对' : '提交失败', message: error instanceof Error ? error.message : '启动运行失败', tone: error instanceof VideoSubmissionPendingError ? 'paused' : 'error' })
      } finally {
        if (valid()) {
          pending.delete(nodeId); touch(nodeId)
          if (feedback.get(nodeId)?.label === '正在提交') feedback.delete(nodeId)
          publish()
        }
      }
    }
    void work()
    return true
  }
  function reset(nextWorkflow = '') {
    epoch++; workflowId = nextWorkflow
    clearTimeout(timer); reading?.controller.abort(); reading = undefined
    entries.clear(); pending.clear(); feedback.clear(); revisions.clear(); publish()
  }
  return { submit, watch, reconcile, capture, wake, reset, matches: current,
    report: (nodeId: string, message: TaskCardMessage) => { if (alive && workflowId) { feedback.set(nodeId, message); publish() } },
    get: (id: string) => entries.get(id)?.run,
    submitting: (id?: string) => id ? pending.has(id) : pending.size > 0,
    isCurrent: (id: string) => alive && workflowId === id,
    activate: () => { alive = true },
    dispose: () => { alive = false; reset() },
  }
}
