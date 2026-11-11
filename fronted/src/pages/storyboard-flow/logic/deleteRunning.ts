import type { FlowNode, NodeRun } from './types'

export interface DeleteConfirmState { ids: string[]; summary: string; multi: boolean }

// 删除前需要确认的运行中任务：视频、文字、豆包等由本站运行（含已暂停未结束）的任务块。
// 图片任务删除后继续出图并存入资产库；批次任务按批次规则在保存时结束对应项，均不弹窗。
export function runningDeleteTitles(ids: Iterable<string>, nodes: FlowNode[], runStates: Record<string, NodeRun>, runStatus: string, batchActive: ReadonlySet<string>) {
  if (runStatus !== 'running') return []
  const byId = new Map(nodes.map(node => [node.id, node]))
  const titles: string[] = []
  for (const id of ids) {
    const node = byId.get(id)
    if (!node || node.role === 'image' || batchActive.has(id)) continue
    const status = runStates[id]?.status
    if (status === 'running' || status === 'queued') titles.push(node.title || '未命名任务')
  }
  return titles
}

export function deleteConfirmSummary(titles: string[]) {
  if (titles.length <= 1) return `「${titles[0] ?? '该任务'}」正在生成。`
  return `「${titles.slice(0, 3).join('」「')}」${titles.length > 3 ? ` 等 ${titles.length} 个任务` : ''}正在生成。`
}
