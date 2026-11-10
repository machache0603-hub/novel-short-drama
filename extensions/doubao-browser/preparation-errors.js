export const preparationCodes = new Set(['quota_exhausted', 'model_access', 'login', 'verification', 'parameters', 'uncertain', 'page_changed', 'page_connection', 'execution_window', 'window_minimized', 'editor_not_ready', 'controls_not_ready', 'reference_download', 'reference_timeout', 'reference_size', 'reference_decode', 'reference_transfer', 'reference_upload', 'preparation_storage', 'connection', 'direct_reference_adapter', 'direct_reference_auth', 'direct_reference_upload'])

export function preparationError(code, step, referenceNumber = 0) {
  return Object.assign(new Error(code), { step, referenceNumber })
}

export function preparationFailure(error) {
  return { code: preparationCodes.has(error?.message) ? error.message : 'connection', step: error?.step || '', referenceNumber: error?.referenceNumber || 0 }
}
preparationCodes.add('node_creation_unconfirmed')
