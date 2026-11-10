import { siteOrigin } from './core.js'
import { preparationStatus } from './preparation-status.js'
import { transferStatusLabel } from './video-transfer-state.js'
import { createResumeAction, resumePresentation } from './popup-resume.js'
const $ = id => document.getElementById(id)
let state
let feedback = ''
let feedbackKind = 'error', resumeBusy = false
const showMessage = (message, kind = 'error') => { feedback = message; feedbackKind = kind; $('message').textContent = message; $('message').dataset.kind = kind }
function renderResume() {
  const action = resumePresentation(state, resumeBusy)
  $('resume').textContent = action.label
  $('resume').disabled = action.disabled
  $('resume').setAttribute('aria-busy', String(resumeBusy))
  if (action.permissionRequired) $('status').textContent = '成片回传需要下载权限。请点击“授权并继续回传”，在浏览器提示中允许后自动继续。'
}
const phases = { queued:'排队等待', preparing:'准备参考图和参数', prepared:'本任务已准备，等待整批核对', verified:'本任务已核对，等待整批发送', submitting:'正在提交', accepted:'排队中', generating:'生成中', downloading:'下载与回传视频', saving:'保存视频', attention:'需要在网页确认', done:'已回到画布' }
const notices = { quota_exhausted:'当前账号网页额度不足，请等待额度恢复；网站账号池在确认未提交时会自动更换账号', model_access:'当前账号不具备所选型号权限，请核对管理员账号池设置或选择个人账号可用型号', login:'请在原页面登录豆包', verification:'请在原页面完成验证', parameters:'网页参数不匹配，请核对模型、时长、画幅与分辨率后继续', page_changed:'暂未确认豆包画布控件，请打开原任务页面核对后继续检查，原任务已保留', uncertain:'提交结果待确认，系统不会重复点击发送。请保留原对话后继续检查', retry_unavailable:'未能确认豆包画布的重新生成组件，自动重试已暂停。请在原网页处理后点击继续检查', retry_stalled:'自动重试多次未被豆包受理，本项已暂停。请在原网页核对账号状态后点击继续检查', download:'回传失败，请重试回传；不会重新生成', download_permission:'需要允许访问本次视频下载地址' }
const creationPhases = { discovering: '正在查找可用的豆包画布', checking: '正在检查已有画布', history: '正在检查账号中的已有会话', opening: '没有找到可用画布，正在打开新工作任务', menu: '正在选择创建画布技能', selecting: '正在确认画布创建方式', 'prepare-submit': '正在准备画布创建请求', 'submit-ready': '准备提交画布创建请求', waiting: '等待豆包创建画布', ready: '画布已就绪，正在处理对应视频节点。' }
const creationErrors = { ...notices, canvas_uncertain: '画布创建结果待确认，请保留原任务页面后继续检查，不会重复创建。', canvas_timeout: '画布创建仍未确认完成。可打开原页面查看，再继续检查原任务。', canvas_stopped: '原视频任务已停止，画布等待已暂停。可继续检查原画布，不会重复创建。' }
const creationSteps = { composer: '任务输入框', 'work-entry': '新工作任务入口', 'skills-button': '技能按钮', 'skills-menu': '技能菜单', 'canvas-skill': '创建画布技能', 'select-canvas': '选择画布技能', 'prepare-canvas-submit': '准备画布创建请求', 'submit-canvas': '提交画布创建请求', 'observe-canvas': '确认画布就绪', 'open-canvas': '进入已创建画布', 'check-existing-canvas': '已有画布的可用状态' }
async function send(message) { const result = await chrome.runtime.sendMessage(message); if (result?.error) throw new Error(result.error); return result }
async function refresh() {
  state = await send({ type: 'status' })
  $('pair').hidden = !!state.origin; $('connected').hidden = !state.origin
  $('disconnect').hidden = !state.origin
  $('version').textContent = `版本 ${chrome.runtime.getManifest().version}`
  document.querySelector('h1').textContent = state.scope === 'pool' ? '网站豆包账号池连接' : '豆包个人账号连接'
  const active = state.job && !['done', 'failed', 'stopped'].includes(state.job.phase)
  $('open').textContent = state.scope === 'pool' ? '打开任务页面' : '打开执行窗口'
  $('execution-note').textContent = state.scope === 'pool' ? '网站账号池使用服务器托管浏览器，按原任务准备素材、提交和回传。' : '新任务使用独立执行窗口，不主动抢焦点或恢复最小化窗口。请保持窗口打开；短暂加载、控件未就绪或通信中断会自动重查，沿原节点继续。登录、验证或持续故障时才需要处理。'
  const creation = state.canvasCreation?.jobId === state.job?.id && active ? state.canvasCreation : null
  $('canvas-progress').hidden = !creation
  $('canvas-progress').textContent = creation?.errorCode === 'page_changed' && creationSteps[creation.errorStep]
    ? `未能确认${creationSteps[creation.errorStep]}，请保留原任务页面以便检查。`
    : creationErrors[creation?.errorCode] || preparationStatus({ errorCode: creation?.errorCode }, state.job) || (creation?.phase === 'ready' && creation.reused ? '已复用现有画布。' : creationPhases[creation?.phase]) || ''
  $('site').textContent = state.origin || ''
  $('title').textContent = state.job?.title || '等待画布任务'
  $('status').textContent = !active ? '浏览器已连接，等待网站视频任务' : state.local?.errorCode === 'result_parameters' ? '成片时长、画幅或分辨率与请求不一致，已暂停回传，请核对原视频' : notices[state.local?.errorCode] || phases[state.job?.phase] || '浏览器已连接，等待网站视频任务'
  if (active && state.local?.errorCode === 'canvas_adapter') $('status').textContent = '旧版扩展已暂停此任务。升级后可点击“继续检查”处理原任务。'
  if (active && state.local?.errorStep === 'model-access') $('status').textContent = '当前豆包账号需要升级才能使用所选模型。请在网站结束本次任务，选择账号可用的模型后重新发送。'
  if (active && state.local?.errorCode === 'page_changed' && ['activate-task-page', 'select-video-node', 'create-node'].includes(state.local.errorStep)) $('status').textContent = '视频输入框尚未就绪，任务已暂停。请打开执行窗口，待输入框加载后再点击“继续检查”。原节点已保留，刷新网站不会恢复暂停任务。'
  if (active && state.local?.errorStep === 'content_review') $('status').textContent = '审核不通过，任务已结束。请回本站检查提示词和参考素材，点击任务块的“重试”在原视频节点重新生成。'
  if (active && preparationStatus(state.local, state.job)) $('status').textContent = preparationStatus(state.local, state.job)
  if (active && state.local?.errorCode === 'download_timeout') $('status').textContent = '成片传输长时间没有进展，已暂停。继续检查只恢复本次成片回传，不会重新生成。'
  if (active && !state.local?.errorCode && state.local?.transfer?.state === 'active') $('status').textContent = transferStatusLabel(state.local.transfer)
  if (active && state.job.phase !== 'attention' && !state.local?.errorCode && !creation?.errorCode && (state.local?.automaticRecovery || creation?.recovery || creation?.probeRetries)) $('status').textContent = '正在自动恢复豆包页面，恢复后继续原任务。请保持执行窗口打开，无需重复发送。'
  $('message').textContent = state.connectionError || feedback
  $('message').dataset.kind = state.connectionError ? 'error' : feedbackKind
  renderResume()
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
$('resume').addEventListener('click', createResumeAction({
  getState: () => state, requestPermission: permission => chrome.permissions.request(permission),
  send, refresh, showMessage, setBusy: value => { resumeBusy = value; renderResume() },
}))
$('disconnect').addEventListener('click', () => { void send({ type: 'disconnect' }).then(refresh).catch(error => { $('message').textContent = error.message }) })
void refresh().catch(() => { showMessage('未能读取扩展状态，请关闭并重新打开扩展。') })
setInterval(() => { void refresh().catch(() => {}) }, 2000)
