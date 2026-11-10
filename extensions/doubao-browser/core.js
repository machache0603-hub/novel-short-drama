// The current website exposes video generation as a skill on the chat home.
// /chat/create-video is an obsolete route and renders Doubao's not-found page.
export const VIDEO_PAGE = 'https://www.doubao.com/chat/'
export function entryURL(raw) {
  try { const u = new URL(raw); return u.origin === 'https://www.doubao.com' && !u.username && !u.password && ['/', '/chat', '/chat/'].includes(u.pathname) && (!u.search || u.search === '?from_login=1') && !u.hash } catch { return false }
}
export function legacyVideoPage(raw) { return raw === 'https://www.doubao.com/chat/create-video' }
export function submissionStarted(job, local) {
  return !!(job?.submissionStarted || job?.sessionUrl || local?.intent || local?.sessionURL || ['submitting', 'accepted', 'generating', 'downloading', 'saving'].includes(job?.phase))
}
export function siteOrigin(raw) {
  const u = new URL(raw)
  if (u.username || u.password || u.search || u.hash || u.pathname !== '/' || !(u.protocol === 'https:' || u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) throw new Error('请填写网站首页地址')
  return u.origin
}
export function sessionURL(raw) {
  try { const u = new URL(raw); return u.origin === 'https://www.doubao.com' && !u.username && !u.password && /^\/chat\/[^/]+$/.test(u.pathname) && !['/chat/create-video', '/chat/create-image', '/chat/workspace'].includes(u.pathname) && !u.search && !u.hash ? u.href : '' } catch { return '' }
}
export function mediaOrigin(raw) {
  const u = new URL(raw)
  if (u.protocol !== 'https:' || u.username || u.password || u.port || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/.test(u.hostname)) throw new Error('视频地址不可用于回传')
  return `${u.origin}/*`
}
export function actionFor(job, local) {
  if (!job) return 'idle'
  if (['done', 'failed', 'stopped'].includes(job.phase)) return 'idle'
  if (job.batch?.command === 'wait' && !submissionStarted(job, local)) return 'idle'
  if (local?.jobId !== job.id) return job.phase === 'preparing' && !submissionStarted(job) ? 'prepare' : 'reconcile'
  if (submissionStarted(job, local)) return 'observe'
  return job.phase === 'preparing' ? 'prepare' : 'attention'
}
