import type { UsageRecord } from '../../../../api/usageRecords'

const stages: Record<string, string> = {
  workspace_create: '创建工作区', workspace_read: '读取工作区', reference_upload: '上传素材',
  reference_register: '登记素材', node_create: '创建视频节点', generation_submit: '提交生成', generation_poll: '查询生成结果',
}

export function usageLogEmptyMessage(record: UsageRecord) {
  if (record.historical) return '历史记录只包含当时保存的数据，较早阶段日志未保存。'
  if (record.executionMode === 'canvas_protocol_personal' && !record.canvas?.logVersion) return '此任务未保存阶段日志，无法还原完整执行过程。已有诊断会单独展示。'
  if (['queued', 'running', 'paused'].includes(record.status)) return '尚未产生阶段日志。'
  return '此请求没有保存执行日志。'
}

export function usageHistoryNotice(record: UsageRecord) {
  return record.executionMode === 'canvas_protocol_personal' && record.canvas?.logVersion
    ? '此任务从中途开始记录，较早阶段的时间和日志可能缺失。'
    : '历史导入记录：仅包含当时保存的数据，部分时间、费用和日志可能缺失。'
}

export function usageHistoryLabel(record: UsageRecord) {
  return record.executionMode === 'canvas_protocol_personal' && record.canvas?.logVersion ? '部分阶段缺失' : '历史导入'
}

export function usageCanvasView(record: UsageRecord) {
  const canvas = record.canvas
  if (!canvas) return null
  const channel = canvas.runtime === 'electron' ? 'DB3 · 画布协议 EXE' : canvas.runtime === 'chrome' ? 'DB4 · 画布协议 Chrome' : '画布协议（运行方式未记录）'
  const facts = [
    { label: '执行渠道', value: channel },
    { label: '执行连接', value: canvas.connectionName || '原连接已移除或未记录' },
    { label: '客户端版本', value: canvas.clientVersion || '未记录' },
    { label: '素材回执', value: `上传已确认 ${canvas.uploadedCount}/${canvas.referenceCount} · 登记已确认 ${canvas.registeredCount}/${canvas.referenceCount}` },
    { label: '提交状态', value: ({ none: '尚未提交生成', intent: '已保存提交意图，尚未确认受理', accepted: '生成请求已受理', unknown: '提交结果待核对', rejected: '生成提交被拒绝' } as Record<string, string>)[canvas.submission] || '未记录' },
  ]
  const diagnostic = canvas.diagnostic
  // REVIEW_FAIL=2 is verified against the current generation-task enum, not HTTP/business codes.
  const reviewFailed = record.executionMode === 'canvas_protocol_personal' && record.status === 'failed'
    && canvas.submission === 'accepted' && diagnostic?.stage === 'generation_poll'
    && diagnostic.assetStatus === 3 && diagnostic.taskCode === 2
  const fields: { label: string; value: string }[] = []
  if (diagnostic?.stage && stages[diagnostic.stage]) fields.push({ label: '诊断阶段', value: stages[diagnostic.stage] })
  for (const [key, label] of [['httpStatus', 'HTTP 状态'], ['businessCode', '业务码'], ['assetStatus', '素材状态'], ['taskCode', '任务码'], ['assetCode', '素材码']] as const) {
    const value = diagnostic?.[key]
    if (!Number.isSafeInteger(value)) continue
    if (key === 'assetStatus' && (value! < 0 || value! > 3)) continue
    if (key === 'httpStatus' && value !== 0 && (value! < 100 || value! > 599)) continue
    fields.push({ label, value: String(value) })
  }
  if (reviewFailed) fields.push({ label: '失败原因', value: '内容审核未通过（REVIEW_FAIL）' })
  return {
    facts, fields, snapshotOnly: canvas.snapshotOnly === true,
    diagnosticTitle: diagnostic?.stage === 'generation_poll' && canvas.submission === 'accepted' ? '已受理后的任务诊断' : canvas.submission === 'rejected' ? '提交被拒绝的任务诊断' : '任务诊断',
    diagnosticNotice: reviewFailed
      ? '请检查提示词及参考素材；如有异议，请向原平台反馈。现有诊断无法确定具体哪一项未通过审核。'
      : '除已核实的审核失败状态外，其他数值仅按原任务展示，不能据此推断额度或具体业务原因。',
  }
}
