import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react'
import type { NodeView } from './types'

export interface TaskCardMessage {
  label: string
  message?: string
  tone?: 'status' | 'error' | 'done' | 'paused'
  progress?: number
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
  const error = node.imageError || node.error
  if (node.videoPaused) return { label: '已暂停', message: error || '请在浏览器扩展中继续检查，或结束本次任务后重新发送。', tone: 'paused', full }
  if (error && node.statusCls === 'stFailed') return { label: node.role === 'video' ? '视频生成失败' : node.role === 'image' ? '图片生成失败' : '任务执行失败', message: error, tone: 'error', full }
  if (node.imagePaused) return { label: '已暂停', message: '可继续原任务', full }
  if (Number.isInteger(node.queuePosition) && Number.isInteger(node.queueTotal) && node.queuePosition! > 0 && node.queueTotal! >= node.queuePosition!) return { label: '排队中', queue: `${node.queuePosition}/${node.queueTotal}`, full }
  if (node.videoProgress != null && node.videoProgress < 100) {
    const label = node.videoProgressLabel || '处理中'
    return /^第 \d+\/\d+ 张参考图/.test(label)
      ? { label: '准备参考素材', message: label, progress: node.videoProgress, full }
      : { label, progress: node.videoProgress, full }
  }
  if (node.imageProgress != null) return { label: node.imageProgressCompact ? '新图生成中' : '图片生成中', progress: node.imageProgress, full }
  if (node.statusCls === 'stRunning' || node.statusCls === 'stQueued') return { label: node.statusCls === 'stQueued' ? '排队中' : '处理中', full }
  if (node.videoProgress === 100 || node.statusCls === 'stDone') return { label: '已完成', tone: 'done' }
  if (node.mediaNotice === '已停止本地等待' || node.statusText === '已停止等待') return { label: '已停止等待' }
}
