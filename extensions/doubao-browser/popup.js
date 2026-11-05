import { siteOrigin, VIDEO_PAGE } from './core.js'
const $ = id => document.getElementById(id)
let state
const phases = { queued:'排队等待', preparing:'准备参考图和参数', submitting:'正在提交', accepted:'排队中', generating:'生成中', downloading:'下载与回传视频', saving:'保存视频', attention:'需要在网页确认', done:'已回到画布' }
const notices = { login:'请在原页面登录豆包', verification:'请在原页面完成验证', parameters:'网页参数不匹配，请核对模型、时长、画幅与分辨率后继续', page_changed:'未能确认网页控件，请保持原任务页面并核对页面布局', uncertain:'提交结果待确认，系统不会重复点击发送。请保留原对话后继续检查', download:'回传失败，请重试回传；不会重新生成', download_permission:'需要允许访问本次视频下载地址' }
async function send(message) { const result = await chrome.runtime.sendMessage(message); if (result?.error) throw new Error(result.error); return result }
async function refresh() {
  state = await send({ type: 'status' })
  $('pair').hidden = !!state.origin; $('connected').hidden = !state.origin
  $('disconnect').hidden = !state.origin
  $('site').textContent = state.origin || ''
  $('title').textContent = state.job?.title || '等待画布任务'
  $('status').textContent = state.local?.errorCode === 'result_parameters' ? '成片时长、画幅或分辨率与请求不一致，已暂停回传，请核对原视频' : notices[state.local?.errorCode] || phases[state.job?.phase] || '浏览器已连接，可以回画布选择个人账号模型'
  $('message').textContent = state.connectionError || ''
  $('permission').hidden = !state.local?.downloadPermission
}
$('pair').addEventListener('submit', async event => {
  event.preventDefault()
  try {
    const [rawOrigin, code] = $('connection').value.trim().split(/\s+/)
    const origin = siteOrigin(rawOrigin)
    if (!code) throw new Error('请粘贴完整的网站地址和连接码')
    if (!await chrome.permissions.request({ origins: [`${origin}/*`] })) throw new Error('需要允许扩展连接你的画布网站')
    await send({ type: 'pair', origin, code, name: $('name').value }); $('connection').value = ''; await refresh()
  } catch (error) { $('message').textContent = error.message }
})
$('open').addEventListener('click', async () => {
  if (state?.local?.tabId) { try { await chrome.tabs.update(state.local.tabId, { active: true }); return } catch { /* Closed tab. */ } }
  await chrome.tabs.create({ url: state?.local?.sessionURL || VIDEO_PAGE, active: true })
})
$('resume').addEventListener('click', () => { void send({ type: 'continue' }).then(refresh).catch(error => { $('message').textContent = error.message }) })
$('disconnect').addEventListener('click', () => { void send({ type: 'disconnect' }).then(refresh).catch(error => { $('message').textContent = error.message }) })
$('permission').addEventListener('click', async () => { if (state.local?.downloadPermission && await chrome.permissions.request({ origins: [state.local.downloadPermission] })) { await send({ type: 'continue' }); await refresh() } })
void refresh()
setInterval(() => { void refresh().catch(() => {}) }, 2000)
