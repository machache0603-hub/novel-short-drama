import type { FlowNode } from './types'
import { canvasVideoPaused } from './videoExecutionAdapters'

export type RunActivityNode = Pick<FlowNode, 'id' | 'title' | 'role' | 'imageGeneration'>
type RunActivity = { status: string; states?: Record<string, { status: string; videoProgress?: { phase: string } }> }

export function nodeRunActive(nodeId: string, run: RunActivity): boolean {
  const status = run.states?.[nodeId]?.status
  return run.status === 'running' && (status === 'queued' || status === 'running')
}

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
    if (current && run.states?.[current.id]?.videoProgress?.phase.startsWith('browser_')) return `任务「${current.title || '未命名任务'}」已暂停，请结束本次任务后重新发送，或在浏览器扩展中继续检查。`
    if (current && canvasVideoPaused(run.states?.[current.id]?.videoProgress?.phase)) return `任务「${current.title || '未命名任务'}」需要处理，请在 EXE 辅助程序或 Chrome 桥接页面核对，再继续原任务或结束等待。`
    return current ? `任务「${current.title || '未命名任务'}」正在运行，完成后可继续生成。` : '当前画布还有任务正在运行，完成后可继续生成。'
  }
  const image = nodes.find(imageRunActive)
  if (image) return `图片任务「${image.title || '图片'}」正在处理，完成后可继续生成。`
  const paused = nodes.find(node => scope?.has(node.id) && node.imageGeneration?.status === 'running')
  return paused ? `图片任务「${paused.title || '图片'}」已暂停，请先处理该任务再运行此分支。` : ''
}
