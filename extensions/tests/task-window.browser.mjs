// Isolated Chromium extension profile: no account, pairing, provider request or
// real generation. Exercise real windows/tabs APIs rather than API mocks.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const extensionPath = fileURLToPath(new URL('../doubao-browser/', import.meta.url))
const profile = await mkdtemp(join(tmpdir(), 'doubao-window-test-'))
let context
try {
  context = await chromium.launchPersistentContext(profile, {
    ...(process.env.EXTENSION_CHROME_PATH ? { executablePath: process.env.EXTENSION_CHROME_PATH } : { channel: 'chromium' }),
    headless: true,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  })
  await context.route('https://www.doubao.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Isolated fixture</title><textarea>keep this draft</textarea>' }))
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker')
  const origin = 'chrome-extension://' + new URL(worker.url()).host
  const page = await context.newPage()
  await page.goto(`${origin}/popup.html`)
  const result = await page.evaluate(async () => {
    const { ensureExecutionWindow, createExecutionTab, executionTabs, preparationTabs } = await import('./task-window.js')
    const { activateTaskTab, prepareTaskTab } = await import('./task-tab.js')
    const main = await chrome.tabs.getCurrent()
    await chrome.windows.update(main.windowId, { focused: true })
    const before = await chrome.windows.get(main.windowId)
    const record = await ensureExecutionWindow()
    const first = await createExecutionTab('https://www.doubao.com/chat/123')
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(onUpdate); reject(Error('fixture did not load')) }, 10000)
      const finish = () => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(onUpdate); resolve() }
      const onUpdate = (id, change) => { if (id === first.id && change.status === 'complete') finish() }
      chrome.tabs.onUpdated.addListener(onUpdate)
      void chrome.tabs.get(first.id).then(tab => { if (tab.status === 'complete') finish() })
    })
    await prepareTaskTab(first, { id: 'fixture' })
    const after = await chrome.windows.get(main.windowId)
    const active = (await chrome.tabs.query({ windowId: main.windowId, active: true }))[0]
    const reused = await ensureExecutionWindow()
    const registered = await executionTabs()
    const beforeMinimized = await chrome.windows.update(record.windowId, { state: 'minimized' })
    let minimizedCode
    try { await createExecutionTab('https://www.doubao.com/chat/456') }
    catch (error) { minimizedCode = error.message }
    const minimized = await chrome.windows.get(record.windowId)
    await activateTaskTab(first)
    const explicit = await chrome.windows.get(record.windowId)
    await chrome.tabs.remove(first.id)
    let closedCode
    try { await preparationTabs({ id: 'fixture' }, { tabId: first.id }, { jobId: 'fixture', tabId: first.id, canvasNodeId: 'original' }) }
    catch (error) { closedCode = error.message }
    await chrome.windows.remove(record.windowId)
    return { sameUserWindowFocus: before.focused && after.focused, sameUserTab: active.id === main.id, separate: first.windowId !== main.windowId, reused: reused.windowId === record.windowId, registered: registered.map(t => t.id), firstId: first.id, minimizedCode, beforeMinimized: beforeMinimized.state, minimized: minimized.state, explicitFocused: explicit.focused, explicitState: explicit.state, closedCode }
  })
  assert.equal(result.sameUserWindowFocus, true)
  assert.equal(result.sameUserTab, true)
  assert.equal(result.separate, true)
  assert.equal(result.reused, true, 'control-page identity must be readable without broad tabs permission')
  assert.deepEqual(result.registered, [result.firstId])
  assert.equal(result.minimizedCode, 'window_minimized')
  assert.equal(result.beforeMinimized, 'minimized')
  assert.equal(result.minimized, 'minimized')
  assert.equal(result.explicitFocused, true)
  assert.equal(result.explicitState, 'normal')
  assert.equal(result.closedCode, 'execution_window')
  console.log('PASS: real extension window isolation, focus preservation, window reuse, minimized state, explicit open and closed-tab pause')
} finally {
  await context?.close()
  assert.ok(resolve(profile).startsWith(resolve(tmpdir()) + '\\doubao-window-test-') || resolve(profile).startsWith(resolve(tmpdir()) + '/doubao-window-test-'))
  await rm(profile, { recursive: true, force: true })
}
