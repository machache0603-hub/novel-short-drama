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
    if (process.env.QA_STATIC_ORIGIN) {
      const response = await fetch(`${process.env.QA_STATIC_ORIGIN}/admin/${relative}`)
      assert.equal(response.status, 200)
      res.end(Buffer.from(await response.arrayBuffer()))
    } else res.end(await readFile(file))
  } catch (error) { console.error('静态资源读取失败', relative, error.message); res.writeHead(404); res.end() }
})
const websocket = new WebSocketServer({ server: fixture })
await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve))
const testURL = `http://127.0.0.1:${fixture.address().port}/admin/`
const browser = await chromium.launch({ channel: 'chrome', headless: true })
// 有触控能力的电脑仍会使用鼠标；默认覆盖 noVNC 软件光标与原生模态框的组合。
const touchDevice = process.env.QA_REMOTE_TOUCH !== '0'
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, hasTouch: touchDevice })
const errors = []
let expectedConflictMessages = 0
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => { if (expectedConflictMessages && message.text().includes('409 (Conflict)')) { expectedConflictMessages--; return } if (message.type() === 'error' || message.type() === 'warning') errors.push(`${message.text()} ${message.location().url}`.trim()) })
const pool = { enabled: false, concurrency: 1, revision: 1, prices: {}, timezone: 'Asia/Shanghai', nextReset: '2026-11-08T00:00:00+08:00', queued: 3, active: 1, accounts: [
  { id: 'a', name: '账号一', enabled: true, dailyLimit: 3, priority: 1, models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: true, status: '可用', submitted: 1, reserved: 0, remaining: 2, canvasCache: { url: 'https://www.doubao.com/chat/123', revision: 1 } },
  { id: 'b', name: '账号二', enabled: false, dailyLimit: 2, priority: 2, models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: true, status: '已停用', submitted: 2, reserved: 0, remaining: 0, canvasCache: { url: '', revision: 0 } },
] }
let deletionMode = 'success', deleteRequests = 0
let settingsWrites = 0, accountWrites = 0, cookieWrites = 0, cookieReads = 0, cookieChecks = 0
let configurationConflict = false
const fakeCookie = [{ name: 'sessionid', value: 'qa-only-not-a-real-secret', domain: '.doubao.com', path: '/', secure: true, httpOnly: true }]
const cookieState = new Map()
const validSession = { revision: 1, source: 'cookie', status: 'valid', cookieCount: 1, updatedAt: Date.now(), checkedAt: Date.now(), expiresAt: 0, checkRequested: false, nextCheckAt: Date.now() + 1800000 }
pool.accounts.forEach((account, index) => Object.assign(account, { hosted: true, hostProvisioned: true, hostSession: { ...validSession, status: index ? 'expired' : 'valid' }, statistics: { succeeded30Days: 8, succeededToday: 1 } }))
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
  else if (url.pathname === '/api/admin/image-providers') data = { list: [], models: [] }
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
  } else if (url.pathname.startsWith('/api/admin/browser-video-pool/accounts/') && method === 'PUT') {
    if (configurationConflict) { expectedConflictMessages++; return route.fulfill({ status: 409, json: { code: 60030, message: '账号配置已变化，请重新读取后再试' } }) }
    const value = request.postDataJSON(); assert.equal(value.revision, pool.revision); assert.equal(value.id, undefined)
    Object.assign(pool.accounts.find(account => account.id === url.pathname.split('/').at(-1)), value); pool.revision++; accountWrites++; data = pool
  } else if (url.pathname.startsWith('/api/admin/browser-video-pool/accounts/') && url.pathname.endsWith('/resume')) {
    delete pool.accounts.find(account => account.id === url.pathname.split('/').at(-2)).blockedReason
    pool.revision++; data = pool
  } else if (url.pathname.startsWith('/api/admin/browser-video-pool/accounts/') && method === 'DELETE') {
    deleteRequests++
    const id = decodeURIComponent(url.pathname.split('/').at(-1))
    if (deletionMode === 'busy') { expectedConflictMessages++; return route.fulfill({ status: 409, json: { code: 60030, message: '该账号有未结束任务，请先处理' } }) }
    if (deletionMode === 'pending') Object.assign(pool.accounts.find(a => a.id === id), { removalPending: true, enabled: false })
    else pool.accounts = pool.accounts.filter(a => a.id !== id)
    pool.revision++; data = pool
  } else if (url.pathname === '/api/admin/browser-video-pool/pairing') data = { code: 'pool.fixture-not-a-real-token', expiresAt: new Date(Date.now() + 300000).toISOString() }
  // 后台外壳的只读接口（权限、告警铃铛快照）：超级管理员、空分组、空监控、当日无记录。
  else if (url.pathname === '/api/admin/me/permissions') data = { roleId: 'super', roleName: '管理员', superAdmin: true, permissions: [] }
  else if (url.pathname === '/api/admin/model-routes' && method === 'GET') data = { groups: [], providers: [], textModels: [], imageModels: [], videoModels: [] }
  else if (url.pathname === '/api/admin/system-monitor') data = { collectedAt: new Date().toISOString(), os: 'linux', architecture: 'amd64', hostname: 'qa', uptimeSeconds: 1, cpu: { cores: 2, usagePercent: 5, sampleSeconds: 1 }, load: null, memory: null, swap: null, disks: [], process: { uptimeSeconds: 1, rss: 1, heapAllocated: 1, heapReserved: 1, goroutines: 1, gcCount: 0 }, warnings: [] }
  else if (url.pathname === '/api/admin/usage-records' && method === 'GET') data = { list: [], total: 0, page: 1, pageSize: 1 }
  else { errors.push(`unexpected API ${method} ${url.pathname}`); return route.fulfill({ status: 404, json: { code: 1, message: 'unexpected fixture request' } }) }
  // 与真实服务一致：配置写入只返回池摘要，历史统计由列表读取补齐。
  if (method === 'PUT' || url.pathname.endsWith('/resume')) {
    data = structuredClone(data)
    for (const account of data.accounts) delete account.statistics
    delete data.statisticsSince; delete data.statisticsUntil; delete data.statisticsError; delete data.unattributedSuccesses
  }
  await route.fulfill({ json: { code: 0, data } })
})
try {
  await page.goto(`${testURL}#/account-settings/doubao-pool`)
  assert.equal(await page.title(), '漫剧造梦场 · 管理工作站')
  await page.getByRole('heading', { name: '豆包账号池', exact: true }).waitFor()
  assert.ok(page.url().endsWith('#/doubao-accounts'), '旧账号设置链接重定向到统一页面')
  const out = path.resolve(process.env.QA_SCREENSHOTS || path.join(os.tmpdir(), 'doubao-cookie-qa'))
  await mkdir(out, { recursive: true })
  await page.getByRole('button', { name: '账号池设置', exact: true }).click()
  const poolDialog = page.getByRole('dialog', { name: '账号池设置', exact: true })
  await page.getByLabel('Seedance 2.0 · 元 / 次', { exact: true }).fill('2.5')
  await page.getByLabel('Seedance 2.0 Fast · 元 / 次', { exact: true }).fill('1.2')
  assert.equal(await poolDialog.getByLabel('转发准备并发上限').inputValue(),'30')
  await poolDialog.getByLabel('转发准备并发上限').fill('101')
  await poolDialog.getByRole('button',{name:'保存设置',exact:true}).click()
  assert.equal(settingsWrites,0,'超限设置不能发送')
  await poolDialog.getByLabel('转发准备并发上限').fill('20')
  await page.getByLabel('向网站用户开放账号池').check()
  await page.getByRole('button', { name: '保存设置', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '新任务使用新价格' }).waitFor()
  assert.equal(settingsWrites, 1); assert.equal(pool.prepareConcurrency,20); assert.equal(pool.prices['seedance-2.0-fast'], '1.2')
  await page.getByRole('button', { name: '账号池设置', exact: true }).click()
  await page.getByLabel('Seedance 2.0 Fast · 元 / 次', { exact: true }).fill('1.3')
  // 后台轮询不能覆盖当前输入；外部配置改变后须明确读取新版本。
  pool.concurrency = 2; pool.revision++
  await page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/admin/browser-video-pool', { timeout: 15000 })
  assert.equal(await page.getByLabel('Seedance 2.0 Fast · 元 / 次', { exact: true }).inputValue(), '1.3')
  await poolDialog.getByRole('button', { name: '保存设置', exact: true }).click()
  await poolDialog.getByRole('alert').filter({ hasText: '账号池配置已变化' }).waitFor()
  assert.equal(settingsWrites, 1, '发现版本冲突时不覆盖新配置')
  await poolDialog.getByRole('button', { name: '读取最新设置', exact: true }).click()
  await poolDialog.getByRole('status').filter({ hasText: '已读取最新设置' }).waitFor()
  assert.equal(await page.getByLabel('同时生成数', { exact: true }).inputValue(), '2')
  assert.equal(await poolDialog.getByLabel('转发准备并发上限').inputValue(),'20')
  await page.getByLabel('Seedance 2.0 Fast · 元 / 次', { exact: true }).fill('1.3')
  await page.screenshot({ path: path.join(out, 'pool-settings-desktop.png'), fullPage: false })
  await poolDialog.getByRole('button', { name: '保存设置', exact: true }).click()
  await poolDialog.waitFor({ state: 'hidden' })
  assert.equal(settingsWrites, 2); assert.equal(pool.prices['seedance-2.0-fast'], '1.3')
  const accountOne = page.getByRole('row').filter({ hasText: '账号一' })
  await accountOne.getByRole('button', { name: '设置账号', exact: true }).click()
  const accountDialog = page.getByRole('dialog', { name: '设置账号', exact: true })
  assert.equal(await page.getByLabel('本站每日上限', { exact: true }).count(), 0, '不再配置本站额度拦截')
  await page.getByLabel('优先级', { exact: true }).fill('4')
  await accountDialog.getByLabel('Seedance 2.0', { exact: true }).check()
  await page.screenshot({ path: path.join(out, 'account-settings-desktop.png'), fullPage: false })
  await page.getByRole('button', { name: '保存账号', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '账号设置已保存' }).waitFor()
  assert.equal(accountWrites, 1); assert.equal(pool.accounts[0].dailyLimit, 3, '旧字段不再写入')
  assert.equal(pool.accounts[0].priority, 4); assert.equal(pool.accounts[0].models.length, 2)
  assert.equal(pool.accounts[0].submitted, 1, '修改配置不清零已提交次数')
  for (const [status, label] of [['unknown', '待豆包确认'], ['exhausted', '今日额度用完'], ['recheck', '待重新核验']]) {
    pool.accounts[0].quotaStatus = status; pool.accounts[0].submitted = 100; pool.accounts[0].remaining = 0
    await page.getByRole('button', { name: '刷新', exact: true }).click()
    await accountOne.getByText(label, { exact: true }).waitFor()
    assert.match(await accountOne.textContent(), /今日已提交 100/)
  }
  pool.accounts[0].quotaStatus = 'unknown'; pool.accounts[0].submitted = 1
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await accountOne.getByText('待豆包确认', { exact: true }).waitFor()
  const accountSwitch = accountOne.getByRole('switch', { name: '启用账号：账号一', exact: true })
  await accountSwitch.click()
  await page.getByRole('status').filter({ hasText: '账号“账号一”已停用' }).waitFor()
  assert.equal(await accountSwitch.getAttribute('aria-checked'), 'false')
  await accountSwitch.click()
  await page.getByRole('status').filter({ hasText: '账号“账号一”已启用' }).waitFor()
  assert.equal(await accountSwitch.getAttribute('aria-checked'), 'true')
  assert.equal(accountWrites, 3); assert.equal(pool.accounts[0].dailyLimit, 3); assert.equal(pool.accounts[0].priority, 4)
  assert.match(await accountOne.textContent(), /8 个/)
  assert.match(await accountOne.textContent(), /今日成功 1 个/, '配置写入不使历史统计闪成不可用')
  const accountTwo = page.getByRole('row').filter({ hasText: '账号二' })
  assert.ok(await accountTwo.getByRole('switch').isDisabled(), '登录失效不能启用')
  await accountTwo.getByRole('button', { name: '设置账号', exact: true }).click()
  assert.ok(await accountDialog.getByLabel('启用该账号').isDisabled())
  await accountDialog.getByLabel('优先级', { exact: true }).fill('6')
  await accountDialog.getByRole('button', { name: '保存账号', exact: true }).click()
  await accountDialog.waitFor({ state: 'hidden' })
  assert.equal(pool.accounts[1].priority, 6); assert.equal(pool.accounts[1].enabled, false)
  await accountOne.getByRole('button', { name: '设置账号', exact: true }).click()
  await accountDialog.getByLabel('账号名称', { exact: true }).fill('冲突中的未保存名称')
  configurationConflict = true
  await accountDialog.getByRole('button', { name: '保存账号', exact: true }).click()
  await accountDialog.getByRole('alert').filter({ hasText: '账号配置已变化' }).waitFor()
  assert.equal(await accountDialog.getByLabel('账号名称', { exact: true }).inputValue(), '冲突中的未保存名称')
  assert.equal(pool.accounts[0].name, '账号一', '失败不乐观修改列表或丢失表单')
  configurationConflict = false
  await accountDialog.getByRole('button', { name: '取消', exact: true }).click()
  pool.accounts[0].blockedReason = 'model_access'
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await accountOne.getByText('账号缺少型号权限', { exact: true }).waitFor()
  await accountOne.getByRole('button', { name: '更多操作：账号一', exact: true }).click()
  await page.getByRole('button', { name: '恢复调度', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已恢复调度' }).waitFor()
  assert.equal(pool.accounts[0].blockedReason, undefined)
  assert.equal(pool.accounts[0].submitted, 1, '恢复调度保留已提交计数')
  assert.equal(await page.getByRole('button', { name: '添加电脑账号', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '导入 Cookie', exact: true }).count(), 1, '配置与 Cookie 导入同页管理')
  // 后续导入回归使用独立的空号池夹具。
  pool.accounts = []; pool.revision++
  await page.getByRole('complementary').getByRole('link', { name: '豆包账号池', exact: true }).click()
  await page.getByRole('heading', { name: '豆包账号池', exact: true }).waitFor()
  assert.ok(page.url().endsWith('#/doubao-accounts'))
  assert.equal(await page.getByRole('complementary').getByRole('link', { name: '豆包账号池', exact: true }).getAttribute('aria-current'), 'page')
  assert.equal(await page.getByLabel('Seedance 2.0 · 元 / 次', { exact: true }).count(), 0)
  await page.reload()
  await page.getByRole('heading', { name: '豆包账号池', exact: true }).waitFor()
  assert.ok(page.url().endsWith('#/doubao-accounts'), '刷新保留独立管理页面')
  assert.equal(cookieReads, 0, '打开独立页面不读取 Cookie 原文')
  await page.goto(`${testURL}#/cookie-management`)
  await page.getByRole('heading', { name: '豆包账号池', exact: true }).waitFor()
  assert.equal(await page.getByRole('complementary').getByRole('link', { name: '豆包账号池', exact: true }).getAttribute('aria-current'), 'page', '旧地址仍打开同一账号页')
  await page.getByRole('complementary').getByRole('link', { name: '豆包账号池', exact: true }).click()
  assert.ok(page.url().endsWith('#/doubao-accounts'))
  assert.equal(await page.getByRole('button', { name: '设置账号', exact: true }).count(), 0, '空列表没有账号行操作')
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
  const imported = page.getByRole('row').filter({ hasText: 'Cookie 测试账号' })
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
  await page.getByRole('button', { name: '账号池设置', exact: true }).click()
  await poolDialog.waitFor()
  assert.equal(await page.getByLabel('Seedance 2.0 Fast · 元 / 次', { exact: true }).inputValue(), '1.3')
  assert.ok(page.url().endsWith('#/doubao-accounts'), '打开设置不离开账号管理')
  await poolDialog.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await form.getByLabel('Cookie 内容', { exact: true }).inputValue(), 'sessionid=qa-unsaved-navigation', '同页设置不丢失 Cookie 草稿')
  await page.getByRole('complementary').getByRole('link', { name: '用户管理', exact: true }).click()
  await page.getByRole('complementary').getByRole('link', { name: '豆包账号池', exact: true }).click()
  await page.getByRole('heading', { name: '豆包账号池', exact: true }).waitFor()
  assert.equal(await form.count(), 0, '切页卸载 Cookie 编辑内容')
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
  const remoteDialog = page.getByRole('dialog', { name: '云端账号：云端测试账号' })
  const remoteScreen = remoteDialog.locator('canvas').first()
  const remoteBounds = await remoteScreen.boundingBox()
  assert.ok(remoteBounds && remoteBounds.width > 100 && remoteBounds.height > 100)
  await page.mouse.move(remoteBounds.x + remoteBounds.width / 2, remoteBounds.y + remoteBounds.height / 2)
  if (touchDevice) {
    assert.equal(await remoteScreen.evaluate(el => el.style.cursor), 'none')
    await page.waitForFunction(() => {
      const dialog = document.querySelector('dialog[open]')
      const cursor = dialog?.querySelector(':scope > canvas')
      return dialog?.matches(':modal') && cursor?.width > 0 && getComputedStyle(cursor).visibility === 'visible'
    })
    assert.equal(await page.locator('body > canvas').count(), 0, '软件光标在弹窗顶层，不能藏在 body 中')
    const pointerPassesThrough = await remoteScreen.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === el
    })
    assert.ok(pointerPassesThrough, '光标不能拦截远程点击')
  }
  await page.screenshot({ path: path.join(out, 'admin-host-login-desktop.png'), fullPage: false })
  await remoteScreen.click({ position: { x: remoteBounds.width / 2, y: remoteBounds.height / 2 } })
  await page.waitForFunction(() => document.captureElement === null)
  await page.mouse.down()
  await page.mouse.move(remoteBounds.x + remoteBounds.width / 2 + 20, remoteBounds.y + remoteBounds.height / 2 + 20, { steps: 3 })
  await page.mouse.up()
  await page.waitForFunction(() => document.captureElement === null)
  assert.ok(remoteTrace.some(event => event.prefix.startsWith('0501')), '点击和拖拽传给远程桌面')
  await page.getByRole('button', { name: '连接检查 / 继续任务' }).click()
  if (touchDevice) assert.equal(await remoteDialog.locator(':scope > canvas').evaluate(el => getComputedStyle(el).visibility), 'hidden', '移到工具栏后隐藏远程光标')
  await page.getByRole('button', { name: '关闭登录窗口' }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('body > canvas, dialog > canvas').count(), 0, '关闭远程窗口后清理光标')
  await page.getByRole('row').filter({ hasText: '云端测试账号' }).waitFor()
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length >= 3)
  assert.ok(remoteCloses >= 1)
  assert.equal(await page.getByRole('button', { name: '添加电脑账号', exact: true }).count(), 0)
  // 大列表分页与组合筛选：只使用摘要，翻页、搜索和刷新均不读取 Cookie 原文。
  const table = page.getByRole('table', { name: '网站号池账号', exact: true })
  const rows = table.locator('tbody tr')
  const listReads = cookieReads
  const fixtures = Array.from({ length: 27 }, (_, i) => ({
    id: `fixture-${String(i + 1).padStart(3, '0')}`, name: `运营账号 ${String(i + 1).padStart(2, '0')}`,
    hosted: true, hostProvisioned: true, enabled: i % 3 === 0, dailyLimit: 5, priority: 0,
    models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: false, status: '可用', submitted: 0, reserved: 0, remaining: 5,
    statistics: { succeeded30Days: 12 + i, succeededToday: i % 3, lastSucceededAt: new Date().toISOString() },
    canvasCache: { url: '', revision: 0 },
    hostSession: { ...validSession, status: ['valid', 'expired', 'verification', 'unchecked', 'checking', 'network_error', 'unknown'][i % 7], source: i % 2 ? 'browser' : 'cookie', expiresAt: Date.now() + 864000000, checkRequested: i % 5 === 0 },
  }))
  pool.accounts.push(...fixtures)
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByText('30 个服务器账号，按账号名称排序', { exact: true }).waitFor({ state: 'attached' })
  assert.equal(await rows.count(), 10)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '第 2 页', exact: true }).getAttribute('aria-current'), 'page')
  const secondPage = await rows.locator('td:first-child strong').allTextContents()
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByRole('button', { name: '刷新', exact: true }).waitFor()
  assert.deepEqual(await rows.locator('td:first-child strong').allTextContents(), secondPage)
  const polledAccount = pool.accounts.find(a => a.name === secondPage[0])
  const previousStatus = polledAccount.hostSession.status
  polledAccount.hostSession.status = previousStatus === 'expired' ? 'valid' : 'expired'
  await rows.filter({ hasText: polledAccount.name }).getByText(previousStatus === 'expired' ? '登录可用' : '登录已失效', { exact: true }).waitFor({ timeout: 15000 })
  assert.equal(await page.getByRole('button', { name: '第 2 页', exact: true }).getAttribute('aria-current'), 'page', '后台轮询更新状态时保留页码')
  assert.deepEqual(await rows.locator('td:first-child strong').allTextContents(), secondPage)
  polledAccount.hostSession.status = previousStatus
  await page.getByLabel('搜索账号', { exact: true }).fill('fixture-027')
  assert.equal(await rows.count(), 1, '可搜索完整账号 ID')
  assert.match(await rows.first().textContent(), /运营账号 27/)
  assert.equal(await page.getByRole('button', { name: '第 1 页', exact: true }).getAttribute('aria-current'), 'page')
  await page.getByLabel('搜索账号', { exact: true }).fill('  运营账号  01  ')
  await page.getByLabel('登录状态', { exact: true }).selectOption('valid')
  await page.getByLabel('启停状态', { exact: true }).selectOption('enabled')
  await page.getByLabel('账号来源', { exact: true }).selectOption('cookie')
  assert.equal(await rows.count(), 1, '关键词、登录、启停和来源组合筛选')
  await page.getByLabel('登录状态', { exact: true }).selectOption('expired')
  await page.getByText('没有符合筛选条件的账号', { exact: true }).waitFor()
  await page.getByRole('button', { name: '清空筛选', exact: true }).click()
  assert.equal(await rows.count(), 10)
  await page.getByLabel('登录状态', { exact: true }).selectOption('queued')
  assert.equal(await rows.count(), 6, '排队标识与实际登录状态分别可筛选')
  const beforeCheckAll = cookieChecks
  await page.getByRole('button', { name: '检查全部账号', exact: true }).click()
  await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(el => el.textContent === '检查全部账号' && !el.disabled))
  assert.equal(cookieChecks - beforeCheckAll, 30, '全部检查不受筛选或页码影响')
  await page.getByRole('button', { name: '重置', exact: true }).click()
  await page.getByLabel('每页条数', { exact: true }).selectOption('50')
  assert.equal(await rows.count(), 30)
  assert.ok(await page.getByRole('button', { name: '下一页', exact: true }).isDisabled())
  await page.getByLabel('每页条数', { exact: true }).selectOption('20')
  assert.equal(await rows.count(), 20)
  const scrollArea = page.getByRole('region', { name: '网站号池账号列表（可横向滚动）', exact: true })
  await scrollArea.evaluate(el => { el.scrollTop = el.scrollHeight })
  assert.ok(await scrollArea.evaluate(el => el.scrollTop > 0))
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  assert.equal(await rows.count(), 10)
  assert.equal(await scrollArea.evaluate(el => el.scrollTop), 0, '翻页后从本页首行开始显示')
  // 删除入口、取消、后端冲突、待清理与重试；只操作隔离夹具。
  await page.getByLabel('搜索账号', { exact: true }).fill('fixture-027')
  const removalRow = rows.first()
  assert.match(await removalRow.textContent(), /待豆包确认/)
  assert.match(await removalRow.textContent(), /38 个/)
  assert.match(await removalRow.textContent(), /今日成功 2 个/)
  assert.match(await removalRow.textContent(), /今日已提交 0 · 准备中 0/)
  await removalRow.getByRole('button', { name: '删除', exact: true }).click()
  const deletionDialog = page.getByRole('dialog', { name: '删除豆包账号', exact: true })
  await deletionDialog.waitFor()
  assert.match(await deletionDialog.textContent(), /运营账号 27/)
  await page.screenshot({ path: path.join(out, 'admin-account-delete-confirm.png'), fullPage: false })
  await deletionDialog.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(deleteRequests, 0)
  await removalRow.getByRole('button', { name: '删除', exact: true }).click()
  await page.keyboard.press('Escape'); await deletionDialog.waitFor({ state: 'hidden' })
  assert.equal(deleteRequests, 0)
  deletionMode = 'busy'
  await removalRow.getByRole('button', { name: '删除', exact: true }).click()
  await deletionDialog.getByRole('button', { name: '确认删除', exact: true }).click()
  await deletionDialog.getByRole('alert').filter({ hasText: '未结束任务' }).waitFor()
  assert.equal(await rows.count(), 1)
  deletionMode = 'pending'
  await deletionDialog.getByRole('button', { name: '确认删除', exact: true }).click()
  await deletionDialog.waitFor({ state: 'hidden' })
  await rows.getByText('正在删除', { exact: true }).waitFor()
  assert.ok(await removalRow.getByRole('button', { name: '编辑 Cookie', exact: true }).isDisabled())
  deletionMode = 'success'
  await removalRow.getByRole('button', { name: '重试删除', exact: true }).click()
  await deletionDialog.getByRole('button', { name: '确认删除', exact: true }).click()
  await deletionDialog.waitFor({ state: 'hidden' })
  await page.getByText('没有符合筛选条件的账号', { exact: true }).waitFor()
  assert.equal(deleteRequests, 3)
  const restoreAccount = fixtures.at(-1); delete restoreAccount.removalPending; pool.accounts.push(restoreAccount)
  fixtures[0].deleteBlockedReason = '该账号仍有暂停任务'
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByLabel('搜索账号', { exact: true }).fill('fixture-001')
  await rows.locator('button:disabled').filter({ hasText: /^删除$/ }).waitFor()
  assert.ok(await rows.getByRole('button', { name: '删除', exact: true }).isDisabled())
  delete fixtures[0].deleteBlockedReason
  pool.statisticsError = '生成统计暂时无法读取，请刷新重试'; const stats = fixtures[0].statistics; delete fixtures[0].statistics
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await rows.getByText('统计暂不可用', { exact: true }).waitFor()
  await page.getByText(pool.statisticsError, { exact: true }).waitFor()
  delete pool.statisticsError; fixtures[0].statistics = stats
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByRole('button', { name: '重置', exact: true }).click()
  const originalAccounts = [...pool.accounts]
  pool.accounts = pool.accounts.filter(a => !a.id.startsWith('fixture-') || a.id === 'fixture-001')
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByText('4 个服务器账号，按账号名称排序', { exact: true }).waitFor({ state: 'attached' })
  assert.equal(await rows.count(), 4, '列表缩短后显示有效页，不留空白页')
  assert.equal(await page.getByRole('button', { name: '第 1 页', exact: true }).getAttribute('aria-current'), 'page')
  pool.accounts = originalAccounts
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByText('30 个服务器账号，按账号名称排序', { exact: true }).waitFor({ state: 'attached' })
  await page.getByLabel('每页条数', { exact: true }).selectOption('10')
  assert.equal(cookieReads, listReads)
  await page.getByRole('button', { name: '更多操作：批量账号', exact: true }).click()
  const menu = page.getByLabel('批量账号的更多操作', { exact: true })
  await menu.getByRole('button', { name: '登录 / 检查账号', exact: true }).waitFor()
  const menuBox = await menu.boundingBox()
  assert.ok(menuBox && menuBox.x >= 0 && menuBox.y >= 0 && menuBox.x + menuBox.width <= 1440 && menuBox.y + menuBox.height <= 1100)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '导入说明', exact: true }).click()
  await page.getByText('新账号默认停用，检查通过后用该行启停开关启用', { exact: false }).waitFor()
  await page.getByRole('button', { name: '导入说明', exact: true }).click()
  // 关闭旧导入反馈，仅为截图展示正常列表；无业务请求。
  await page.getByRole('button', { name: '导入 Cookie', exact: true }).click()
  await form.getByRole('button', { name: '取消', exact: true }).click()
  await page.locator('main').evaluate(el => { el.scrollTop = 0 })
  // 数据量只改变表格内容，不改变外层页面、卡片、筛选及分页的位置。
  const savedAccounts = [...pool.accounts]
  pool.accounts.push(...Array.from({ length: 70 }, (_, i) => ({ ...fixtures[i % fixtures.length], id: `boundary-${i}`, name: `边界账号 ${String(i).padStart(3, '0')}` })))
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByText('100 个服务器账号，按账号名称排序', { exact: true }).waitFor({ state: 'attached' })
  const fixedLayout = async () => Promise.all([
    page.getByRole('region', { name: '豆包账号池', exact: true }),
    page.getByRole('region', { name: '网站号池账号管理', exact: true }),
    page.getByRole('search', { name: '筛选豆包账号', exact: true }),
    scrollArea,
    page.getByRole('navigation', { name: '账号列表分页' }).locator('..'),
  ].map(locator => locator.boundingBox()))
  const sameLayout = (before, after, label) => before.forEach((box, i) => {
    assert.ok(box && after[i], `${label}: missing element ${i}`)
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(box[key] - after[i][key]) < 1, `${label}: element ${i} ${key} moved from ${box[key]} to ${after[i][key]}`)
  })
  for (const viewport of [{ width: 1440, height: 1100 }, { width: 1440, height: 760 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    await page.getByLabel('每页条数', { exact: true }).selectOption('10')
    const before = await fixedLayout()
    for (const size of ['20', '50']) {
      await page.getByLabel('每页条数', { exact: true }).selectOption(size)
      assert.equal(await rows.count(), Number(size))
      sameLayout(before, await fixedLayout(), `${viewport.width}x${viewport.height}, ${size} rows`)
    }
    assert.equal(await page.getByRole('main').evaluate(el => el.scrollHeight <= el.clientHeight + 1), true, '数据不能撑长右侧外层')
    assert.ok(await scrollArea.evaluate(el => el.scrollHeight > el.clientHeight), '50 条记录在表格内部滚动')
    const stickyBefore = await table.locator('thead').boundingBox()
    await scrollArea.evaluate(el => { el.scrollTop = el.scrollHeight })
    sameLayout(before, await fixedLayout(), '滚动表格后分页保持原位')
    const stickyAfter = await table.locator('thead th').first().boundingBox()
    assert.ok(stickyAfter.y >= before[3].y - 1 && stickyAfter.y <= before[3].y + 1, '滚动时表头固定')
    assert.ok(stickyBefore)
    await scrollArea.evaluate(el => { el.scrollTop = 0 })
    await page.screenshot({ path: path.join(out, `admin-cookie-fixed-${viewport.width}x${viewport.height}.png`), fullPage: false })
    await page.getByLabel('搜索账号', { exact: true }).fill('没有这个账号的固定区域测试')
    assert.equal(await rows.count(), 0)
    // 移动端需要在内部操作区滚动到搜索框，外层及分页仍然固定。
    const empty = await fixedLayout()
    for (const i of [0, 1, 3, 4]) sameLayout([before[i]], [empty[i]], '空结果保持外层尺寸')
    await page.getByRole('button', { name: '清空筛选', exact: true }).click()
    const controls = page.getByRole('region', { name: '账号操作与筛选', exact: true })
    await controls.evaluate(el => { el.scrollTop = 0 })
    const writesBefore = cookieWrites
    await page.getByRole('button', { name: '导入 Cookie', exact: true }).click()
    const boundedEditor = page.getByRole('region', { name: 'Cookie 导入编辑', exact: true })
    await boundedEditor.getByLabel('账号名称', { exact: true }).fill('固定区域表单验证')
    await boundedEditor.locator('textarea').fill(JSON.stringify(fakeCookie))
    assert.equal(await page.getByRole('main').evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollTop === 0), true, '表单聚焦只在内部滚动，不带动外层页面')
    await boundedEditor.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal(cookieWrites, writesBefore, '取消内部表单不保存测试数据')
    await controls.evaluate(el => { el.scrollTop = 0 })
  }
  pool.accounts = savedAccounts
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByText('30 个服务器账号，按账号名称排序', { exact: true }).waitFor({ state: 'attached' })
  await page.getByLabel('每页条数', { exact: true }).selectOption('10')
  assert.deepEqual(await table.locator('thead th').allTextContents(), ['账号名称', '登录状态', '账号来源', '启停状态', '豆包额度 / 今日提交', '近 30 天成功', '最近检查', 'Cookie 到期参考', '操作'])
  await page.mouse.move(10, 10)
  await page.screenshot({ path: path.join(out, 'admin-cookie-desktop.png'), fullPage: false })
  await page.setViewportSize({ width: 1487, height: 1058 })
  const paginationBox = await page.getByRole('navigation', { name: '账号列表分页' }).boundingBox()
  assert.ok(paginationBox && paginationBox.y + paginationBox.height <= 1058, '桌面分页入口在首屏可见')
  await page.screenshot({ path: path.join(out, 'admin-cookie-reference-size.png'), fullPage: false })
  await page.setViewportSize({ width: 1440, height: 1100 })
  // 参考图只包含右侧；保留 216px 侧栏，在原图 2048×1152 尺寸对比右侧内容。
  await page.setViewportSize({ width: 2264, height: 1152 })
  const main = page.getByRole('main')
  assert.equal(Math.round((await main.boundingBox()).width), 2048)
  assert.equal(await page.getByRole('complementary').evaluate(el => getComputedStyle(el).getPropertyValue('--accent').trim()), await page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--accent').trim()), '侧栏继续使用原全局主题')
  assert.equal(await scrollArea.evaluate(el => el.scrollWidth <= el.clientWidth), true, '宽屏完整显示九列与账号统计')
  const referencePager = await page.getByRole('navigation', { name: '账号列表分页' }).boundingBox()
  assert.ok(referencePager && referencePager.y + referencePager.height <= 1152)
  await main.screenshot({ path: path.join(out, 'admin-cookie-reference-content.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1487, height: 1058 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.screenshot({ path: path.join(out, 'admin-cookie-dark.png'), fullPage: false })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: path.join(out, 'admin-cookie-mobile.png'), fullPage: false })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '窄屏不溢出')
  // 新设置弹窗适配明暗主题和窄屏，取消不写任何配置。
  const writesBeforeDialogs = settingsWrites + accountWrites
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      await page.getByRole('button', { name: '账号池设置', exact: true }).click()
      await poolDialog.waitFor()
      const bounds = await poolDialog.boundingBox()
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 844)
      await poolDialog.getByLabel('同时生成数', { exact: true }).fill('3')
      await page.screenshot({ path: path.join(out, `pool-settings-${colorScheme}-${width}.png`), fullPage: false })
      await poolDialog.getByRole('button', { name: '取消', exact: true }).click()
      await page.getByRole('button', { name: '设置账号', exact: true }).first().click()
      await accountDialog.getByLabel('账号名称', { exact: true }).fill('取消不会保存')
      const accountBounds = await accountDialog.boundingBox()
      assert.ok(accountBounds.x >= 0 && accountBounds.x + accountBounds.width <= width && accountBounds.y >= 0 && accountBounds.y + accountBounds.height <= 844)
      await page.screenshot({ path: path.join(out, `account-settings-${colorScheme}-${width}.png`), fullPage: false })
      await page.keyboard.press('Escape')
      await accountDialog.waitFor({ state: 'hidden' })
    }
  }
  assert.equal(settingsWrites + accountWrites, writesBeforeDialogs)
  await page.getByRole('complementary').getByRole('link', { name: '服务商与价格', exact: true }).click()
  assert.deepEqual(await page.getByRole('tablist', { name: '服务商类型' }).getByRole('tab').allTextContents(), ['文本服务商', '图片服务商', '视频服务商'], '账号设置不再提供豆包号池分类')
  assert.equal(await page.getByRole('button', { name: '账号池设置', exact: true }).count(), 0)
  assert.equal(await page.locator('vite-error-overlay').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS: unified account management with legacy redirect and three provider tabs; same-page pool pricing/concurrency and account settings, direct enable/disable, invalid-login protection, revision conflicts and draft preservation, resume scheduling and modal light/dark/mobile; quota and statistics, delete conflict/pending/retry, fixed 0/10/20/50 rows and 100 accounts, filtering/pagination, no Cookie prefetch, single/batch import/edit/check, remote login handshake/cursor/close. No browser errors or real generation.')
} catch (error) {
  console.error(JSON.stringify({ errors, remoteTrace, dialogs: await page.getByRole('dialog').allTextContents() }))
  throw error
} finally { await browser.close(); for (const ws of websocket.clients) ws.terminate(); websocket.close(); await new Promise(resolve => fixture.close(resolve)) }
