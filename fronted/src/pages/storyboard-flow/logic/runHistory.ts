import type { ApiRunSummary } from '../../../api/workflow'

const STATUS: Record<string, { text: string; tone: 'success' | 'error' | 'pending' | 'neutral' }> = {
  done: { text: '已完成', tone: 'success' },
  failed: { text: '失败', tone: 'error' },
  running: { text: '运行中', tone: 'pending' },
  queued: { text: '排队中', tone: 'pending' },
  stopped: { text: '已停止', tone: 'neutral' },
  idle: { text: '未运行', tone: 'neutral' },
}

export function buildRunHistoryViews(history: ApiRunSummary[], activeId: string) {
  return history.map((run, index) => {
    const date = new Date(run.startedAt)
    const validTime = Number.isFinite(date.getTime())
    const dateText = validTime ? date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }) : '日期未知'
    const timeText = validTime ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '—'
    const fullTime = validTime ? `${dateText} ${timeText}` : '时间未知'
    const status = STATUS[run.status] ?? { text: '未知状态', tone: 'neutral' as const }
    const nodeCount = Number.isFinite(run.nodeCount) ? Math.max(0, Math.trunc(run.nodeCount)) : 0
    return {
      id: run.id, index, date: dateText, time: timeText, fullTime,
      dateTime: validTime ? date.toISOString() : undefined,
      statusText: status.text, tone: status.tone, nodeCount, current: run.id === activeId,
      label: `查看 ${fullTime} 的运行日志，${status.text}，${nodeCount} 个任务`,
    }
  })
}

export type RunHistoryView = ReturnType<typeof buildRunHistoryViews>[number]
