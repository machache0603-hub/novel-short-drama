export const TRANSFER_TARGET = 'video-transfer-v2'
export const TRANSFER_LIMIT = 200 * 1024 * 1024
export const transferKey = value => `${value?.jobId || ''}:${value?.attempt || 0}:${value?.transferId || ''}`
export const sameTransfer = (a, b) => !!a?.transferId && transferKey(a) === transferKey(b)

export function transferFailure(state, now = Date.now()) {
  if (!state || !state.transferId) return 'download'
  if (state.state === 'error') return state.errorCode || 'download'
  if (state.state === 'done') return ''
  if (state.state !== 'active') return 'download'
  if (![state.startedAt, state.heartbeatAt, state.progressAt].every(Number.isFinite) || !['download', 'verify', 'upload'].includes(state.stage)) return 'download'
  if (now - state.startedAt > 21 * 60_000 || now - state.heartbeatAt > 90_000) return 'download_timeout'
  if (state.stage === 'download' && now - state.progressAt > 120_000) return 'download_timeout'
  return ''
}

export function transferDelivery(state) {
  return { stage: state.stage, receivedBytes: state.receivedBytes || 0, totalBytes: state.totalBytes || 0 }
}

export function transferStatusLabel(state) {
  if (!state) return ''
  const label = { download: '正在下载成片', verify: '正在校验成片', upload: '正在回传成片' }[state.stage] || ''
  if (state.stage !== 'download' || !state.receivedBytes) return label
  const size = bytes => (bytes / (1024 * 1024)).toFixed(1)
  return `${label}（${size(state.receivedBytes)} MB${state.totalBytes ? ` / ${size(state.totalBytes)} MB` : ''}）`
}
