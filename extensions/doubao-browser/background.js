import { VIDEO_PAGE, actionFor, entryURL, legacyVideoPage, mediaOrigin, sessionURL, siteOrigin, submissionStarted } from './core.js'
import { pageStructure } from './diagnostics.js'

let working = false
const storage = chrome.storage.local
void storage.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
const saveLocal = local => storage.set({ local })
const api = async (config, path, body = {}, method = 'POST') => {
  const response = await fetch(`${config.origin}/api/browser-video${path}`, { method, credentials: 'omit', headers: { 'Content-Type': 'application/json', ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}) }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20000) })
  const envelope = await response.json()
  if (!response.ok || envelope.code !== 0) { const error = new Error(envelope.message || '网站连接失败'); error.code = envelope.code; throw error }
  return envelope.data
}
const report = (config, job, phase, extra = {}) => api(config, `/jobs/${encodeURIComponent(job.id)}/events`, { phase, ...extra })
async function tabCall(tabId, command, payload) {
  const tab = await chrome.tabs.get(tabId)
  if (!entryURL(tab.url) && !sessionURL(tab.url)) throw new Error('任务页面已关闭或切换')
  await chrome.scripting.executeScript({ target: { tabId }, files: ['adapter.js'] })
  return chrome.tabs.sendMessage(tabId, { channel: 'mojian-video', command, payload })
}
async function failAttention(config, job, local, code) {
  await saveLocal({ ...local, errorCode: code })
  await report(config, job, 'attention', { errorCode: code })
}
async function openTaskPage() {
  // Serialize with preparation so opening the popup cannot replace an in-flight
  // intent snapshot or create a second task tab while the worker is submitting.
  if (working) throw new Error('正在同步任务页面，请稍后再打开')
  working = true
  try {
    const { currentJob: current, local: stored, landingTabId, canvasURL } = await storage.get(['currentJob', 'local', 'landingTabId', 'canvasURL'])
    const job = current && !['done', 'failed', 'stopped'].includes(current.phase) ? current : null
    const local = job ? stored?.jobId === job.id ? stored : { jobId: job.id } : null
    const started = job && submissionStarted(job, local)
    const pinned = job ? sessionURL(job.sessionUrl || local.sessionURL) : ''
    const entry = sessionURL(canvasURL) || VIDEO_PAGE
    const tabId = job ? local.tabId : landingTabId
    let tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : null
    if (!started && entry !== VIDEO_PAGE && tab?.url !== entry) {
      // Reuse an exact user-bound canvas, without selecting another conversation.
      const matches = await chrome.tabs.query({ url: 'https://www.doubao.com/*' })
      tab = matches.find(candidate => candidate.url === entry) || null
    }
    if (started) {
      // Never turn an uncertain submission into a fresh chat. Restore only an
      // already recorded conversation, or focus the original tab for inspection.
      if (!tab && !pinned) throw new Error('提交结果待确认，请保留或找回原豆包对话。不会打开新任务重复发送。')
      tab = tab ? await chrome.tabs.update(tab.id, { active: true, ...(pinned && tab.url !== pinned ? { url: pinned } : {}) }) : await chrome.tabs.create({ url: pinned, active: true })
    } else if (tab && (tab.url === entry || entry === VIDEO_PAGE && (entryURL(tab.url) || legacyVideoPage(tab.url)))) {
      tab = await chrome.tabs.update(tab.id, { active: true, ...(legacyVideoPage(tab.url) ? { url: entry } : {}) })
    } else {
      tab = await chrome.tabs.create({ url: entry, active: true })
    }
    if (job) await saveLocal({ ...local, ...(started ? { intent: true } : {}), ...(pinned ? { sessionURL: pinned } : {}), tabId: tab.id })
    else await storage.set({ landingTabId: tab.id })
    return { ok: true }
  } finally { working = false }
}
async function references(config, job) {
  const result = []
  for (const reference of job.references) {
    const response = await fetch(`${config.origin}/api/browser-video/jobs/${job.id}/references/${encodeURIComponent(reference.assetId)}`, { credentials: 'omit', headers: { Authorization: `Bearer ${config.token}` }, signal: AbortSignal.timeout(30000) })
    if (!response.ok) throw new Error('读取参考图片失败')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > 5 * 1024 * 1024) throw new Error('参考图片超过 5MB')
    let binary = ''; for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
    result.push({ name: reference.name, mime: reference.mime, base64: btoa(binary) })
  }
  return result
}
async function download(config, job, local) {
  const permission = mediaOrigin(local.videoURL)
  if (!await chrome.permissions.contains({ origins: [permission] })) {
    await saveLocal({ ...local, downloadPermission: permission, errorCode: 'download_permission' }); return
  }
  await saveLocal({ ...local, downloadPermission: null, errorCode: '', transferring: true })
  if (!await chrome.offscreen.hasDocument()) await chrome.offscreen.createDocument({ url: 'transfer.html', reasons: ['BLOBS'], justification: '下载已生成的视频并回传到用户的原画布任务，避免后台休眠中断传输' })
  await chrome.runtime.sendMessage({ target: 'transfer', config, jobId: job.id, videoURL: local.videoURL, params: job.params })
}

async function tick() {
  if (working) return
  working = true
  try {
    const { config, local: stored, canvasURL } = await storage.get(['config', 'local', 'canvasURL'])
    if (!config?.token) return
    const job = await api(config, '/claim')
    await storage.set({ currentJob: job, lastSync: Date.now(), connectionError: '' })
    if (!job) return
    let local = stored?.jobId === job.id ? stored : { jobId: job.id }
    const action = actionFor(job, local)
    if (action === 'reconcile') {
      local = { ...local, intent: true, sessionURL: job.sessionUrl || '' }
      await failAttention(config, job, local, 'uncertain'); return
    }
    if (action === 'attention') return
    if (action === 'prepare') {
      // Work canvases have their own node editor. The chat adapter must never
      // submit a canvas request to the surrounding work conversation.
      if (sessionURL(canvasURL)) {
        if (!local.tabId) { const tab = await chrome.tabs.create({ url: canvasURL, active: false }); local.tabId = tab.id }
        await failAttention(config, job, local, 'page_changed')
        await saveLocal({ ...local, errorCode: 'canvas_adapter' }); return
      }
      if (!local.tabId) { const tab = await chrome.tabs.create({ url: VIDEO_PAGE, active: false }); local.tabId = tab.id; await saveLocal(local); return }
      const tab = await chrome.tabs.get(local.tabId).catch(() => null)
      if (!tab) { local.tabId = null; await saveLocal(local); return }
      if (tab.status !== 'complete') return
      if (legacyVideoPage(tab.url)) { await chrome.tabs.update(tab.id, { url: VIDEO_PAGE }); return }
      if (!entryURL(tab.url)) { await failAttention(config, job, local, 'page_changed'); return }
      // Resolve the current site's visible video skill before reading attachments.
      const entered = await tabCall(local.tabId, 'enter', {})
      if (!entered.ok) { await failAttention(config, job, local, entered.code || 'page_changed'); return }
      const prepared = await tabCall(local.tabId, 'prepare', { job, images: await references(config, job) })
      if (!prepared.ok) { await failAttention(config, job, local, prepared.code || 'page_changed'); return }
      // Persist intent on both sides BEFORE the only click. Neither timeout nor
      // extension/browser restart is permitted to automatically click again.
      local = { ...local, intent: true, prompt: job.prompt, prepared: true }
      await saveLocal(local)
      await report(config, job, 'submitting')
      const result = await tabCall(local.tabId, 'commit', { job })
      if (!result.ok) { await failAttention(config, job, local, 'uncertain'); return }
      local = { ...local, sessionURL: sessionURL(result.sessionURL) }
      await saveLocal(local)
      if (!local.sessionURL) { await failAttention(config, job, local, 'uncertain'); return }
      await report(config, job, 'accepted', { sessionUrl: local.sessionURL }); return
    }
    if (action === 'observe') {
      if (['download', 'result_parameters'].includes(local.errorCode)) return
      if (local.transferring && await chrome.offscreen.hasDocument()) return
      if (!local.sessionURL && job.sessionUrl) { local.sessionURL = job.sessionUrl; await saveLocal(local) }
      if (!local.tabId) {
        if (!sessionURL(local.sessionURL)) return
        const tab = await chrome.tabs.create({ url: local.sessionURL, active: false }); local.tabId = tab.id; await saveLocal(local); return
      }
      const tab = await chrome.tabs.get(local.tabId).catch(() => null)
      if (!tab) { local.tabId = null; await saveLocal(local); return }
      if (tab.status !== 'complete') return
      const observed = await tabCall(local.tabId, 'observe', { job, sessionURL: local.sessionURL })
      if (!observed.ok) { if (job.phase !== 'attention') await failAttention(config, job, local, observed.code || 'uncertain'); return }
      if (!local.sessionURL) { local.sessionURL = sessionURL(observed.sessionURL); await saveLocal(local) }
      if (['submitting', 'attention'].includes(job.phase)) { await report(config, job, 'accepted', { sessionUrl: local.sessionURL }); return }
      if (observed.videoURL) {
        local.videoURL = observed.videoURL; await saveLocal(local)
        if (!['downloading', 'saving'].includes(job.phase)) await report(config, job, 'downloading')
        await download(config, job, local)
      } else if (observed.generating && job.phase === 'accepted') await report(config, job, 'generating')
      else if (observed.failed) await report(config, job, 'failed', { errorCode: 'generation' })
    }
  } catch { await storage.set({ connectionError: '连接暂时中断，系统保留原任务，请检查网页或网络。不会自动重复生成。' }) }
  finally { working = false }
}

chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'video-queue') void tick() })
chrome.runtime.onStartup.addListener(() => { void chrome.alarms.create('video-queue', { periodInMinutes: 0.5 }); void tick() })
chrome.runtime.onInstalled.addListener(() => { void chrome.alarms.create('video-queue', { periodInMinutes: 0.5 }) })
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('')) || message.target === 'transfer') return false
  const run = async () => {
    if (message.type === 'pair') {
      const origin = siteOrigin(message.origin)
      const { config: previous } = await storage.get('config')
      if (previous?.token) {
        let pending
        try { pending = await api(previous, '/claim') } catch (error) { if (error.code !== 60015) throw new Error('请先恢复原网站连接，再更换连接') }
        if (pending) throw new Error('请先完成或停止当前任务，再连接其他网站')
      }
      const paired = await api({ origin }, '/pair', { code: message.code, name: message.name })
      await storage.set({ config: { origin, ...paired }, local: null, currentJob: null }); void tick(); return { ok: true }
    }
    if (message.type === 'status') { const { config, currentJob, local, connectionError, lastSync, canvasURL } = await storage.get(['config', 'currentJob', 'local', 'connectionError', 'lastSync', 'canvasURL']); return { origin: config?.origin, job: currentJob, local, connectionError, lastSync, canvasURL } }
    if (message.type === 'open-page') return openTaskPage()
    if (message.type === 'bind-canvas') {
      if (working) throw new Error('正在同步任务，请稍后再绑定画布')
      working = true
      try {
        const url = sessionURL(message.url)
        if (!url) throw new Error('请填写已创建完成的豆包画布所在会话网址')
        const { currentJob, local } = await storage.get(['currentJob', 'local'])
        if (currentJob && !['done', 'failed', 'stopped'].includes(currentJob.phase) && submissionStarted(currentJob, local?.jobId === currentJob.id ? local : null)) throw new Error('当前任务已经提交，请先完成或停止该任务，再更换画布')
        await storage.set({ canvasURL: url }); return { ok: true }
      } finally { working = false }
    }
    if (message.type === 'inspect-page') {
      const { canvasURL } = await storage.get('canvasURL')
      const url = sessionURL(canvasURL)
      if (!url) throw new Error('请先绑定已创建的豆包画布网址')
      const tabs = await chrome.tabs.query({ url: 'https://www.doubao.com/*' })
      const matches = tabs.filter(tab => tab.url === url && tab.status === 'complete')
      const tab = matches.find(tab => tab.active) || matches[0]
      if (!tab) throw new Error('请先打开已绑定画布，等待画布加载完成后再检查')
      const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageStructure })
      return { report: results[0]?.result }
    }
    if (message.type === 'continue') {
      const { config, currentJob: job, local } = await storage.get(['config', 'currentJob', 'local'])
      if (job?.phase === 'attention' && !submissionStarted(job, local)) { await report(config, job, 'preparing'); await saveLocal({ ...local, errorCode: '' }) }
      if (local && (local.transferring || ['download', 'result_parameters'].includes(local.errorCode))) await saveLocal({ ...local, errorCode: '', transferring: false })
      void tick(); return { ok: true }
    }
    if (message.type === 'disconnect') {
      const { config } = await storage.get('config')
      if (config?.token) {
        let job
        try { job = await api(config, '/claim') } catch (error) { if (error.code !== 60015) throw new Error('网络连接失败，请恢复连接后重试') }
        if (job) throw new Error('请先在画布停止或完成该浏览器任务')
      }
      await storage.remove(['config', 'local', 'currentJob', 'connectionError']); return { ok: true }
    }
    if (message.type === 'transfer-done') {
      const { local } = await storage.get('local')
      if (local?.jobId === message.jobId) await saveLocal({ ...local, returned: true, errorCode: '', transferring: false })
      void tick(); return { ok: true }
    }
    if (message.type === 'transfer-error') {
      const { config, currentJob, local } = await storage.get(['config', 'currentJob', 'local'])
      if (local?.jobId === message.jobId) {
        await saveLocal({ ...local, transferring: false, errorCode: message.errorCode === 'result_parameters' ? 'result_parameters' : 'download' })
        if (currentJob?.id === message.jobId) await report(config, currentJob, 'attention', { errorCode: 'download' })
      }
      return { ok: true }
    }
    if (message.type === 'heartbeat') return { ok: true }
    throw new Error('不支持的操作')
  }
  void run().then(reply).catch(error => reply({ error: error.message })); return true
})
