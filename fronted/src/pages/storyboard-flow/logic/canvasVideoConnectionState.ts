import type { CanvasVideoConnectionStatus, CanvasVideoDevice } from '../../../api/canvasVideo'

export function canvasConnectionPending(device: CanvasVideoDevice) {
  const jobs = device.pendingJobs ?? []
  const count = Number.isSafeInteger(device.pendingJobCount) && device.pendingJobCount! >= 0 ? Math.max(device.pendingJobCount!, jobs.length) : jobs.length
  return { jobs, count, blocked: count > 0 || device.busy === true }
}

export function canvasConnectionLabel(device: CanvasVideoDevice, online: boolean) {
  if (device.state === 'revoked') return '已解除'
  if (device.state === 'paused') return online ? '在线 · 已暂停领取' : '离线 · 已暂停领取'
  return online ? '在线' : '离线'
}

export function canvasConnectionJobPhase(phase: string) {
  return ({ queued: '等待领取', preparing: '准备素材', submitting: '正在提交', accepted: '已受理', generating: '视频生成中', downloading: '接收成片', saving: '保存中', review: '待核对', attention: '需要处理', stopped: '确认结束中', done: '确认结果中', failed: '确认失败结果中' } as Record<string, string>)[phase] || '待核对'
}

export function canvasConnectionDisconnectConfirmed(id: string, result: CanvasVideoConnectionStatus) {
  return result?.deviceId === id && result.state === 'revoked'
}
