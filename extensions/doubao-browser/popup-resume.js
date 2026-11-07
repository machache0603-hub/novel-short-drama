import { mediaOrigin } from './core.js'

const terminal = ['done', 'failed', 'stopped']
export function resumePresentation(state, busy = false) {
  const active = !!state?.job && !terminal.includes(state.job.phase)
  const permissionRequired = active && !!state.local?.downloadPermission
  return {
    disabled: busy || !active,
    permissionRequired,
    label: busy ? '正在处理…' : permissionRequired ? '授权并继续回传' : '继续检查 / 重试回传',
  }
}

export function createResumeAction({ getState, requestPermission, send, refresh, showMessage, setBusy }) {
  let busy = false
  return async () => {
    if (busy) return
    const state = getState()
    if (resumePresentation(state).disabled) { showMessage('当前没有需要继续的任务。', 'info'); return }
    const jobId = state.job.id, attempt = state.job.attempt || 0
    const permission = state.local?.downloadPermission
    let stage = 'permission'
    busy = true; setBusy(true)
    try {
      if (permission) {
        if (permission !== mediaOrigin(permission) || new URL(permission).hostname.includes('*')) {
          showMessage('下载授权信息已失效，请重新打开原任务页面，再继续检查。'); return
        }
        showMessage('请在浏览器的授权提示中点击允许，随后自动恢复成片回传。', 'info')
        // 必须在本次点击内直接申请，不能先等待消息或权限查询而丢失用户手势。
        if (!await requestPermission({ origins: [permission] })) {
          showMessage('尚未获得下载权限，任务保持暂停。点击“授权并继续回传”可再次申请。'); return
        }
      }
      const current = getState()
      if (resumePresentation(current).disabled || current.job.id !== jobId || (current.job.attempt || 0) !== attempt || (current.local?.downloadPermission && current.local.downloadPermission !== permission)) {
        showMessage('任务状态已变化，请查看当前任务后再继续。'); await refresh().catch(() => {}); return
      }
      stage = 'resume'
      await send({ type: 'continue', jobId, attempt })
      showMessage('已继续检查原任务；已有成片只恢复回传，不会重新生成。', 'info')
      await refresh().catch(() => {})
    } catch {
      showMessage(stage === 'permission'
        ? '未能申请下载权限，请关闭并重新打开扩展，再点击“授权并继续回传”。'
        : '继续检查未成功，请重新打开扩展核对连接和任务状态后重试。')
    } finally { busy = false; setBusy(false) }
  }
}
