import type { AgentThread } from '../../../api/agent'

// 对话列表：按所属画布分组、按标题即时筛选、标注画布名称。
// 对话固定属于创建它的画布；未关联画布的旧对话可以在任意画布继续。

export function filterThreadsByTitle(list: readonly AgentThread[], query: string) {
  const needle = query.trim().toLowerCase()
  return needle ? list.filter(thread => (thread.title || '').toLowerCase().includes(needle)) : [...list]
}

export function groupThreads(list: readonly AgentThread[], canvasId: string) {
  const current = list.filter(thread => thread.canvasId === canvasId)
  return { current, other: list.filter(thread => thread.canvasId !== canvasId) }
}

/** 属于其他画布的对话只能查看。 */
export function foreignThread(thread: AgentThread | null, canvasId: string) {
  return !!thread && !!thread.canvasId && thread.canvasId !== canvasId
}

export function threadCanvasLabel(thread: Pick<AgentThread, 'canvasId' | 'canvasName'>) {
  if (!thread.canvasId) return '未关联画布'
  return thread.canvasName?.trim() || '其他画布'
}
