// Explicit, isolated smoke test: opens the public login page, never submits a
// video, and uses an intentionally invalid site credential (no queue access).
import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import path from 'node:path'
import net from 'node:net'
import { ProfileStore } from '../store.mjs'
import { BrowserRuntime, prepareExtension } from '../runtime.mjs'
import { Sessions } from '../sessions.mjs'

const root = path.resolve(process.argv[2] || '')
assert.match(path.basename(root), /^qa-[a-zA-Z0-9-]+$/)
assert.equal(process.platform, 'linux')
assert.notEqual(process.getuid(), 0)
await mkdir(root, { recursive: true, mode: 0o700 })
const cfg = { dataDir: root, origin: 'https://aivideo.qiongzt.com', extensionDir: path.resolve(process.argv[3]) }
const store = new ProfileStore(root); await store.init()
const id = 'a'.repeat(24)
const config = { origin: cfg.origin, deviceId: id, scope: 'pool', token: `bv.pool.${id}.${'0'.repeat(64)}` }
await store.save(id, config)
const sessions = new Sessions(store)
await sessions.replace(id, { cookies: 'sessionid=qa-intentionally-invalid-cookie', revision: 0, requestId: 'runtime-cookie-qa-20261108-test' }, async () => {})
const runtime = new BrowserRuntime(cfg, store)
runtime.extension = await prepareExtension(cfg)
let report
try {
  assert.equal(await runtime.ready(), true)
  const active = await runtime.start(id, config)
  assert.equal((await sessions.load(id)).applied, true)
  const cookieCheck = await runtime.checkSession(id)
  assert.equal(cookieCheck.status, 'expired')
  await runtime.desktop()
  const greeting = await new Promise((resolve, reject) => {
    const s = net.connect({ port: active.vncPort, host: '127.0.0.1' })
    s.setTimeout(5000, () => { s.destroy(); reject(new Error('VNC timeout')) })
    s.once('data', b => { s.destroy(); resolve(b.toString()) }); s.once('error', reject)
  })
  assert.match(greeting, /^RFB 003\./)
  const page = active.context.pages().find(p => p.url().startsWith('https://www.doubao.com/')) || active.context.pages()[0]
  await page.waitForLoadState('domcontentloaded', { timeout: 45000 }).catch(() => {})
  await page.waitForFunction(() => /登录|手机号|验证码/.test(document.body?.innerText || ''), { timeout: 30000 })
  const visible = await page.locator('body').innerText()
  await page.screenshot({ path: path.join(root, 'doubao-login.png') })
  await page.evaluate(() => localStorage.setItem('mojian-host-smoke', 'preserved'))
  report = { cookieCheck: cookieCheck.status, ready: true, title: await page.title(), doubaoPage: page.url().startsWith('https://www.doubao.com/'), showsLogin: /登录|手机号|验证码/.test(visible), bodyLength: visible.length, vnc: greeting.trim(), extension: Boolean(active.extensionID) }
  assert.equal(report.showsLogin, true)
  await runtime.stop()
  const restored = await runtime.start(id, config)
  const second = restored.context.pages().find(p => p.url().startsWith('https://www.doubao.com/')) || await restored.context.newPage()
  if (!second.url().startsWith('https://www.doubao.com/')) await second.goto('https://www.doubao.com/chat', { waitUntil: 'domcontentloaded' })
  await second.waitForLoadState('domcontentloaded')
  report.persisted = await second.evaluate(() => localStorage.getItem('mojian-host-smoke')) === 'preserved'
  assert.equal(report.persisted, true)
  await second.evaluate(() => localStorage.removeItem('mojian-host-smoke'))
  const popup = await runtime.navigate('extension')
  await popup.waitForLoadState('domcontentloaded')
  await popup.waitForFunction(() => document.querySelector('h1')?.textContent.includes('网站豆包账号池连接'))
  assert.match(await popup.locator('h1').innerText(), /网站豆包账号池连接/)
  report.poolExtension = true
  await writeFile(path.join(root, 'report.json'), JSON.stringify(report), { mode: 0o600 })
  console.log(JSON.stringify(report))
} catch (e) {
  // Fake credentials only in this test; no real users or media are loaded.
  console.error('runtime smoke failed:', e.message)
  throw e
} finally { await runtime.stop() }
