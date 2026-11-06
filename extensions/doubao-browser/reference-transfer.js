import { siteOrigin } from './core.js'
import { referenceStore } from './reference-store.js'
import { downloadReference, referenceChunk } from './reference-download.js'

const store = referenceStore()
let active, generation = 0
let serial = Promise.resolve()
const keyFor = m => `${siteOrigin(m.config.origin)}|${m.jobId}|${m.assetId}`
async function clear() {
  generation++; active?.controller.abort(); active = null
  await store.clear()
}
async function inspect(message) {
  const key = keyFor(message)
  if (active?.key === key) return { ...active.status }
  active?.controller.abort()
  const current = ++generation
  const cached = await store.get()
  if (cached?.key === key && Date.now() - cached.savedAt < 2 * 60 * 60 * 1000) return { state: 'ready', key, size: cached.blob.size, mime: cached.blob.type }
  await store.clear()
  const controller = new AbortController()
  const task = active = { key, controller, status: { state: 'downloading', step: 'read-reference', receivedBytes: 0, totalBytes: 0 } }
  const heartbeat = setInterval(() => { void chrome.runtime.sendMessage({ type: 'heartbeat' }).catch(() => {}) }, 20000)
  void (async () => {
    try {
      const url = `${siteOrigin(message.config.origin)}/api/browser-video/jobs/${encodeURIComponent(message.jobId)}/references/${encodeURIComponent(message.assetId)}`
      const blob = await downloadReference(url, message.config.token, {
        signal: controller.signal,
        onProgress: progress => { task.status = { ...task.status, ...progress } },
        decode: async file => { const bitmap = await createImageBitmap(file); bitmap.close() },
      })
      // Serialize cache publication with stop/cleanup so a late read cannot
      // repopulate a stopped job's cache or replace a newer task's reference.
      const publish = serial.then(async () => {
        if (current !== generation) return
        await store.put({ key, blob, savedAt: Date.now() })
        task.status = { state: 'ready', key, size: blob.size, mime: blob.type }
      })
      serial = publish.catch(() => {})
      await publish
    } catch (error) {
      if (current === generation) task.status = { state: 'error', code: ['reference_timeout', 'reference_size', 'reference_decode', 'preparation_storage'].includes(error.message) ? error.message : 'reference_download' }
    } finally { clearInterval(heartbeat) }
  })()
  return { ...task.status }
}
async function handle(message) {
  if (message.command === 'clear') { await clear(); return { ok: true } }
  if (message.command === 'retry') { active?.controller.abort(); active = null; generation++; return { ok: true } }
  if (message.command === 'inspect') return inspect(message)
  if (message.command === 'chunk') {
    const cached = await store.get()
    if (!cached || cached.key !== keyFor(message) || cached.key !== message.key) throw new Error('reference_transfer')
    return { ok: true, ...await referenceChunk(cached.blob, message.offset) }
  }
  throw new Error('reference_transfer')
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.target !== 'reference-transfer' || sender.id !== chrome.runtime.id || sender.url && !sender.url.startsWith(chrome.runtime.getURL(''))) return false
  const result = serial.then(() => handle(message))
  serial = result.catch(() => {})
  void result.then(reply).catch(error => reply({ state: 'error', code: ['reference_transfer', 'preparation_storage'].includes(error.message) ? error.message : 'reference_download' }))
  return true
})
