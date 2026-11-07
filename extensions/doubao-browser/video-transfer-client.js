import { ensureTransferDocument } from './reference-client.js'
import { sameTransfer, TRANSFER_TARGET } from './video-transfer-state.js'

// Document existence does not prove a network transfer is alive.
export async function transferRequest(command, data = {}) {
  let timer
  try {
    const response = await Promise.race([
      chrome.runtime.sendMessage({ target: TRANSFER_TARGET, command, ...data }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('download')), 4000) }),
    ])
    if (response?.protocol !== 2) throw new Error('download')
    return response
  } finally { clearTimeout(timer) }
}

export async function inspectTransfer() {
  if (!await chrome.offscreen.hasDocument()) return null
  return (await transferRequest('inspect')).transfer || null
}

export async function startTransfer(request) {
  await ensureTransferDocument()
  // A legacy offscreen page is not closed: it may own an earlier upload.
  const deadline = Date.now() + 4000
  for (;;) {
    try { await transferRequest('inspect'); break }
    catch (error) {
      if (Date.now() >= deadline) throw error
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  try {
    const response = await transferRequest('start', request)
    if (sameTransfer(response.transfer, request)) return response.transfer
  } catch { /* Lost acknowledgements are inspected, never re-dispatched. */ }
  const current = await inspectTransfer()
  if (!sameTransfer(current, request)) throw new Error('download')
  return current
}
