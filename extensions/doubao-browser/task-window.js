import { entryURL, sessionURL } from './core.js'
import { preparationError } from './preparation-errors.js'

const usable = tab => tab && (entryURL(tab.url) || sessionURL(tab.url))
const missingWindow = () => preparationError('execution_window', 'execution-window')
const read = async () => (await chrome.storage.local.get('executionWindow')).executionWindow
const save = executionWindow => chrome.storage.local.set({ executionWindow })
const getTab = id => chrome.tabs.get(id).catch(() => null)

// 扩展自己的控制页作为窗口标识，不能只信任重启后可能复用的 windowId。
async function findWindow(record) {
  if (!record?.marker) return null
  const matches = (await chrome.tabs.query({})).filter(tab => tab.url === record.marker || tab.pendingUrl === record.marker)
  if (matches.length > 1) throw missingWindow()
  if (!matches.length) return null
  const anchor = matches[0]
  const window = await chrome.windows.get(anchor.windowId)
  if (window.incognito || window.type !== 'normal') throw missingWindow()
  return { ...record, windowId: window.id, anchorTabId: anchor.id }
}

export async function ensureExecutionWindow(jobId) {
  const record = await read()
  const found = await findWindow(record)
  if (found) {
    const ready = { ...found, creating: false, ...(jobId ? { jobId } : {}) }
    await save(ready); return ready
  }
  // 创建回执丢失时先找同一个标识，不能每次轮询都再开一个窗口。
  // 也覆盖刚创建控制页、尚未登记豆包标签时被关闭的窗口。
  if (record?.creating || jobId && record?.jobId === jobId) throw missingWindow()
  const next = { marker: chrome.runtime.getURL('popup.html') + '#execution-' + crypto.randomUUID(), creating: true, tabIds: [], ...(jobId ? { jobId } : {}) }
  await save(next)
  try {
    const window = await chrome.windows.create({ url: next.marker, type: 'normal', incognito: false, focused: false, width: 1280, height: 900 })
    const ready = { ...next, creating: false, windowId: window.id, anchorTabId: window.tabs?.find(tab => tab.url === next.marker || tab.pendingUrl === next.marker)?.id }
    await save(ready)
    return ready
  } catch { throw missingWindow() }
}

// 仅显式打开/继续允许再次核对一次未确认的窗口创建，不触碰生成检查点。
export async function retryExecutionWindow() {
  const record = await read()
  if (record?.creating && !await findWindow(record)) await save({ ...record, creating: false, jobId: null })
}

async function registeredTabs(record) {
  const tabs = await chrome.tabs.query({ windowId: record.windowId, url: 'https://www.doubao.com/*' })
  return tabs.filter(tab => record.tabIds?.includes(tab.id) && usable(tab))
}

export async function createExecutionTab(url, { userInitiated = false } = {}) {
  const record = await ensureExecutionWindow()
  const window = await chrome.windows.get(record.windowId)
  // Chromium may restore a minimized window even when creating an inactive tab.
  // Pause automatic new-page work; explicit Open is allowed to restore it.
  if (window.state === 'minimized' && !userInitiated) throw preparationError('window_minimized', 'execution-window')
  // 只在不占焦点的专用窗口内选中新标签；绝不切换用户正在操作的标签。
  const tab = await chrome.tabs.create({ windowId: record.windowId, url, active: !window.focused && window.state !== 'minimized' })
  await save({ ...record, creating: false, tabIds: [...new Set([...(record.tabIds || []), tab.id])] })
  return tab
}

export async function executionTabs() {
  const record = await findWindow(await read())
  return record ? registeredTabs(record) : []
}

export async function preparationTabs(job, state, local) {
  if (job.pool) return {
    getTab, listTabs: () => chrome.tabs.query({ url: 'https://www.doubao.com/*' }),
    createTab: url => chrome.tabs.create({ url, active: false }),
    navigateProbe: (id, url) => chrome.tabs.update(id, { url, active: false }),
  }
  const ids = [...new Set([state.tabId, state.probeTabId, state.historyTabId, local?.jobId === job.id ? local.tabId : null].filter(id => Number.isInteger(id)))]
  const bound = (await Promise.all(ids.map(getTab))).filter(Boolean)
  if (ids.length && !bound.length) throw missingWindow()
  if (local?.jobId === job.id && (local.canvasNodeId || local.nodeCreateIntent || local.intent) && local.tabId && !bound.some(tab => tab.id === local.tabId)) throw missingWindow()
  if (bound.length) {
    // 已有准备/提交任务不移动、刷新或复制原标签。只操作该任务记录的标签。
    const primary = bound.find(tab => tab.id === state.tabId) || bound[0]
    return {
      getTab,
      listTabs: async () => (await Promise.all(ids.map(getTab))).filter(usable),
      createTab: async url => {
        // 新增探测页也保持在原任务窗口，避免升级时迁移未确认的创建操作。
        const record = await findWindow(await read())
        const window = record?.windowId === primary.windowId ? await chrome.windows.get(primary.windowId) : null
        const state = window || await chrome.windows.get(primary.windowId)
        if (state.state === 'minimized') throw preparationError('window_minimized', 'execution-window')
        const tab = await chrome.tabs.create({ windowId: primary.windowId, url, active: !!window && !window.focused && window.state !== 'minimized' })
        if (record?.windowId === tab.windowId) await save({ ...record, tabIds: [...new Set([...(record.tabIds || []), tab.id])] })
        return tab
      },
      navigateProbe: (id, url) => chrome.tabs.update(id, { url }),
    }
  }
  await ensureExecutionWindow(job.id)
  return { getTab, listTabs: executionTabs, createTab: createExecutionTab, navigateProbe: (id, url) => chrome.tabs.update(id, { url }) }
}

// 页面冻结时也须结束扩展等待；提交/创建意图已经持久化，超时只续查原操作。
export async function pageReply(operation, timeout = 45000) {
  let timer
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(preparationError('page_connection', 'check-canvas')), timeout)
      timer.unref?.()
    })])
  } finally { clearTimeout(timer) }
}
