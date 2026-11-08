import test from 'node:test'
import assert from 'node:assert/strict'

test('open page repairs an unsubmitted legacy entry and preserves submitted conversations', async () => {
  const values = {}; const tabs = new Map(); const created = []; const updated = []; let listener; let sequence = 1
  globalThis.chrome = {
    storage: { local: {
      get: async keys => Object.fromEntries((typeof keys === 'string' ? [keys] : keys).map(k => [k, structuredClone(values[k])])),
      set: async v => Object.assign(values, structuredClone(v)), setAccessLevel: async () => {},
    } },
    alarms: { onAlarm: { addListener() {} } },
    runtime: { id: 'fixture', getURL: path => `chrome-extension://fixture/${path}`, onStartup: { addListener() {} }, onInstalled: { addListener() {} }, onMessage: { addListener: fn => { listener = fn } } },
    windows: {
      create: async options => { assert.equal(options.focused, false); tabs.set(8000, { id: 8000, url: options.url, windowId: 20 }); return { id: 20, tabs: [tabs.get(8000)] } },
      get: async () => ({ id: 20, type: 'normal', focused: false, state: 'normal' }), update: async () => {},
    },
    tabs: {
      get: async id => { if (!tabs.has(id)) throw new Error('closed'); return { ...tabs.get(id) } },
      query: async options => [...tabs.values()].filter(tab => !options.url || tab.url.startsWith('https://www.doubao.com/')),
      create: async options => { const tab = { id: sequence++, windowId: 20, ...options }; tabs.set(tab.id, tab); created.push(options); return tab },
      update: async (id, options) => { assert.ok(tabs.has(id)); const tab = { ...tabs.get(id), ...options }; tabs.set(id, tab); updated.push(options); return tab },
    },
  }
  await import('../doubao-browser/background.js')
  const message = value => new Promise(resolve => listener(value, { id: 'fixture', url: 'chrome-extension://fixture/popup.html' }, resolve))
  const open = () => message({ type: 'open-page' })
  assert.equal((await open()).ok, true)
  assert.equal(created[0].url, 'https://www.doubao.com/chat/')
  await open(); assert.equal(created.length, 1)

  values.currentJob = { id: 'one', phase: 'attention' }
  values.local = { jobId: 'one', tabId: 1, errorCode: 'page_changed' }
  tabs.get(1).url = 'https://www.doubao.com/chat/create-video'
  await open()
  assert.equal(tabs.get(1).url, 'https://www.doubao.com/chat/')
  assert.equal(values.local.tabId, 1)
  assert.equal(created.length, 1)

  values.currentJob = { id: 'one', phase: 'attention', submissionStarted: true, sessionUrl: 'https://www.doubao.com/chat/original' }
  tabs.get(1).url = 'https://www.doubao.com/chat/create-video'
  await open()
  assert.equal(tabs.get(1).url, values.currentJob.sessionUrl)
  assert.equal(values.local.intent, true)
  tabs.delete(1)
  await open()
  assert.equal(created.at(-1).url, 'https://www.doubao.com/chat/original')
  assert.equal(values.local.tabId, 2)

  values.currentJob = { id: 'unknown', phase: 'attention', submissionStarted: true }
  values.local = { jobId: 'unknown', tabId: 2, intent: true }
  tabs.get(2).url = 'https://www.doubao.com/chat/create-video'
  const before = created.length
  await open()
  assert.equal(tabs.get(2).url, 'https://www.doubao.com/chat/create-video', 'unknown submission must not navigate away')
  assert.equal(updated.at(-1).url, undefined)
  tabs.delete(2)
  assert.match((await open()).error, /提交结果待确认/)
  assert.equal(created.length, before, 'no fresh task is opened after uncertain submission')
  assert.ok((await message({ type: 'bind-canvas', url: 'https://www.doubao.com/chat/new-canvas' })).error)
  values.currentJob = null; values.local = null
  assert.match((await message({ type: 'bind-canvas', url: 'https://www.doubao.com/chat/my-canvas' })).error, /网站视频任务块/)
  // Previously recorded canvas URLs remain inspectable after upgrading.
  values.canvasURL = 'https://www.doubao.com/chat/my-canvas'
  tabs.set(99, { id: 99, url: values.canvasURL, active: true })
  await open()
  assert.equal(created.length, before, 'inspection reuses the exact recorded canvas tab')
  assert.equal(values.landingTabId, 99)
  assert.ok((await message({ type: 'bind-canvas', url: 'https://other.example/chat/123' })).error)
})
