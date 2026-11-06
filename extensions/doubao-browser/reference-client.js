import { preparationError } from './preparation-errors.js'

let creating
export async function ensureTransferDocument() {
  if (!creating) creating = (async () => {
    if (!await chrome.offscreen.hasDocument()) await chrome.offscreen.createDocument({ url: 'transfer.html', reasons: ['BLOBS'], justification: '读取参考图并缓存分块数据，以及下载回传已生成的视频' })
  })().finally(() => { creating = null })
  return creating
}
export async function referenceRequest(command, data = {}) {
  try {
    await ensureTransferDocument()
    const response = await chrome.runtime.sendMessage({ target: 'reference-transfer', command, ...data })
    if (!response) throw new Error('reference_transfer')
    return response
  } catch { throw preparationError('reference_transfer', 'transfer-reference') }
}
export async function readCachedReference(config, job, ref, index, progress) {
  const result = await referenceRequest('inspect', { config, jobId: job.id, assetId: ref.assetId })
  if (result.state === 'error') throw preparationError(result.code, result.code === 'reference_decode' ? 'decode-reference' : 'read-reference', index + 1)
  if (result.state !== 'ready') {
    await progress({ step: result.step || 'read-reference', referenceNumber: index + 1, receivedBytes: result.receivedBytes || 0, totalBytes: result.totalBytes || 0 })
    return null
  }
  return { key: result.key, size: result.size, mime: result.mime, staged: true }
}
export async function stageCachedReference(config, job, index, file, call, confirmActive) {
  let state = await call('stage-reference', { index, file })
  let offset = state.offset
  if (!Number.isInteger(offset) || offset < 0 || offset > file.size) throw preparationError('reference_transfer', 'transfer-reference', index + 1)
  while (offset < file.size) {
    await confirmActive()
    const chunk = await referenceRequest('chunk', { config, jobId: job.id, assetId: job.references[index].assetId, key: file.key, offset })
    if (!chunk.ok) throw preparationError(chunk.code || 'reference_transfer', 'transfer-reference', index + 1)
    state = await call('append-reference', { index, file, chunk })
    if (state.offset !== offset + chunk.bytes) throw preparationError('reference_transfer', 'transfer-reference', index + 1)
    offset = state.offset
  }
}
