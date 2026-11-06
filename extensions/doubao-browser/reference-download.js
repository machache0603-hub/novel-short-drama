export const REFERENCE_LIMIT = 30 * 1024 * 1024
export const REFERENCE_CHUNK = 512 * 1024

// A slow but progressing download may take longer than two minutes. Bound both
// total lifetime and inactivity, and never cache incomplete or undecodable data.
export async function downloadReference(url, token, { fetchFile = fetch, onProgress = () => {}, decode, signal, idleMs = 90000, totalMs = 600000 } = {}) {
  const controller = new AbortController()
  let timeout = false, idle, reader
  const abort = () => controller.abort()
  const expire = () => { timeout = true; controller.abort() }
  const resetIdle = () => { clearTimeout(idle); idle = setTimeout(expire, idleMs) }
  const total = setTimeout(expire, totalMs)
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  resetIdle()
  try {
    const response = await fetchFile(url, { credentials: 'omit', headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, redirect: 'error' })
    if (!response.ok || !response.body) throw new Error('reference_download')
    const length = Number(response.headers.get('content-length')) || 0
    if (length > REFERENCE_LIMIT) throw new Error('reference_size')
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) throw new Error('reference_decode')
    reader = response.body.getReader()
    const chunks = []; let received = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.length
      if (received > REFERENCE_LIMIT) throw new Error('reference_size')
      resetIdle(); chunks.push(value); onProgress({ receivedBytes: received, totalBytes: length })
    }
    if (controller.signal.aborted) throw new Error('reference_download')
    if (!received || length && received !== length) throw new Error('reference_download')
    clearTimeout(idle)
    const blob = new Blob(chunks, { type: mime })
    onProgress({ receivedBytes: received, totalBytes: received, step: 'decode-reference' })
    let onAbort
    try {
      await Promise.race([
        decode(blob),
        new Promise((_, reject) => {
          onAbort = () => reject(new Error('reference_download'))
          controller.signal.addEventListener('abort', onAbort, { once: true })
          if (controller.signal.aborted) onAbort()
        }),
      ])
    } catch { throw new Error('reference_decode') }
    finally { if (onAbort) controller.signal.removeEventListener('abort', onAbort) }
    if (controller.signal.aborted) throw new Error('reference_download')
    return blob
  } catch (error) {
    controller.abort()
    await reader?.cancel().catch(() => {})
    if (timeout) throw new Error('reference_timeout')
    throw new Error(['reference_size', 'reference_decode', 'reference_download'].includes(error.message) ? error.message : 'reference_download')
  } finally {
    clearTimeout(idle); clearTimeout(total); signal?.removeEventListener('abort', abort)
  }
}

export async function referenceChunk(blob, offset) {
  if (!Number.isInteger(offset) || offset < 0 || offset >= blob.size) throw new Error('reference_transfer')
  const bytes = new Uint8Array(await blob.slice(offset, offset + REFERENCE_CHUNK).arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return { offset, base64: btoa(binary), bytes: bytes.length }
}
