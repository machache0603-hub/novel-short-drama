import type { NodeRun } from './types'

export function isCanvasReviewFailure(state: NodeRun | undefined): boolean {
  const d = state?.canvasFailure
  return state?.status === 'failed' && state.videoProgress?.phase === 'canvas_failed' && d?.stage === 'generation_poll' && d.assetStatus === 3 && d.taskCode === 2
}

const stages: Record<string, string> = {
  workspace_create: '创建生成任务时请求被拒绝',
  workspace_read: '核对原任务时请求被拒绝',
  reference_upload: '参考素材上传失败',
  reference_register: '参考素材登记请求被拒绝',
  node_create: '准备生成节点时请求被拒绝',
  generation_submit: '生成提交被拒绝',
  generation_poll: '任务已受理，生成过程中失败',
}

// Closed stage text plus numeric diagnostics only; never render upstream text.
export function canvasFailureMessage(state: NodeRun | undefined): string | undefined {
  if (state?.status !== 'failed' || state.videoProgress?.phase !== 'canvas_failed') return undefined
  const d = state.canvasFailure
  // Only the verified generation-task enum REVIEW_FAIL=2, never a request or asset code.
  // Source and scope: docs/doubao-canvas-protocol.md, 2026-11-13 review diagnosis.
  const reviewFailed = isCanvasReviewFailure(state)
  const message = reviewFailed ? '内容审核未通过，请检查提示词及参考素材；如有异议，请向原平台反馈'
    : d?.stage && Object.hasOwn(stages, d.stage) ? stages[d.stage] : '生成失败，当前记录缺少详细诊断'
  const details: string[] = []
  const http = d?.httpStatus
  if (typeof http === 'number' && Number.isInteger(http) && http >= 100 && http <= 599) details.push(`HTTP ${http}`)
  for (const [key, label] of [['businessCode', '业务码'], ['taskCode', '任务错误码'], ['assetCode', '素材错误码']] as const) {
    const value = d?.[key]
    if (Number.isSafeInteger(value) && value !== 0) details.push(`${label} ${value}`)
  }
  const status = d?.assetStatus
  if (typeof status === 'number' && Number.isInteger(status) && status >= 0 && status <= 3) details.push(`节点状态 ${status}`)
  return `${message}${details.length ? `（${details.join('，')}）` : ''}。`
}
