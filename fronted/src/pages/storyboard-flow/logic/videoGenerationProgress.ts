import type { NodeRun, RunStatus } from './types'

const stages: Record<string, string> = {
  queued: '等待执行', preparing: '准备参考素材', provider_queue: '等待处理',
  submitting: '正在提交请求', accepted: '排队中', generating: '生成中',
  downloading: '正在下载成片', saving: '正在保存视频', done: '视频已完成',
}

export function videoGenerationProgress(state: NodeRun | undefined, runStatus: RunStatus) {
  if (!state) return undefined
  if (state.status === 'done') return state.outputAssetId ? { value: 100, label: stages.done } : undefined
  if (runStatus !== 'running' || !['queued', 'running'].includes(state.status)) return undefined
  const progress = state.videoProgress
  if (progress?.kind === 'stage' && stages[progress.phase] && Number.isFinite(progress.progress)) {
    return { value: Math.max(0, Math.min(99, Math.round(progress.progress))), label: stages[progress.phase] }
  }
  // Older in-flight runs have no progress field. Only use states already reported by the provider.
  if (state.usage?.taskId) {
    if (state.usage.status === 'succeeded') return { value: 80, label: stages.downloading }
    if (state.usage.status === 'running') return { value: 35, label: stages.generating }
    if (state.usage.status === 'queued') return { value: 20, label: stages.accepted }
  }
  return state.status === 'queued' ? { value: 0, label: stages.queued } : { value: 5, label: '正在处理请求' }
}
