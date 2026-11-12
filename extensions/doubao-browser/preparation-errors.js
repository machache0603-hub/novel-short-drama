import { canvasReason } from './canvas-diagnostics.js'

export const preparationCodes = new Set(['quota_exhausted', 'model_access', 'login', 'verification', 'parameters', 'uncertain', 'page_changed', 'page_connection', 'execution_window', 'window_minimized', 'editor_not_ready', 'controls_not_ready', 'reference_download', 'reference_timeout', 'reference_size', 'reference_decode', 'reference_transfer', 'reference_upload', 'preparation_storage', 'connection', 'direct_reference_adapter', 'direct_reference_auth', 'direct_reference_upload'])

export function preparationError(code, step, referenceNumber = 0) {
  return Object.assign(new Error(code), { step, referenceNumber })
}

export function preparationFailure(error) {
  const failure = { code: preparationCodes.has(error?.message) ? error.message : 'connection', step: error?.step || '', referenceNumber: error?.referenceNumber || 0 }
  return { ...failure, reason: canvasReason({ ...failure, reason: error?.reason }) }
}
preparationCodes.add('node_creation_unconfirmed')
preparationCodes.add('node_component_unavailable')
preparationCodes.add('node_draft_conflict')
// 只影响当前原节点；登录、验证、窗口、账号和存储故障仍停止整个准备窗口。
export const localPreparationCodes = new Set(['node_creation_unconfirmed', 'node_component_unavailable', 'node_draft_conflict', 'editor_not_ready', 'uncertain', 'parameters', 'reference_size', 'reference_decode', 'reference_upload', 'direct_reference_upload'])
