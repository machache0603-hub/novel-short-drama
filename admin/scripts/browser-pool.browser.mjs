// Browser 插件未提供，使用隔离 Playwright 页面与模拟 API；不连接真实账号或发起生成。
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
const { WebSocketServer } = await import('../../services/doubao-host/node_modules/ws/wrapper.mjs')
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')
const fixture = http.createServer(async (req, res) => {
  const route = new URL(req.url, 'http://localhost').pathname
  const relative = route.startsWith('/admin/assets/') ? route.slice('/admin/'.length) : 'index.html'
  const file = path.resolve(dist, relative)
  try {
    assert.ok(file.startsWith(dist + path.sep))
    res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html')
    res.end(await readFile(file))
  } catch { res.writeHead(404); res.end() }
})
const websocket = new WebSocketServer({ server: fixture })
await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve))
const testURL = `http://127.0.0.1:${fixture.address().port}/admin/`
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
const errors = []
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text()) })
const pool = { enabled: false, concurrency: 1, revision: 1, prices: {}, timezone: 'Asia/Shanghai', nextReset: '2026-11-08T00:00:00+08:00', queued: 3, active: 1, accounts: [
  { id: 'a', name: '账号一', enabled: true, dailyLimit: 3, priority: 1, models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: true, status: '可用', submitted: 1, reserved: 0, remaining: 2, canvasCache: { url: 'https://www.doubao.com/chat/123', revision: 1 } },
  { id: 'b', name: '账号二', enabled: false, dailyLimit: 2, priority: 2, models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: true, status: '已停用', submitted: 2, reserved: 0, remaining: 0, canvasCache: { url: '', revision: 0 } },
] }
let settingsWrites = 0, accountWrites = 0, cookieWrites = 0, cookieReads = 0, cookieChecks = 0
const fakeCookie = [{ name: 'sessionid', value: 'qa-only-not-a-real-secret', domain: '.doubao.com', path: '/', secure: true, httpOnly: true }]
const cookieState = new Map()
const validSession = { revision: 1, source: 'cookie', status: 'valid', cookieCount: 1, updatedAt: Date.now(), checkedAt: Date.now(), expiresAt: 0, checkRequested: false, nextCheckAt: Date.now() + 1800000 }
const cloudID = 'a'.repeat(24)
let cloudCreates = 0, remoteCloses = 0
const remoteTrace = []
await page.route('**/api/**', async route => {
  const request = route.request(), url = new URL(request.url()), method = request.method()
  if (!url.pathname.startsWith('/api/')) return route.continue()
  let data
  if (url.pathname === '/api/admin/me') data = { id: 1, role: 'admin', nickname: '测试管理员', createdAt: '' }
  else if (url.pathname === '/api/admin/stats') data = { users: { total: 1, active: 1, disabled: 0, admins: 1 } }
  else if (url.pathname === '/api/admin/stats/trend') data = { list: [] }
  else if (url.pathname === '/api/admin/users') data = { list: [], total: 0, page: 1, pageSize: 20 }
  else if (url.pathname === '/api/admin/browser-video-pool/host') data = { enabled: true, ready: true, maxActive: 1, profiles: cloudCreates ? [{ id: cloudID, state: 'running' }] : [] }
  else if (url.pathname === '/api/admin/browser-video-pool/host/cookies/import') {
    data = request.postDataJSON().accounts.map((item, index) => {
      cookieWrites++
      if (item.name === '错误账号') return { index, name: item.name, error: 'Cookie 格式无效', session: {} }
      const id = item.id || String(cookieWrites).repeat(24)
      const current = cookieState.get(id)
      const session = { ...validSession, revision: (current?.revision || 0) + 1 }
      cookieState.set(id, { ...session, cookies: item.cookies })
      if (!item.id) pool.accounts.push({ id, name: item.name, hosted: true, hostProvisioned: true, hostSession: session, enabled: false, dailyLimit: 2, priority: 0, models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: true, status: '已停用', submitted: 0, reserved: 0, remaining: 2, canvasCache: { url: '', revision: 0 } })
      else { assert.equal(item.revision, current.revision); pool.accounts.find(a => a.id === id).hostSession = session }
      pool.revision++
      return { index, id, name: item.name, session }
    })
  } else if (url.pathname.endsWith('/cookies') && method === 'GET') { cookieReads++; data = cookieState.get(url.pathname.split('/').at(-2)) }
  else if (url.pathname.endsWith('/check')) { cookieChecks++; data = {} }
  else if (url.pathname === '/api/admin/browser-video-pool/host/accounts') {
    const value = request.postDataJSON(); assert.ok(value.requestId); assert.equal(value.name, '云端测试账号'); cloudCreates++
    pool.accounts.push({ id: cloudID, name: value.name, hosted: true, hostProvisioned: true, enabled: false, dailyLimit: 2, priority: 0, models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: true, status: '已停用', submitted: 0, reserved: 0, remaining: 2, canvasCache: { url: '', revision: 0 } })
    pool.revision++; data = { id: cloudID }
  } else if (url.pathname.startsWith(`/api/admin/browser-video-pool/host/accounts/${cloudID}/`)) { if (url.pathname.endsWith('/close')) remoteCloses++; data = url.pathname.endsWith('/open') ? { sessionId: 'abcdefab-abcd-abcd-abcd-abcdefabcdef' } : {} }
  else if (url.pathname === '/api/admin/browser-video-pool') {
    if (method === 'PUT') { const value = request.postDataJSON(); assert.equal(value.revision, pool.revision); Object.assign(pool, value, { revision: pool.revision + 1 }); settingsWrites++ }
    data = pool
  } else if (url.pathname === '/api/admin/browser-video-pool/accounts/a' && method === 'PUT') {
    const value = request.postDataJSON(); assert.equal(value.revision, pool.revision); assert.equal(value.id, undefined)
    Object.assign(pool.accounts[0], value); pool.revision++; accountWrites++; data = pool
  } else if (url.pathname === '/api/admin/browser-video-pool/pairing') data = { code: 'pool.fixture-not-a-real-token', expiresAt: new Date(Date.now() + 300000).toISOString() }
  else { errors.push(`unexpected API ${method} ${url.pathname}`); return route.fulfill({ status: 404, json: { code: 1, message: 'unexpected fixture request' } }) }
  await route.fulfill({ json: { code: 0, data } })
})
try {
  await page.goto(`${testURL}#/account-settings/doubao-pool`)
  await page.getByRole('heading', { name: '网站豆包账号池', exact: true }).waitFor()
  await page.getByLabel('Seedance 2.0 · 元 / 次', { exact: true }).fill('2.5')
  await page.getByLabel('Seedance 2.0 Fast · 元 / 次', { exact: true }).fill('1.2')
  await page.getByLabel('向网站用户开放账号池').check()
  await page.getByRole('button', { name: '保存设置', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '新任务使用新价格' }).waitFor()
  assert.equal(settingsWrites, 1); assert.equal(pool.prices['seedance-2.0-fast'], '1.2')
  await page.getByLabel('Seedance 2.0 Fast · 元 / 次', { exact: true }).fill('1.3')
  await page.getByRole('article').filter({ hasText: '账号一' }).getByRole('button', { name: '设置账号' }).click()
  await page.getByLabel('本站每日上限', { exact: true }).fill('5')
  await page.getByRole('button', { name: '保存账号', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '账号设置已保存' }).waitFor()
  assert.equal(accountWrites, 1); assert.equal(pool.accounts[0].dailyLimit, 5)
  assert.equal(await page.getByLabel('Seedance 2.0 Fast · 元 / 次', { exact: true }).inputValue(), '1.3', '账号保存保留未保存的价格输入')
  await page.getByRole('button', { name: '保存设置', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '新任务使用新价格' }).waitFor()
  assert.equal(settingsWrites, 2); assert.equal(pool.prices['seedance-2.0-fast'], '1.3')
  assert.equal(await page.getByRole('button', { name: '添加电脑账号', exact: true }).count(), 0)
  const out = path.resolve(process.env.QA_SCREENSHOTS || path.join(os.tmpdir(), 'doubao-cookie-qa'))
  await mkdir(out, { recursive: true })
  assert.equal(await page.getByRole('button', { name: '导入 Cookie', exact: true }).count(), 0, '账号池只管理额度与调度')
  await page.getByRole('complementary').getByRole('button', { name: '豆包账号管理', exact: true }).click()
  await page.getByRole('heading', { name: '豆包账号管理', exact: true }).waitFor()
  assert.ok(page.url().endsWith('#/doubao-accounts'))
  assert.equal(await page.getByRole('complementary').getByRole('button', { name: '豆包账号管理', exact: true }).getAttribute('aria-current'), 'true')
  assert.equal(await page.getByLabel('Seedance 2.0 · 元 / 次', { exact: true }).count(), 0)
  await page.reload()
  await page.getByRole('heading', { name: '豆包账号管理', exact: true }).waitFor()
  assert.ok(page.url().endsWith('#/doubao-accounts'), '刷新保留独立管理页面')
  assert.equal(cookieReads, 0, '打开独立页面不读取 Cookie 原文')
  await page.goto(`${testURL}#/cookie-management`)
  await page.getByRole('heading', { name: '豆包账号管理', exact: true }).waitFor()
  assert.equal(await page.getByRole('complementary').getByRole('button', { name: '豆包账号管理', exact: true }).getAttribute('aria-current'), 'true', '旧地址仍打开同一账号页')
  await page.getByRole('complementary').getByRole('button', { name: '豆包账号管理', exact: true }).click()
  assert.ok(page.url().endsWith('#/doubao-accounts'))
  assert.equal(await page.getByRole('button', { name: '设置账号', exact: true }).count(), 0, '账号参数操作保持原位置')
  await page.getByRole('button', { name: '导入 Cookie', exact: true }).click()
  const form = page.getByRole('region', { name: 'Cookie 导入编辑' })
  await form.getByLabel('账号名称', { exact: true }).fill('Cookie 测试账号')
  await form.getByLabel('Cookie 内容', { exact: true }).fill('{bad')
  await form.getByRole('button', { name: '导入并检查' }).click()
  await page.getByRole('alert').filter({ hasText: 'JSON 格式有误' }).waitFor()
  assert.equal(cookieWrites, 0)
  await form.getByLabel('Cookie 内容', { exact: true }).fill(JSON.stringify(fakeCookie))
  await page.screenshot({ path: path.join(out, 'cookie-import-desktop.png'), fullPage: false })
  await form.getByRole('button', { name: '导入并检查' }).click()
  await form.waitFor({ state: 'hidden' })
  const imported = page.getByRole('article').filter({ hasText: 'Cookie 测试账号' })
  await imported.getByText('登录可用', { exact: false }).waitFor()
  assert.equal(cookieReads, 0, '列表不读取 Cookie 原文')
  await imported.getByRole('button', { name: '编辑 Cookie' }).click()
  await form.getByLabel('Cookie 内容', { exact: true }).waitFor()
  assert.match(await form.getByLabel('Cookie 内容', { exact: true }).inputValue(), /qa-only-not-a-real-secret/)
  await form.getByLabel('Cookie 内容', { exact: true }).fill('sessionid=qa-new-cookie')
  await form.getByRole('button', { name: '保存 Cookie 并检查' }).click()
  await form.waitFor({ state: 'hidden' })
  assert.equal(cookieReads, 1); assert.equal(cookieState.size, 1, '编辑复用原账号')
  await imported.getByRole('button', { name: '检查状态' }).click()
  await page.getByRole('status').filter({ hasText: '已加入检查队列' }).waitFor()
  assert.equal(cookieChecks, 1)
  await page.getByRole('button', { name: '批量导入', exact: true }).click()
  await form.getByLabel('批量 JSON（每项包含 name 和 cookies）').fill(JSON.stringify([{ name: '批量账号', cookies: fakeCookie }, { name: '错误账号', cookies: [] }]))
  await form.getByRole('button', { name: '导入并检查' }).click()
  await page.getByLabel('导入结果').getByText('错误账号：Cookie 格式无效').waitFor()
  assert.equal(cookieState.size, 2)
  assert.ok(!(await form.getByRole('textbox').inputValue()).includes('批量账号'), '成功项从重试表单移除')
  await form.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await page.evaluate(() => Object.values(localStorage).some(v => /qa-only-not-a-real-secret|qa-new-cookie/.test(v))), false)
  await page.getByRole('button', { name: '导入 Cookie', exact: true }).click()
  await form.getByLabel('Cookie 内容', { exact: true }).fill('sessionid=qa-unsaved-navigation')
  await page.getByRole('link', { name: '账号池设置', exact: true }).click()
  await page.getByRole('heading', { name: '网站豆包账号池', exact: true }).waitFor()
  assert.equal(await page.getByLabel('Seedance 2.0 Fast · 元 / 次', { exact: true }).inputValue(), '1.3')
  await page.goBack()
  await page.getByRole('heading', { name: '豆包账号管理', exact: true }).waitFor()
  assert.equal(await form.count(), 0, '切页卸载 Cookie 编辑内容')
  await page.goForward()
  await page.getByRole('link', { name: '打开豆包账号管理', exact: true }).click()
  await page.getByRole('heading', { name: '豆包账号管理', exact: true }).waitFor()
  await page.getByRole('button', { name: '远程登录添加', exact: true }).click()
  await page.getByLabel('云端账号名称', { exact: true }).fill('云端测试账号')
  websocket.on('connection', ws => {
    let step = 0
    ws.send(Buffer.from('RFB 003.008\n'))
    ws.on('message', message => {
      remoteTrace.push({ step, length: message.length, prefix: Buffer.from(message).subarray(0, 16).toString('hex') })
      if (step === 0) ws.send(Buffer.from([1, 1]))
      else if (step === 1) ws.send(Buffer.alloc(4))
      else if (step === 2) {
        const init = Buffer.alloc(24 + 7)
        init.writeUInt16BE(1366, 0); init.writeUInt16BE(900, 2)
        init[4] = 32; init[5] = 24; init[7] = 1
        init.writeUInt16BE(255, 8); init.writeUInt16BE(255, 10); init.writeUInt16BE(255, 12)
        init[14] = 16; init[15] = 8; init[16] = 0; init.writeUInt32BE(7, 20); init.write('Fixture', 24)
        ws.send(init)
      }
      step++
    })
  })
  await page.getByRole('button', { name: '创建并登录', exact: true }).click()
  await page.getByRole('dialog', { name: '云端账号：云端测试账号' }).waitFor()
  await page.getByText('已连接。请在下方豆包网页完成登录', { exact: false }).waitFor()
  assert.equal(cloudCreates, 1)
  await page.screenshot({ path: path.join(out, 'admin-host-login-desktop.png'), fullPage: false })
  await page.getByRole('button', { name: '连接检查 / 继续任务' }).click()
  await page.getByRole('button', { name: '关闭登录窗口' }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByRole('article').filter({ hasText: '云端测试账号' }).waitFor()
  await page.waitForFunction(() => document.querySelectorAll('article').length >= 3)
  assert.ok(remoteCloses >= 1)
  assert.equal(await page.getByRole('button', { name: '添加电脑账号', exact: true }).count(), 0)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: path.join(out, 'admin-cookie-desktop.png'), fullPage: false })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: path.join(out, 'admin-cookie-mobile.png'), fullPage: false })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '窄屏不溢出')
  assert.equal(await page.locator('vite-error-overlay').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS: Doubao accounts sidebar, legacy URL compatibility, unchanged pool controls, direct route/reload/back/forward, clearing sensitive drafts on navigation, pool pricing separation, admin pool pricing, repeated saves, account quota, draft preservation, Cookie single/batch import, partial failure, explicit edit, login check, server-only pool, hosted creation, authenticated desktop handshake, closing preserves account, desktop/mobile, no browser errors')
} catch (error) {
  console.error(JSON.stringify({ errors, remoteTrace, dialogs: await page.getByRole('dialog').allTextContents() }))
  throw error
} finally { await browser.close(); for (const ws of websocket.clients) ws.terminate(); websocket.close(); await new Promise(resolve => fixture.close(resolve)) }
