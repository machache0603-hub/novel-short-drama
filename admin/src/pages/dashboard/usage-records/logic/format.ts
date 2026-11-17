import type { UsageRecord } from '../../../../api/usageRecords'
import { settlementFields } from '../../../../utils/billing'
import { useGenerationEstimate } from '../../../../hooks/useGenerationEstimate.ts'

export const usageKinds = [
  { value: '', label: '全部类型' }, { value: 'text', label: '文本生成' },
  { value: 'image', label: '图片生成' }, { value: 'video', label: '视频生成' },
  { value: 'agent', label: '智能助手' }, { value: 'assist', label: 'AI 辅助' }, { value: 'workflow', label: '工作流提交 / 画布保存' },
]
export const usageStatuses = [
  { value: '', label: '全部状态' }, { value: 'queued', label: '排队中' },
  { value: 'running', label: '执行中' }, { value: 'succeeded', label: '成功' },
  { value: 'paused', label: '已暂停 / 待处理' },
  { value: 'failed', label: '失败' }, { value: 'rejected', label: '提交被拒绝 / 保存失败' },
  { value: 'cancelled', label: '已取消' }, { value: 'interrupted', label: '已中断' },
  { value: 'skipped', label: '已跳过' },
]
export function kindLabel(kind: string) { return kind === 'workflow' ? '工作流提交' : usageKinds.find(item => item.value === kind)?.label ?? kind }
export function statusLabel(status: string) { return status === 'review_required' ? '需管理员核对' : status === 'rejected' ? '提交被拒绝' : usageStatuses.find(item => item.value === status)?.label ?? status }

// 仅识别 Save 产生的版本校验记录；模型或回执缺失本身不能证明未调用、未计费。
function isCanvasSaveValidation(record: UsageRecord) {
  return record.kind === 'workflow' && record.title === '画布图片版本校验'
    && record.status === 'rejected' && !!record.internalReason && !!record.workflowId
    && record.walletTracked === false && !record.historical && !record.usage
    && !record.model && !record.provider && !record.nodeId && !record.runId
    && !record.executionMode && !record.browser && !record.imageDelivery
}
export function usageKindLabel(record: UsageRecord) { return isCanvasSaveValidation(record) ? '画布保存' : kindLabel(record.kind) }
export function usageStatusLabel(record: UsageRecord) { return isCanvasSaveValidation(record) ? '保存失败' : statusLabel(record.status) }
export function usageModelLabel(record: UsageRecord) { return isCanvasSaveValidation(record) ? '不涉及模型' : record.model || '未选择模型' }
export function usageProviderLabel(record: UsageRecord) { return isCanvasSaveValidation(record) ? '未调用上游' : record.provider || '未记录' }
export function usageTaskLabel(record: UsageRecord) {
  if (isCanvasSaveValidation(record)) return '不涉及上游任务'
  const ids = record.canvas?.taskIds
  if (record.executionMode === 'canvas_protocol_personal' && ids?.canvas_id && ids.canvas_sub_id) return `${ids.canvas_id} / ${ids.canvas_sub_id}`
  return record.usage?.taskId || '未取得'
}
export function receiptNotice(record: UsageRecord) {
  if (isCanvasSaveValidation(record)) return '未调用上游，未产生费用。这是画布保存校验记录。'
  if (record.executionMode === 'personal_browser') return '使用个人账号网页额度，本站不扣模型费用；不记录或推算个人账号的费用回执。'
  if (record.executionMode === 'canvas_protocol_personal') return '画布协议个人通道：本站不扣模型费用；上游额度与权限以上游实际返回为准。'
  return record.usage ? '' : '没有费用回执。未记录不等于免费，请以钱包流水为准。'
}
export function usageTime(value?: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}
export function usageDuration(record: UsageRecord) {
	if (record.status === 'review_required') return '待核对'
  if (record.status === 'paused') return '已暂停'
  if (record.status === 'queued') return '等待执行'
  if (record.status === 'running') return '执行中'
  if (record.durationMs === 0 && record.historical) return '未记录'
  // 旧画布协议已有起止时间时只读计算，不回写旧记录或补造执行开始时间。
  const derived = record.executionMode === 'canvas_protocol_personal' && record.durationMs === 0 ? Date.parse(record.finishedAt || '') - Date.parse(record.createdAt) : NaN
  const seconds = (Number.isFinite(derived) && derived >= 0 ? derived : record.durationMs) / 1000
  return seconds < 60 ? `${seconds.toFixed(1)} 秒` : `${Math.floor(seconds / 60)} 分 ${Math.floor(seconds % 60)} 秒`
}
export function money(value?: string) {
  if (value === undefined || value === '') return '未记录'
  const n = Number(value)
  return Number.isFinite(n) ? `¥${n.toLocaleString('zh-CN', { maximumFractionDigits: 6 })}` : '未记录'
}
export function usageCost(record: UsageRecord) {
  if (record.usage?.billing?.status === 'rejected') return '未受理（未扣费）'
  if (isCanvasSaveValidation(record)) return '未调用上游，未产生费用'
  if (record.executionMode === 'personal_browser') return '个人账号 · 本站不计费'
  if (record.usage?.actualCost !== undefined && record.usage.settled) return money(record.usage.actualCost)
  if (record.usage?.estimatedCost) return `预估 ${money(record.usage.estimatedCost)}`
  return '未记录'
}

export function useUsageProgress(record: UsageRecord, checkedAt: number) {
  const value = record.progress?.percent
  const reported = ['paused', 'failed', 'cancelled', 'rejected', 'interrupted'].includes(record.status) || typeof value !== 'number' || !Number.isFinite(value) ? undefined : Math.max(0, Math.min(100, value))
  const progress = record.progress
  const estimated = record.executionMode === 'canvas_protocol_personal' && record.status === 'running' && progress?.phase === 'canvas_generating' && !!progress.generationStartedAt && progress.generationElapsedMs != null && !!progress.generationAverageMs
  const percent = useGenerationEstimate(estimated ? { key: progress.generationStartedAt!, elapsedMs: progress.generationElapsedMs!, averageMs: progress.generationAverageMs! } : undefined, reported)
  const browser = record.browser
  const elapsed = browser?.lastSeen ? checkedAt - Date.parse(browser.lastSeen) : NaN
  return {
    label: record.progress?.label || statusLabel(record.status), percent, estimated,
    queue: record.progress?.queue ? `${record.progress.queue.position} / ${record.progress.queue.total}` : '',
    updatedAt: usageTime(record.progress?.updatedAt),
    connection: browser ? Number.isFinite(elapsed) && elapsed >= 0 && elapsed < 90000 ? '浏览器在线' : '浏览器离线或未更新' : '',
    submitted: browser?.submissionStarted ? '已记录提交意图；不代表已生成成功' : '尚未提交到网页生成',
  }
}
export function receiptFields(record: UsageRecord) {
  const u = record.usage
  if (!u) return []
  if (u.billing) return [...settlementFields(u.billing), { label: '钱包记录', value: record.walletTracked ? '已接入钱包记账' : '请以钱包流水为准' }]
  const fields = [
    { label: '费用状态', value: ({ refunded: '已退款', not_billed: '未扣费', succeeded: '生成成功', failed: '生成失败', queued: '排队中', running: '执行中', in_progress: '执行中' } as Record<string,string>)[u.status ?? ''] ?? u.status ?? '未记录' },
    { label: '费用回执', value: u.settled ? money(u.actualCost) : '待结算' },
    { label: '预估费用', value: money(u.estimatedCost) },
    { label: '已退回金额', value: money(u.refundedCost) },
    { label: '钱包记录', value: record.walletTracked ? '已接入钱包记账' : '未记录钱包扣费，请以钱包流水为准' },
  ]
  if (u.pricingMode) fields.push({ label: '计费方式', value: ({ per_request: '按次', per_second: '按秒', per_token: '按 Token' } as Record<string, string>)[u.pricingMode] ?? u.pricingMode })
  if (u.inputTokens !== undefined) fields.push({ label: '输入 Token', value: u.inputTokens.toLocaleString() })
  if (u.outputTokens !== undefined) fields.push({ label: '输出 Token', value: u.outputTokens.toLocaleString() })
  if (u.tokens !== undefined) fields.push({ label: '总 Token', value: u.tokens.toLocaleString() })
  if (u.durationSec) fields.push({ label: '计费时长', value: `${u.durationSec} 秒` })
  if (u.resolution) fields.push({ label: '计费分辨率', value: u.resolution })
  if (u.unitPrice) fields.push({ label: '单价', value: `${money(u.unitPrice)} / ${u.pricingMode === 'per_second' ? '秒' : '次'}` })
  if (u.inputPrice) fields.push({ label: '输入单价', value: `${money(u.inputPrice)} / 百万 Token` })
  if (u.outputPrice) fields.push({ label: '输出单价', value: `${money(u.outputPrice)} / 百万 Token` })
  return fields
}
