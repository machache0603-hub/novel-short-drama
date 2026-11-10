// Explicit, isolated smoke test: opens the public login page, never submits a
// video, and uses an intentionally invalid site credential (no queue access).
import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import net from 'node:net'
import { ProfileStore } from '../store.mjs'
import { BrowserRuntime, prepareExtension } from '../runtime.mjs'
import { Sessions } from '../sessions.mjs'
import { isDoubaoPage } from '../login-check.mjs'
import { createSupervisor } from '../server.mjs'
import WebSocket from 'ws'

const root = path.resolve(process.argv[2] || '')
assert.match(path.basename(root), /^qa-[a-zA-Z0-9-]+$/)
assert.equal(process.platform, 'linux')
assert.notEqual(process.getuid(), 0)
await mkdir(root, { recursive: true, mode: 0o700 })
const cfg = { dataDir: root, origin: 'https://browser-fixture.invalid', extensionDir: path.resolve(process.argv[3]) }
const store = new ProfileStore(root); await store.init()
const id = 'a'.repeat(24)
const config = { origin: cfg.origin, deviceId: id, scope: 'pool', token: `bv.pool.${id}.${'0'.repeat(64)}` }
await store.save(id, config)
const sessions = new Sessions(store)
await sessions.replace(id, { cookies: 'sessionid=qa-intentionally-invalid-cookie', revision: 0, requestId: 'runtime-cookie-qa-20261108-test' }, async () => {})
const runtime = new BrowserRuntime(cfg, store)
runtime.extension = await prepareExtension(cfg)
let now = Date.now()
const supervisor = await createSupervisor(cfg, runtime, store, { now: () => now, sweepInterval: 20 })
await new Promise(resolve => supervisor.server.listen(0, '127.0.0.1', resolve))
const api = `http://127.0.0.1:${supervisor.server.address().port}`
const call = async (action, body = {}) => {
  const response = await fetch(`${api}/profiles/${id}/${action}`, { method: 'POST', body: JSON.stringify(body) })
  const value = await response.json(); assert.equal(response.status, 200, value.code); return value
}
let report
try {
  assert.equal(await runtime.ready(), true)
  const coldCheck = await call('check-now')
  assert.equal(coldCheck.session.status, 'expired')
  assert.equal(runtime.active, null, '冷启动检查完成后回收浏览器')
  const opened = await call('open', { owner: 1 })
  let active = runtime.active
  assert.equal(active.context.pages().filter(isDoubaoPage).length, 1, '远程打开复用已有豆包页面，兼容重定向')
  assert.equal((await sessions.load(id)).applied, true)
  const blockedCheck = await fetch(`${api}/profiles/${id}/check-now`, { method: 'POST' })
  assert.equal(blockedCheck.status, 409, '远程管理期间不能绕过租约执行检查')
  const greeting = await new Promise((resolve, reject) => {
    const s = net.connect({ path: active.vncSocket })
    s.setTimeout(5000, () => { s.destroy(); reject(new Error('VNC timeout')) })
    s.once('data', b => { s.destroy(); resolve(b.toString()) }); s.once('error', reject)
  })
  assert.match(greeting, /^RFB 003\./)
  const ws = new WebSocket(`${api.replace('http:', 'ws:')}/profiles/${id}/desktop`, { headers: { 'X-Host-Owner': '1', 'X-Host-Session': opened.sessionId } })
  assert.match(await new Promise((resolve, reject) => { ws.once('message', b => resolve(b.toString())); ws.once('error', reject) }), /^RFB 003\./)
  const closed = new Promise(resolve => ws.once('close', resolve))
  const vnc = active.screen.vnc, socket = active.vncSocket
  await call('close', { owner: 1, sessionId: opened.sessionId }); await closed
  assert.equal(runtime.active, active)
  assert.equal(active.vncSocket, null)
  assert.ok(vnc.signalCode !== null || vnc.exitCode !== null)
  await assert.rejects(stat(socket), { code: 'ENOENT' })
  assert.equal((await sessions.load(id)).checkRequested, true)
  assert.equal((await call('check-now')).session.status, 'expired', 'login check still runs after VNC closes')
  const cleanupRecycledBrowser = runtime.active === null
  await call('open', { owner: 1 })
  active = runtime.active
  assert.notEqual(active.screen.vnc.pid, vnc.pid)
  now += 91000
  for (let i = 0; i < 100 && active.screen.vnc; i++) await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(active.screen.vnc, null, 'lease expiry stops the real VNC child')
  assert.equal(runtime.active, active)
  const page = active.context.pages().find(isDoubaoPage) || active.context.pages()[0]
  await page.waitForLoadState('domcontentloaded', { timeout: 45000 }).catch(() => {})
  await page.waitForFunction(() => /登录|手机号|验证码/.test(document.body?.innerText || ''), { timeout: 30000 })
  const visible = await page.locator('body').innerText()
  await page.screenshot({ path: path.join(root, 'doubao-login.png') })
  await page.evaluate(() => localStorage.setItem('mojian-host-smoke', 'preserved'))
  report = { cookieCheck: coldCheck.session.status, ready: true, title: await page.title(), doubaoPage: isDoubaoPage(page), showsLogin: /登录|手机号|验证码/.test(visible), bodyLength: visible.length, vnc: greeting.trim(), unixWebSocketBridge: true, closeStopsVNC: true, expiryStopsVNC: true, checkAfterClose: true, checkBlockedByLease: true, coldCheckReleasesBrowser: true, extension: Boolean(active.extensionID) }
  assert.equal(report.showsLogin, true)
  await runtime.stop()
  const restored = await runtime.start(id, config)
  const second = restored.context.pages().find(isDoubaoPage) || await restored.context.newPage()
  if (!isDoubaoPage(second)) await second.goto('https://www.doubao.com/chat', { waitUntil: 'domcontentloaded' })
  await second.waitForLoadState('domcontentloaded')
  report.persisted = await second.evaluate(() => localStorage.getItem('mojian-host-smoke')) === 'preserved'
  assert.equal(report.persisted, true)
  await second.evaluate(() => localStorage.removeItem('mojian-host-smoke'))
  const popup = await runtime.navigate('extension')
  await popup.waitForLoadState('domcontentloaded')
  await popup.waitForFunction(() => document.querySelector('h1')?.textContent.includes('网站豆包账号池连接'))
  assert.match(await popup.locator('h1').innerText(), /网站豆包账号池连接/)
  report.poolExtension = true
  report.cleanupRecycledBrowser = cleanupRecycledBrowser
  await runtime.stop()
  const checkOnly = await runtime.start(id, config, { checkOnly: true, deadline: Date.now() + 55000 })
  assert.equal(checkOnly.context.pages().length, 1, '检查启动不能恢复之前的多个标签页')
  assert.equal(checkOnly.context.pages()[0].url(), 'about:blank', '检查启动不额外打开首页')
  assert.equal((await runtime.checkSession(id)).status, 'expired')
  report.checkOnlyDoesNotRestoreTabs = true
  // Reuse a persistent profile across an actual unpacked extension upgrade.
  // Synthetic workers never contact the site or process generation tasks.
  await runtime.stop()
  const upgradeSource = path.join(root, 'upgrade-source')
  await mkdir(upgradeSource, { mode: 0o700 })
  const manifest = JSON.parse(await readFile(path.join(cfg.extensionDir, 'manifest.json'), 'utf8'))
  let previousID
  for (const version of ['8.0.1', '8.0.2']) {
    await writeFile(path.join(upgradeSource, 'manifest.json'), JSON.stringify({ ...manifest, version }), { mode: 0o600 })
    await writeFile(path.join(upgradeSource, 'background.js'), `globalThis.fixtureVersion = '${version}'; chrome.runtime.onMessage.addListener((m,s,r)=>r({version:globalThis.fixtureVersion}));`, { mode: 0o600 })
    runtime.extension = await prepareExtension({ ...cfg, extensionDir: upgradeSource })
    const upgraded = await runtime.start(id, config, { checkOnly: true })
    const worker = upgraded.context.serviceWorkers().find(w => w.url().endsWith(`/hosted-worker-${version}.js`))
    assert.ok(worker)
    const updatedConfig = { ...config, token: `bv.pool.${id}.${'1'.repeat(64)}` }
    const configured = await fetch(`${api}/profiles/${id}`, { method: 'PUT', body: JSON.stringify(updatedConfig) })
    assert.equal(configured.status, 200, '活动版本化 worker 可更新配置')
    assert.equal(await worker.evaluate(async () => (await chrome.storage.local.get('config')).config.token), updatedConfig.token)
    if (previousID) assert.equal(upgraded.extensionID, previousID)
    previousID = upgraded.extensionID
    for (let i = 0; i < 20 && await worker.evaluate(() => globalThis.fixtureVersion) !== version; i++) await new Promise(resolve => setTimeout(resolve, 250))
    assert.equal(await worker.evaluate(() => globalThis.fixtureVersion), version, '运行的是新脚本，不能仅以 manifest 版本号判断升级完成')
    if (version === '8.0.1') await worker.evaluate(() => chrome.storage.local.set({ upgradeFixture: 'preserved' }))
    else assert.equal(await worker.evaluate(async () => (await chrome.storage.local.get('upgradeFixture')).upgradeFixture), 'preserved')
    await runtime.stop()
  }
  report.persistentWorkerUpgrade = true
  await writeFile(path.join(root, 'report.json'), JSON.stringify(report), { mode: 0o600 })
  console.log(JSON.stringify(report))
} catch (e) {
  // Fake credentials only in this test; no real users or media are loaded.
  console.error('runtime smoke failed:', e.message)
  throw e
} finally { await supervisor.close() }
