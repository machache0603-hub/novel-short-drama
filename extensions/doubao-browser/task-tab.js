// 仅供用户显式“打开页面”和服务器托管浏览器调用。个人任务自动步骤不抢焦点。
export async function activateTaskTab(tab) {
  await chrome.tabs.update(tab.id, { active: true })
  const window = await chrome.windows.get(tab.windowId)
  await chrome.windows.update(tab.windowId, { focused: true, ...(window.state === 'minimized' ? { state: 'normal' } : {}) })
}

export async function prepareTaskTab(tab, job) {
  if (job?.pool) await activateTaskTab(tab)
}
