import type { ApiRun, ApiWorkflowDetail } from '../../../api/workflow'
import type { FlowNode, NodeRun } from './types'
import type { VideoRunView } from './videoRunsState'

export function videoRunSnapshots(detail: ApiWorkflowDetail): ApiRun[] {
  const last = detail.lastRun
  const runs = last?.videoNodeId && !detail.videoRuns?.some(run => run.id === last.id) ? [...(detail.videoRuns ?? []), last] : detail.videoRuns ?? []
  if (!last || last.videoNodeId || runs.some(run => run.id === last.id)) return runs
  const stamp = Date.parse(last.startedAt)
  return runs.filter(run => run.status === 'running' || Date.parse(run.startedAt) > stamp)
}

export function detailRunStates(detail: ApiWorkflowDetail) {
  const last = detail.lastRun
  if (!last) return {}
  const owner = last.videoNodeId ?? detail.videoRuns?.find(run => run.id === last.id)?.videoNodeId
  return owner ? Object.fromEntries(Object.entries(last.states).filter(([id, state]) => id === owner || !['queued', 'running'].includes(state.status))) : last.states
}

function resultDate(a: string, b: string) {
  const difference = Date.parse(a) - Date.parse(b)
  if (difference) return difference
  const fraction = (value: string) => (value.match(/\.(\d+)(?:Z|[+-]\d\d:\d\d)$/)?.[1] ?? '').padEnd(9, '0')
  return fraction(a).localeCompare(fraction(b))
}

export function singleVideoLastRun(detail: ApiWorkflowDetail) {
  const last = detail.lastRun
  return !!last && (!!last.videoNodeId || detail.videoRuns?.some(run => run.id === last.id) === true)
}

export function videoRunStates(base: Record<string, NodeRun>, runs: ReadonlyMap<string, VideoRunView>) {
  if (!runs.size) return base
  const next = { ...base }
  for (const [id, run] of runs) next[id] = run.state
  return next
}

// A late completion read only appends server results. Prompts, references,
// positions and another task's current result selection remain local.
export function mergeVideoResults(local: FlowNode[], remote: FlowNode[], ids: ReadonlySet<string>, selections: ReadonlyMap<string, string | undefined>) {
  const server = new Map(remote.filter(node => ids.has(node.id)).map(node => [node.id, node]))
  return local.map(node => {
    const saved = server.get(node.id)
    if (!saved || node.role !== 'video') return node
    const history = new Map((node.resultHistory ?? []).map(value => [value.id, value]))
    for (const value of saved.resultHistory ?? []) {
      const old = history.get(value.id)
      if (!old || old.state.snapshotTruncated && !value.state.snapshotTruncated) history.set(value.id, value)
    }
    const resultHistory = [...history.values()].sort((a, b) => resultDate(a.createdAt, b.createdAt))
    return { ...node, resultHistory, ...(selections.has(node.id) && node.resultCurrentId === selections.get(node.id) ? { resultCurrentId: saved.resultCurrentId } : {}) }
  })
}
