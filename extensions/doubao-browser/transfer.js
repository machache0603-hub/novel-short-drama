import { mediaOrigin } from './core.js'
import { sameTransfer, TRANSFER_LIMIT, TRANSFER_TARGET } from './video-transfer-state.js'

let receipt = null
let controller
let lastSignal = 0
const signal = (force = false) => {
  if (!force && Date.now() - lastSignal < 1000) return
  lastSignal = Date.now()
  // Keep terminal receipts inspectable when a notification is lost.
  void chrome.runtime.sendMessage({ type: 'video-transfer-changed', jobId: receipt.jobId, attempt: receipt.attempt, transferId: receipt.transferId }).catch(() => {})
}
const snapshot = () => receipt ? { ...receipt } : null
const step = stage => { receipt.stage = stage; receipt.progressAt = Date.now(); signal(true) }

async function transfer({ config, jobId, attempt, transferId, videoURL, params }) {
  const startedAt = Date.now()
  receipt = { jobId, attempt, transferId, state: 'active', stage: 'download', startedAt, heartbeatAt: startedAt, progressAt: startedAt, receivedBytes: 0, totalBytes: 0 }
  controller = new AbortController()
  const abort = controller
  let objectURL, video, stageTimer
  const timeout = ms => { clearTimeout(stageTimer); stageTimer = setTimeout(() => abort.abort(), ms) }
  const heartbeat = setInterval(() => { receipt.heartbeatAt = Date.now(); if (Date.now() - receipt.startedAt > 21 * 60_000 || receipt.stage === 'download' && Date.now() - receipt.progressAt > 120_000) abort.abort(); signal(true) }, 5000)
  try {
    mediaOrigin(videoURL)
    timeout(600_000)
    const response = await fetch(videoURL, { credentials: 'omit', signal: abort.signal })
    mediaOrigin(response.url)
    const total = Number(response.headers.get('content-length')) || 0
    if (!response.ok || total > TRANSFER_LIMIT || !response.body) throw new Error('download')
    receipt.totalBytes = Math.max(0, total)
    const reader = response.body.getReader(), chunks = []
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      receipt.receivedBytes += value.length
      if (receipt.receivedBytes > TRANSFER_LIMIT) { await reader.cancel(); throw new Error('download') }
      if (receipt.receivedBytes > receipt.totalBytes) receipt.totalBytes = 0
      receipt.progressAt = Date.now(); chunks.push(value); signal()
    }
    clearTimeout(stageTimer)
    step('verify')
    const blob = new Blob(chunks, { type: 'video/mp4' })
    const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer())
    if (String.fromCharCode(...header.slice(4, 8)) !== 'ftyp') throw new Error('download')
    objectURL = URL.createObjectURL(blob)
    video = document.createElement('video'); video.preload = 'metadata'
    await new Promise((resolve, reject) => {
      const finish = error => { clearTimeout(stageTimer); abort.signal.removeEventListener('abort', cancelled); video.onloadedmetadata = null; video.onerror = null; error ? reject(error) : resolve() }
      const cancelled = () => finish(new Error('download_timeout'))
      stageTimer = setTimeout(cancelled, 15000)
      video.onloadedmetadata = () => finish()
      video.onerror = () => finish(new Error('download'))
      abort.signal.addEventListener('abort', cancelled, { once: true })
      video.src = objectURL
      if (abort.signal.aborted) cancelled()
    })
    const [rw, rh] = params.aspectRatio.split(':').map(Number)
    if (!Number.isFinite(video.duration) || !video.videoWidth || !video.videoHeight || Math.abs(video.duration - params.durationSec) > 1 || Math.abs(video.videoWidth / video.videoHeight - rw / rh) > 0.05 || Math.min(video.videoWidth, video.videoHeight) < 700) throw new Error('result_parameters')
    if (abort.signal.aborted) throw new Error('download_timeout')
    step('upload'); timeout(600_000)
    const result = await fetch(`${config.origin}/api/browser-video/jobs/${jobId}/result`, { method: 'POST', credentials: 'omit', headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'video/mp4', ...(attempt ? { 'X-Browser-Job-Attempt': String(attempt) } : {}) }, body: blob, signal: abort.signal })
    const envelope = await result.json()
    if (!result.ok || envelope.code !== 0) throw new Error('download')
    receipt.state = 'done'
  } catch (error) {
    receipt.state = 'error'
    receipt.errorCode = error.message === 'result_parameters' ? 'result_parameters' : abort.signal.aborted || error.message === 'download_timeout' ? 'download_timeout' : 'download'
  } finally {
    clearTimeout(stageTimer); clearInterval(heartbeat)
    if (video) { video.removeAttribute('src'); video.load() }
    if (objectURL) URL.revokeObjectURL(objectURL)
    receipt.heartbeatAt = Date.now(); signal(true)
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.target !== TRANSFER_TARGET || sender.id !== chrome.runtime.id || sender.url && !sender.url.startsWith(chrome.runtime.getURL(''))) return false
  if (message.command === 'inspect') { reply({ protocol: 2, transfer: snapshot() }); return false }
  if (message.command === 'cancel') {
    if (sameTransfer(message, receipt) && receipt.state === 'active') controller.abort()
    reply({ protocol: 2, transfer: snapshot() }); return false
  }
  if (message.command !== 'start' || !message.transferId || !message.jobId || !message.config?.token) return false
  if (receipt?.state === 'active' || sameTransfer(message, receipt)) { reply({ protocol: 2, transfer: snapshot() }); return false }
  void transfer(message)
  reply({ protocol: 2, transfer: snapshot() }); return false
})
