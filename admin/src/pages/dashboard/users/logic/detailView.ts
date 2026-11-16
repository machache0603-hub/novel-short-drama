import type { PillTone } from '../../../../components/StatusPill'

export function recordTone(status: string): PillTone {
  if (status === 'succeeded') return 'success'
  if (status === 'failed' || status === 'rejected' || status === 'interrupted') return 'danger'
  if (status === 'running' || status === 'queued') return 'accent'
  if (status === 'paused' || status === 'review_required') return 'warning'
  return 'neutral'
}

export function recordTime(value: string) {
  const time = new Date(value)
  return Number.isNaN(time.getTime()) ? value : time.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export { statusLabel as recordStatus } from '../../usage-records/logic/format'
