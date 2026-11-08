import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { ensureExecutionWindow, createExecutionTab, executionTabs, preparationTabs, retryExecutionWindow, pageReply } from '../doubao-browser/task-window.js'
import { prepareTaskTab } from '../doubao-browser/task-tab.js'

const home = 'https://www.doubao.com/chat/'
function harness() {
  const values = {}, calls = []
  const windows = new Map([[1, { id: 1, type: 'normal', focused: true, state: 'normal' }]])
  const tabs = new Map([[10, { id: 10, windowId: 1, url: 'https://canvas.example/', active: true, status: 'complete' }], [11, { id: 11, windowId: 1, url: home + '123', active: false, status: 'complete' }]])
  let serial = 20, lostCreate = false, failedCreate = false
  const api = {
    storage: { local: { get: async key => ({ [key]: structuredClone(values[key]) }), set: async patch => Object.assign(values, structuredClone(patch)) } },
    runtime: { getURL: path => 'chrome-extension://fixture/' + path },
    windows: {
      get: async id => { if (!windows.has(id)) throw Error('closed'); return { ...windows.get(id) } },
      create: async options => {
        calls.push(['window.create', options]); assert.equal(options.focused, false)
        if (failedCreate) throw Error('not created')
        const window = { id: ++serial, type: 'normal', focused: false, state: 'normal', incognito: false }
        windows.set(window.id, window)
        const tab = { id: ++serial, windowId: window.id, url: options.url, active: true, status: 'complete' }; tabs.set(tab.id, tab)
        if (lostCreate) throw Error('response lost')
        return { ...window, tabs: [tab] }
      },
      update: async (...args) => { calls.push(['window.update', ...args]); assert.fail('automatic personal work must never focus or restore a window') },
    },
    tabs: {
      query: async q => [...tabs.values()].filter(t => (!q.windowId || t.windowId === q.windowId) && (!q.url || t.url.startsWith('https://www.doubao.com/'))).map(t => ({ ...t })),
      get: async id => { if (!tabs.has(id)) throw Error('closed'); return { ...tabs.get(id) } },
      create: async options => {
        assert.ok(windows.has(options.windowId)); calls.push(['tab.create', options])
        if (options.active) for (const t of tabs.values()) if (t.windowId === options.windowId) t.active = false
        const tab = { id: ++serial, ...options, status: 'complete' }; tabs.set(tab.id, tab); return { ...tab }
      },
      update: async (id, patch) => { calls.push(['tab.update', id, patch]); Object.assign(tabs.get(id), patch); return { ...tabs.get(id) } },
    },
  }
  globalThis.chrome = api
  return { api, values, calls, windows, tabs, loseCreate: () => { lostCreate = true }, failCreate: value => { failedCreate = value }, windowCount: () => calls.filter(c => c[0] === 'window.create').length }
}

test('new personal work uses one owned window and never touches the user window or its Doubao tab', async () => {
  const h = harness(), before = structuredClone(h.windows.get(1)), tabBefore = structuredClone(h.tabs.get(10))
  const io = await preparationTabs({ id: 'one' }, {}, null)
  assert.deepEqual(await io.listTabs(), [], 'user Doubao tab is not adopted')
  const tab = await io.createTab(home)
  assert.notEqual(tab.windowId, 1); assert.equal(tab.active, true)
  await prepareTaskTab(tab, { id: 'one' })
  const later = await preparationTabs({ id: 'two' }, {}, null)
  assert.deepEqual((await later.listTabs()).map(t => t.id), [tab.id])
  assert.equal(h.windowCount(), 1)
  assert.deepEqual(h.windows.get(1), before); assert.deepEqual(h.tabs.get(10), tabBefore)
  assert.equal(h.calls.some(c => c[0] === 'window.update' || c[0] === 'tab.update'), false)
})

test('window identity survives lost creation replies and stale numeric window IDs', async () => {
  const h = harness(); h.loseCreate()
  await assert.rejects(ensureExecutionWindow(), /execution_window/)
  h.values.executionWindow.windowId = 1
  const recovered = await ensureExecutionWindow()
  assert.notEqual(recovered.windowId, 1); assert.equal(h.windowCount(), 1)
  assert.equal(h.values.executionWindow.creating, false)
  assert.equal((await ensureExecutionWindow()).windowId, recovered.windowId)
})

test('unconfirmed creation pauses until explicit recovery instead of opening windows repeatedly', async () => {
  const h = harness(); h.failCreate(true)
  await assert.rejects(ensureExecutionWindow(), /execution_window/)
  h.failCreate(false)
  await assert.rejects(ensureExecutionWindow(), /execution_window/)
  assert.equal(h.windowCount(), 1)
  await retryExecutionWindow()
  await ensureExecutionWindow()
  assert.equal(h.windowCount(), 2)
})

test('legacy preparation keeps its exact tab without creating, moving or activating another', async () => {
  const h = harness(), state = { tabId: 11, phase: 'ready', sessionURL: home + '123' }
  const io = await preparationTabs({ id: 'old' }, state, { jobId: 'old', tabId: 11, canvasNodeId: 'original-node', nodeCreateIntent: true })
  assert.deepEqual((await io.listTabs()).map(t => t.id), [11])
  await prepareTaskTab(await io.getTab(11), { id: 'old' })
  assert.equal(h.calls.length, 0)
  h.tabs.delete(11)
  await assert.rejects(preparationTabs({ id: 'old' }, state, { jobId: 'old', tabId: 11, canvasNodeId: 'original-node' }), /execution_window/)
  assert.equal(h.windowCount(), 0)
})

test('a missing video tab is not replaced by an unrelated surviving discovery tab', async () => {
  const h = harness()
  await assert.rejects(preparationTabs({ id: 'one' }, { tabId: 999, historyTabId: 11 }, { jobId: 'one', tabId: 999, nodeCreateIntent: true }), /execution_window/)
  assert.equal(h.calls.length, 0)
})

test('focused and minimized execution windows are never restored or have the current tab replaced', async () => {
  const h = harness(), record = await ensureExecutionWindow()
  h.windows.get(record.windowId).focused = true
  const first = await createExecutionTab(home)
  assert.equal(first.active, false)
  h.windows.get(record.windowId).focused = false; h.windows.get(record.windowId).state = 'minimized'
  await assert.rejects(createExecutionTab(home + '123'), /window_minimized/)
  await prepareTaskTab(first, { id: 'one' })
  assert.equal(h.windows.get(record.windowId).state, 'minimized')
  const second = await createExecutionTab(home + '123', { userInitiated: true })
  assert.equal(second.active, false)
  assert.deepEqual((await executionTabs()).map(t => t.id), [first.id, second.id])
})

test('slow control-page loading does not create another window', async () => {
  const h = harness(), record = await ensureExecutionWindow(), anchor = h.tabs.get(record.anchorTabId)
  anchor.pendingUrl = anchor.url; anchor.url = ''
  await ensureExecutionWindow()
  assert.equal(h.windowCount(), 1)
})

test('closing a new execution window before its first provider tab pauses the same job', async () => {
  const h = harness()
  await preparationTabs({ id: 'one' }, {}, null)
  const record = h.values.executionWindow
  h.tabs.delete(record.anchorTabId); h.windows.delete(record.windowId)
  await assert.rejects(preparationTabs({ id: 'one' }, {}, null), /execution_window/)
  assert.equal(h.windowCount(), 1, 'automatic checks cannot reopen a deliberately closed window')
  await preparationTabs({ id: 'two' }, {}, null)
  assert.equal(h.windowCount(), 2, 'a distinct new job can open its own execution window')
})

test('frozen page replies have a bounded wait and do not dispatch again', async () => {
  let sends = 0
  const operation = () => { sends++; return new Promise(() => {}) }
  await Promise.all([assert.rejects(pageReply(operation(), 10), /page_connection/), wait(20)])
  assert.equal(sends, 1)
})
