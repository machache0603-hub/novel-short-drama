import type { FlowNode } from './types'

export type RunActivityNode = Pick<FlowNode, 'id' | 'title' | 'role' | 'imageGeneration'>
type RunActivity = { status: string; states?: Record<string, { status: string }> }

const deliveryPhases = new Set(['downloading', 'saving', 'publishing'])
export function imageRunActive(node: RunActivityNode) {
  const state = node.imageGeneration
  return state?.status === 'running' && (!state.paused || deliveryPhases.has(state.phase ?? ''))
}

// Mirror the server's canvas reservation. A drained paused image outside the
// execution scope must not disable an unrelated video or text task.
export function runActivityReason(nodes: readonly RunActivityNode[], run?: RunActivity, scope?: ReadonlySet<string>): string {
  if (run?.status === 'running') {
    const current = nodes.find(node => run.states?.[node.id]?.status === 'running')
      ?? nodes.find(node => run.states?.[node.id]?.status === 'queued')
    return current ? `任务「${current.title || '未命名任务'}」正在运行，完成后可继续生成。` : '当前画布还有任务正在运行，完成后可继续生成。'
  }
  const image = nodes.find(imageRunActive)
  if (image) return `图片任务「${image.title || '图片'}」正在处理，完成后可继续生成。`
  const paused = nodes.find(node => scope?.has(node.id) && node.imageGeneration?.status === 'running')
  return paused ? `图片任务「${paused.title || '图片'}」已暂停，请先处理该任务再运行此分支。` : ''
}
