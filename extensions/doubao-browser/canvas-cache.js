import { canvasURL } from './canvas-selection.js'

export function preferredCanvas(job, localURL) {
  const cache = job.canvasCache
  // Local storage is a migration source only until the server has a record.
  if (cache?.revision > 0 || cache?.url) return canvasURL(cache.url)
  return canvasURL(localURL)
}

export function canvasCacheUpdate(job, state) {
  const cache = job.canvasCache || { url: '', revision: 0 }
  let url
  if (state.phase === 'ready' && !state.errorCode) {
    url = canvasURL(state.sessionURL)
    if (!url) throw new Error('画布网址未确认')
  } else if (cache.url && state.checkedURLs?.includes(cache.url)) {
    // Only an explicit unavailable/not-canvas response populates checkedURLs.
    // Login, network and unknown layout errors must never invalidate a cache.
    url = ''
  }
  return url !== undefined && url !== cache.url ? { jobId: job.id, url, expectedRevision: state.cacheRevision ?? cache.revision } : null
}
