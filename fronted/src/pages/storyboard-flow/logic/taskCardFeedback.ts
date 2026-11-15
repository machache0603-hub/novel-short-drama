import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react'
import type { NodeView } from './types'
import { canvasUploadNotice, type TaskNoticeDetails } from './canvasUploadNotice'

export interface TaskCardMessage {
  label: string
  message?: string
  subject?: string
  details?: TaskNoticeDetails
  helpUrl?: string
  helpLabel?: string
  tone?: 'status' | 'error' | 'done' | 'paused'
  progress?: number
  progressKind?: 'browser' | 'indeterminate' | 'upload'
  compactProgress?: boolean
  generationEstimate?: import('../../../hooks/useGenerationEstimate').GenerationEstimate
  queue?: string
  full?: boolean
}

// Portals keep editor-owned validation in React without copying it into graph
// data or effects. Each canvas has its own DOM targets and node subscriptions.
function createTargets() {
  const targets = new Map<string, HTMLDivElement>()
  const listeners = new Map<string, Set<() => void>>()
  return {
    get: (id: string) => targets.get(id) ?? null,
    set(id: string, target: HTMLDivElement | null) {
      if ((targets.get(id) ?? null) === target) return
      if (target) targets.set(id, target); else targets.delete(id)
      listeners.get(id)?.forEach(notify => notify())
    },
    subscribe(id: string, notify: () => void) {
      const group = listeners.get(id) ?? new Set()
      group.add(notify); listeners.set(id, group)
      return () => { group.delete(notify); if (!group.size) listeners.delete(id) }
    },
  }
}
export const TaskCardFeedbackContext = createContext<ReturnType<typeof createTargets> | null>(null)
export function useTaskCardFeedbackTargets(workflowId: string) {
  return useMemo(() => { void workflowId; return createTargets() }, [workflowId])
}
export function useTaskCardFeedbackSlot(nodeId: string) {
  const targets = useContext(TaskCardFeedbackContext)
  return useCallback((element: HTMLDivElement | null) => targets?.set(nodeId, element), [targets, nodeId])
}
export function useTaskCardFeedbackTarget(nodeId: string) {
  const targets = useContext(TaskCardFeedbackContext)
  const subscribe = useCallback((notify: () => void) => targets?.subscribe(nodeId, notify) ?? (() => {}), [targets, nodeId])
  const snapshot = useCallback(() => targets?.get(nodeId) ?? null, [targets, nodeId])
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function taskCardStatus(node: NodeView): TaskCardMessage | undefined {
  if (node.submissionFeedback) return node.submissionFeedback
  const full = (node.role === 'video' || node.role === 'image') && !node.mediaItems.length
  if (node.role === 'image' && node.imageFeedback) return { ...node.imageFeedback, full }
  const error = node.imageError || node.error
  if (node.videoPaused) return { label: '已暂停', message: error || '请在浏览器扩展中继续检查，或结束本次任务后重新发送。', ...canvasUploadNotice(node.modelRef, error), tone: 'paused', full }
  if (node.videoReviewRejected) return { label: '审核不通过', message: node.videoRetryRunId?.startsWith('cv_') ? '请检查提示词和参考素材；可选择原节点重试或重新生成，原会话可用性需先核对。' : node.videoRetryRunId ? '请检查提示词和参考素材。点击重试将在原视频节点重新生成。' : '请检查提示词和参考素材；此记录缺少原视频节点信息，暂不可原位重试。', tone: 'error', full }
  if (error && node.statusCls === 'stFailed') return { label: node.role === 'video' ? '视频生成失败' : node.role === 'image' ? '图片生成失败' : '任务执行失败', message: error, tone: 'error', full }
  if (node.imagePaused) return { label: '已暂停', message: '可继续原任务', full }
  if (Number.isInteger(node.queuePosition) && Number.isInteger(node.queueTotal) && node.queuePosition! > 0 && node.queueTotal! >= node.queuePosition!) return { label: '排队中', queue: `${node.queuePosition}/${node.queueTotal}`, full }
  if (node.videoProgressKind === 'indeterminate' || node.videoProgressKind === 'upload' || node.videoProgress != null && (node.videoProgress < 100 || node.videoProgressKind === 'browser')) {
    const label = node.videoProgressLabel || '处理中'
    const progressKind = node.videoProgressKind === 'browser' || node.videoProgressKind === 'indeterminate' || node.videoProgressKind === 'upload' ? node.videoProgressKind : undefined
    const compactProgress = node.videoProgressCompact
    return /^第 \d+\/\d+ 张参考图/.test(label)
      ? { label: '准备参考素材', message: label, progress: node.videoProgress, progressKind, full }
      : { label, progress: node.videoProgress, progressKind, compactProgress, generationEstimate: node.generationEstimate, full }
  }
  if (node.imageProgress != null) return { label: node.imageProgressCompact ? '新图生成中' : '图片生成中', progress: node.imageProgress, full }
  if (node.statusCls === 'stRunning' || node.statusCls === 'stQueued') return { label: node.statusCls === 'stQueued' ? '排队中' : '处理中', full }
  if (node.videoProgress === 100 || node.statusCls === 'stDone') return { label: '已完成', tone: 'done' }
  if (node.mediaNotice === '已停止本地等待' || node.statusText === '已停止等待') return { label: '已停止等待' }
}

export function useTaskProgressDescription(progressKind: TaskCardMessage['progressKind'], progress?: number, compact = false, estimated = false) {
  if (estimated) return { label: '视频生成进度（时间估算）', title: '与生成页面采用相同的时间估算公式，不代表真实渲染进度；成片保存后才完成任务' }
  if (progressKind === 'upload') return { label: '上传素材进度', title: '按已完成上传的素材数量更新' }
  if (compact && progressKind === 'indeterminate') return { label: '视频生成进度', title: '视频完成并保存后结束任务' }
  if (progressKind === 'browser') return { label: '生成进度', title: '同步生成页面显示的百分比；成片下载并保存后才完成任务' }
  if (progressKind === 'indeterminate') return { label: '处理中', title: '等待当前阶段完成；未提供可确认的百分比' }
  return { label: '阶段进度', title: progress != null ? '按实际处理阶段更新，不代表视频或图片的渲染完成比例' : '' }
}
