import { siteOrigin } from './core.js'
const $ = id => document.getElementById(id)
let state
let canvasInputInitialized = false
let previousCanvasURL = ''
let feedback = ''
const showMessage = message => { feedback = message; $('message').textContent = message }
const phases = { queued:'排队等待', preparing:'准备参考图和参数', submitting:'正在提交', accepted:'排队中', generating:'生成中', downloading:'下载与回传视频', saving:'保存视频', attention:'需要在网页确认', done:'已回到画布' }
const notices = { login:'请在原页面登录豆包', verification:'请在原页面完成验证', parameters:'网页参数不匹配，请核对模型、时长、画幅与分辨率后继续', page_changed:'未能确认网页控件，请保持原任务页面并核对页面布局', uncertain:'提交结果待确认，系统不会重复点击发送。请保留原对话后继续检查', download:'回传失败，请重试回传；不会重新生成', download_permission:'需要允许访问本次视频下载地址' }
const creationPhases = { opening: '正在打开新工作任务', menu: '正在选择创建画布技能', selecting: '正在确认画布创建方式', 'prepare-submit': '正在准备画布创建请求', 'submit-ready': '准备提交画布创建请求', waiting: '等待豆包创建画布', ready: '画布已创建，实际会话地址已记录。视频节点适配仍待完成。' }
const creationErrors = { ...notices, canvas_uncertain: '画布创建结果待确认，请保留原任务页面后继续检查，不会重复创建。', canvas_timeout: '画布创建仍未确认完成。可打开原页面查看，再继续检查原任务。', canvas_stopped: '原视频任务已停止，画布等待已暂停。可继续检查原画布，不会重复创建。' }
async function send(message) { const result = await chrome.runtime.sendMessage(message); if (result?.error) throw new Error(result.error); return result }
async function refresh() {
  state = await send({ type: 'status' })
  $('pair').hidden = !!state.origin; $('connected').hidden = !state.origin
  $('disconnect').hidden = !state.origin
  $('version').textContent = `版本 ${chrome.runtime.getManifest().version}`
  $('open').textContent = state.job && !['done', 'failed', 'stopped'].includes(state.job.phase) ? '打开任务页面' : state.canvasURL ? '打开已绑定画布' : '打开豆包首页'
  const canvasURL = state.canvasCreation?.sessionURL || state.canvasURL || ''
  if (!canvasInputInitialized || $('canvas-url').value === previousCanvasURL) { $('canvas-url').value = canvasURL; canvasInputInitialized = true }
  previousCanvasURL = canvasURL
  $('create-canvas').disabled = !!state.canvasCreation && state.canvasCreation.phase !== 'ready'
  $('canvas-progress').textContent = creationErrors[state.canvasCreation?.errorCode] || creationPhases[state.canvasCreation?.phase] || '尚未创建画布'
  $('site').textContent = state.origin || ''
  $('title').textContent = state.job?.title || '等待画布任务'
  $('status').textContent = state.local?.errorCode === 'result_parameters' ? '成片时长、画幅或分辨率与请求不一致，已暂停回传，请核对原视频' : notices[state.local?.errorCode] || phases[state.job?.phase] || '浏览器已连接，可以回画布选择个人账号模型'
  if (state.local?.errorCode === 'canvas_adapter') $('status').textContent = '工作画布已就绪，视频节点适配尚未完成，当前视频任务已暂停。'
  $('message').textContent = state.connectionError || feedback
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
  } catch (error) { showMessage(error.message) }
})
$('open').addEventListener('click', async () => {
  $('open').disabled = true
  try { await send({ type: 'open-page' }); await refresh() } catch (error) { showMessage(error.message) }
  finally { $('open').disabled = false }
})
$('bind-canvas').addEventListener('click', async () => {
  try { await send({ type: 'bind-canvas', url: $('canvas-url').value.trim() }); showMessage('画布已绑定，可以打开并检查页面。'); await refresh() } catch (error) { showMessage(error.message) }
})
$('create-canvas').addEventListener('click', async () => {
  $('create-canvas').disabled = true
  try { await send({ type: 'create-canvas' }); showMessage('已开始自动创建，请保持浏览器运行。'); await refresh() } catch (error) { showMessage(error.message); await refresh() }
})
$('inspect').addEventListener('click', async () => {
  $('inspect').disabled = true
  try {
    const { report } = await send({ type: 'inspect-page' })
    if (!report) throw new Error('未读取到页面结构，请等待画布完成加载后重试')
    $('report').value = JSON.stringify({ extensionVersion: chrome.runtime.getManifest().version, ...report }, null, 2)
    $('diagnostics').hidden = false; showMessage('检查完成，未发送或生成任何内容。')
  } catch (error) { showMessage(error.message) }
  finally { $('inspect').disabled = false }
})
$('copy-report').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('report').value); showMessage('检查结果已复制。') } catch { $('report').select(); showMessage('请按 Ctrl+C 复制检查结果。') }
})
$('resume').addEventListener('click', () => { void send({ type: 'continue' }).then(refresh).catch(error => { $('message').textContent = error.message }) })
$('disconnect').addEventListener('click', () => { void send({ type: 'disconnect' }).then(refresh).catch(error => { $('message').textContent = error.message }) })
$('permission').addEventListener('click', async () => { if (state.local?.downloadPermission && await chrome.permissions.request({ origins: [state.local.downloadPermission] })) { await send({ type: 'continue' }); await refresh() } })
void refresh()
setInterval(() => { void refresh().catch(() => {}) }, 2000)
