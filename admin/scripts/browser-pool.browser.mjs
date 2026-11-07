// Browser 插件未提供，使用隔离 Playwright 页面与模拟 API；不连接真实账号或发起生成。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
const errors = []
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
const pool = { enabled: false, concurrency: 1, revision: 1, prices: {}, timezone: 'Asia/Shanghai', nextReset: '2026-11-08T00:00:00+08:00', queued: 3, active: 1, accounts: [
  { id: 'a', name: '账号一', enabled: true, dailyLimit: 3, priority: 1, models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: true, status: '可用', submitted: 1, reserved: 0, remaining: 2, canvasCache: { url: 'https://www.doubao.com/chat/123', revision: 1 } },
  { id: 'b', name: '账号二', enabled: false, dailyLimit: 2, priority: 2, models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: true, status: '已停用', submitted: 2, reserved: 0, remaining: 0, canvasCache: { url: '', revision: 0 } },
] }
let settingsWrites = 0, accountWrites = 0
await page.route('**/api/**', async route => {
  const request = route.request(), url = new URL(request.url()), method = request.method()
  if (!url.pathname.startsWith('/api/')) return route.continue()
  let data
  if (url.pathname === '/api/admin/me') data = { id: 1, role: 'admin', nickname: '测试管理员', createdAt: '' }
  else if (url.pathname === '/api/admin/stats') data = { users: { total: 1, active: 1, disabled: 0, admins: 1 } }
  else if (url.pathname === '/api/admin/stats/trend') data = { list: [] }
  else if (url.pathname === '/api/admin/users') data = { list: [], total: 0, page: 1, pageSize: 20 }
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
  await page.goto(`${process.env.ADMIN_TEST_URL || 'http://127.0.0.1:5174'}/#/account-settings/doubao-pool`)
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
  await page.getByRole('button', { name: '添加账号', exact: true }).click()
  await page.getByLabel('账号池连接信息 · 5 分钟有效').waitFor()
  assert.match(await page.getByLabel('账号池连接信息 · 5 分钟有效').inputValue(), /pool.fixture/)
  const out = path.resolve(process.env.QA_SCREENSHOTS || 'tmp/browser-pool-qa')
  await mkdir(out, { recursive: true })
  await page.screenshot({ path: path.join(out, 'admin-pool-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: path.join(out, 'admin-pool-mobile.png'), fullPage: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '窄屏不溢出')
  assert.equal(await page.locator('vite-error-overlay').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS: admin pool pricing, repeated saves, account quota, draft preservation, pairing, desktop/mobile, no browser errors')
} finally { await browser.close() }
