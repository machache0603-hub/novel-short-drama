// 诊断只允许封闭原因和数字计数，不携带网页异常正文。
export const canvasReasons = {
  session_missing: '会话明确不存在',
  session_unreadable: '当前账号无法读取原会话',
  session_probe_unavailable: '会话有效性核验暂不可用',
  canvas_runtime_not_ready: '画布运行时尚未就绪',
  video_parameters_not_ready: '视频模型参数尚未加载',
  page_connection_timeout: '页面通信超时',
  refresh_blocked: '存在未确认操作或页面状态不明，暂不能自动刷新',
}
export function canvasReason(failure) {
  if (canvasReasons[failure?.reason]) return failure.reason
  if (failure?.code === 'page_connection') return 'page_connection_timeout'
  if (['configure', 'check-video-parameters', 'select-video-model'].includes(failure?.step) && ['editor_not_ready', 'controls_not_ready', 'node_component_unavailable'].includes(failure?.code)) return 'video_parameters_not_ready'
  if (['page_changed', 'controls_not_ready', 'editor_not_ready', 'node_component_unavailable'].includes(failure?.code)) return 'canvas_runtime_not_ready'
  return ''
}
export function canvasDiagnostic(reason, reloadCount = 0) {
  return canvasReasons[reason] ? { reason, reloadCount: reloadCount === 1 ? 1 : 0 } : {}
}
