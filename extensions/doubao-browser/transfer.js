import { mediaOrigin } from './core.js'
let active = ''
const limit = 200 * 1024 * 1024
async function transfer({ config, jobId, attempt, videoURL, params }) {
  if (active) return
  active = jobId
  const heartbeat = setInterval(() => { void chrome.runtime.sendMessage({ type: 'heartbeat' }) }, 20000)
  let objectURL
  try {
    mediaOrigin(videoURL)
    const response = await fetch(videoURL, { credentials: 'omit', signal: AbortSignal.timeout(600000) })
    mediaOrigin(response.url)
    if (!response.ok || Number(response.headers.get('content-length')) > limit || !response.body) throw new Error('download')
    const reader = response.body.getReader(); const chunks = []; let size = 0
    for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > limit) { await reader.cancel(); throw new Error('download') }; chunks.push(value) }
    const blob = new Blob(chunks, { type: 'video/mp4' })
    const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer())
    if (String.fromCharCode(...header.slice(4, 8)) !== 'ftyp') throw new Error('download')
    objectURL = URL.createObjectURL(blob)
    const video = document.createElement('video'); video.preload = 'metadata'; video.src = objectURL
    await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('download')), 15000); video.onloadedmetadata = () => { clearTimeout(timer); resolve() }; video.onerror = () => { clearTimeout(timer); reject(new Error('download')) } })
    const [rw, rh] = params.aspectRatio.split(':').map(Number)
    if (Math.abs(video.duration - params.durationSec) > 1 || Math.abs(video.videoWidth / video.videoHeight - rw / rh) > 0.05 || Math.min(video.videoWidth, video.videoHeight) < 700) throw new Error('result_parameters')
    const result = await fetch(`${config.origin}/api/browser-video/jobs/${jobId}/result`, { method: 'POST', credentials: 'omit', headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'video/mp4', ...(attempt ? { 'X-Browser-Job-Attempt': String(attempt) } : {}) }, body: blob, signal: AbortSignal.timeout(600000) })
    const envelope = await result.json(); if (!result.ok || envelope.code !== 0) throw new Error('download')
    await chrome.runtime.sendMessage({ type: 'transfer-done', jobId, attempt })
  } catch (error) { await chrome.runtime.sendMessage({ type: 'transfer-error', jobId, attempt, errorCode: error.message === 'result_parameters' ? 'result_parameters' : 'download' }) }
  finally { if (objectURL) URL.revokeObjectURL(objectURL); clearInterval(heartbeat); active = '' }
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.target !== 'transfer' || sender.id !== chrome.runtime.id || sender.url && !sender.url.startsWith(chrome.runtime.getURL(''))) return false
  void transfer(message); reply({ started: true }); return false
})
