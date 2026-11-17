// 管理后台信息架构与界面统一的隔离浏览器验收：本地静态 dist + 模拟 API，不连接生产、不发起生成。
// 运行：npm run build 后 PLAYWRIGHT_MODULE=<playwright/index.mjs> node scripts/admin-console.browser.mjs
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')
const out = path.resolve(process.env.QA_SCREENSHOTS || path.join(os.tmpdir(), 'admin-console-qa'))
await mkdir(out, { recursive: true })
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
await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${fixture.address().port}/admin/`

// —— 模拟数据 ——
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() - offset); return d.toISOString().slice(0, 10) }
const users = Array.from({ length: 23 }, (_, i) => ({
  id: i + 1, nickname: i === 0 ? '测试管理员' : `用户${String(i + 1).padStart(2, '0')}`, email: `user${i + 1}@example.com`,
  role: i < 2 ? 'admin' : 'user', status: i === 5 ? 'disabled' : 'active', createdAt: new Date(Date.now() - i * 86400000).toISOString(),
  balance: (i * 3.5).toFixed(2), inviteCode: `MJ-${1000 + i}`, invitedBy: i > 3 ? 2 : undefined,
}))
let codes = [
  { id: 'c1', last4: '1111', amount: '10', label: '双十一活动', createdAt: '2026-11-11T10:00:00Z', disabled: false },
  { id: 'c2', last4: '2222', amount: '10', label: '双十一活动', createdAt: '2026-11-11T10:00:00Z', disabled: false, usedBy: 4, usedAt: '2026-11-12T03:00:00Z' },
  { id: 'c3', last4: '3333', amount: '5', label: '故障补偿', createdAt: '2026-11-13T08:00:00Z', disabled: true },
]
const records = [
  { id: 'ur_1', userId: 3, userName: '用户03', kind: 'video', title: '第 3 集 · 镜头 12', model: 'seedance-2.0-fast', status: 'failed', createdAt: new Date().toISOString(), durationMs: 42000, error: '上游超时，已自动退款', walletTracked: true, events: [{ time: new Date().toISOString(), level: 'error', message: '上游超时' }] },
  { id: 'ur_2', userId: 4, userName: '用户04', kind: 'image', title: '角色定妆', model: 'gpt-image-2', status: 'succeeded', createdAt: new Date().toISOString(), durationMs: 9000, walletTracked: true, usage: { settled: true, actualCost: '0.5' } },
]
const pool = { enabled: true, concurrency: 1, revision: 3, prices: {}, timezone: 'Asia/Shanghai', nextReset: new Date().toISOString(), queued: 2, active: 1, accounts: [
  { id: 'a'.repeat(24), name: '主力账号', hosted: true, hostProvisioned: true, enabled: true, dailyLimit: 0, priority: 1, models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: true, status: '可用', submitted: 3, reserved: 0, remaining: 0, canvasCache: { url: '', revision: 0 }, hostSession: { revision: 1, source: 'cookie', status: 'valid', cookieCount: 3, updatedAt: Date.now(), checkedAt: Date.now(), expiresAt: 0, checkRequested: false, nextCheckAt: 0 }, statistics: { succeeded30Days: 12, succeededToday: 2 } },
  { id: 'b'.repeat(24), name: '备用账号', hosted: true, hostProvisioned: true, enabled: true, dailyLimit: 0, priority: 2, models: ['seedance-2.0-fast'], lastSeen: new Date().toISOString(), online: true, status: '登录失效', submitted: 0, reserved: 0, remaining: 0, canvasCache: { url: '', revision: 0 }, hostSession: { revision: 1, source: 'cookie', status: 'expired', cookieCount: 3, updatedAt: Date.now(), checkedAt: Date.now(), expiresAt: 0, checkRequested: false, nextCheckAt: 0 }, statistics: { succeeded30Days: 0, succeededToday: 0 } },
] }
const routes = { groups: [
  { id: 'r1', name: 'Seedance 极速', icon: '✦', kind: 'video', model: 'seedance-2.0-fast', threshold: 5, enabled: true, revision: 2, members: [{ provider: 'v1', priority: 1, failures: 5, blocked: true, lastError: '连续超时' }, { provider: 'v2', priority: 2, failures: 0, blocked: false }], activeRequests: 1 },
  { id: 'r2', name: 'GPT 图片', icon: '◆', kind: 'image', model: 'gpt-image-2', threshold: 5, enabled: true, revision: 1, members: [{ provider: 'i1', priority: 1, failures: 0, blocked: false }], activeRequests: 0 },
  { id: 'r3', name: '写作助手', icon: '✺', kind: 'text', model: 'writer-model', threshold: 5, enabled: true, revision: 1, members: [{ provider: 't1', priority: 1, failures: 0, blocked: false }, { provider: 't2', priority: 2, failures: 0, blocked: false }], activeRequests: 0 },
], providers: [{ id: 't1', name: '官方接口', kind: 'text', models: ['writer-model'], enabled: true }, { id: 't2', name: '中转接口', kind: 'text', models: ['writer-model'], enabled: true }, { id: 't3', name: '备用接口', kind: 'text', models: ['writer-model'], enabled: true }, { id: 'v1', name: '喵呜', kind: 'video', models: ['seedance-2.0-fast'], enabled: true }, { id: 'v2', name: '易红', kind: 'video', models: ['seedance-2.0-fast'], enabled: true }, { id: 'i1', name: '图片服务', kind: 'image', models: ['gpt-image-2'], enabled: true }], textModels: ['writer-model'], imageModels: ['gpt-image-2'], videoModels: ['seedance-2.0-fast'],
  // 文本分组有效能力由服务端计算；这里模拟其结果（中转接口在 Chat Completions 下关闭了工具）。
  textCapabilities: { r3: { status: 'ready', tools: false, vision: true, candidates: [
    { provider: 't1', providerName: '官方接口', priority: 1, status: 'active', family: 'openai', protocol: 'responses', tools: true, vision: true },
    { provider: 't2', providerName: '中转接口', priority: 2, status: 'active', family: 'anthropic', protocol: 'chat_completions', tools: false, vision: true },
  ] } } }
const capabilityPreviews = []
const monitor = { collectedAt: new Date().toISOString(), os: 'linux', architecture: 'amd64', hostname: 'qa-host', uptimeSeconds: 864000, cpu: { cores: 2, usagePercent: 37.5, sampleSeconds: 1 }, load: { one: 0.8, five: 0.6, fifteen: 0.5 }, memory: { total: 4e9, used: 2.6e9, available: 1.4e9, usedPercent: 65 }, swap: { total: 0, used: 0, available: 0, usedPercent: 0 }, disks: [{ mount: '/', filesystem: 'ext4', total: 8e10, used: 6.8e10, available: 1.2e10, usedPercent: 85 }], process: { uptimeSeconds: 3600, rss: 2.1e8, heapAllocated: 8e7, heapReserved: 1.2e8, goroutines: 120, gcCount: 40 }, warnings: [] }

const calls = []
const errors = []
const notIntegrated = ['/api/admin/me/permissions', '/api/admin/finance/', '/api/admin/audit-logs', '/api/admin/announcements', '/api/admin/roles', '/api/admin/admins']

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
const page = await context.newPage()
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => {
  if (message.type() !== 'error' && message.type() !== 'warning') return
  const url = message.location().url
  if (message.text().includes('404') && notIntegrated.some(prefix => url.includes(prefix))) return
  errors.push(`${message.text()} ${url}`)
})
await page.route('**/api/**', async route => {
  const request = route.request(), url = new URL(request.url()), method = request.method(), p = url.pathname
  calls.push({ method, path: p, search: url.search, body: request.postData() })
  if (notIntegrated.some(prefix => p.startsWith(prefix))) return route.fulfill({ status: 404, contentType: 'text/plain', body: '404 page not found' })
  let data
  if (p === '/api/admin/me') data = { id: 1, role: 'admin', nickname: '测试管理员', email: 'admin@example.com', createdAt: '' }
  else if (p === '/api/admin/stats') data = { users: { total: 23, active: 22, disabled: 1, admins: 2 } }
  else if (p === '/api/admin/stats/trend') data = { days: 14, list: Array.from({ length: 14 }, (_, i) => ({ date: day(13 - i), email: (i * 3) % 5, phone: (i * 2) % 4 })) }
  else if (p === '/api/admin/users' && method === 'GET') {
    const size = Number(url.searchParams.get('pageSize') || 20), pageNo = Number(url.searchParams.get('page') || 1)
    const list = users.filter(u => (!url.searchParams.get('status') || u.status === url.searchParams.get('status')) && (!url.searchParams.get('role') || u.role === url.searchParams.get('role')))
    data = { list: list.slice((pageNo - 1) * size, pageNo * size), total: list.length, page: pageNo, pageSize: size }
  } else if (/^\/api\/admin\/users\/\d+$/.test(p) && method === 'PUT') { const id = Number(p.split('/').at(-1)); Object.assign(users.find(u => u.id === id), JSON.parse(request.postData())); data = null }
  else if (/^\/api\/admin\/users\/\d+\/wallet$/.test(p)) data = { available: '12.5', balance: '12.5', currency: 'CNY', entries: [{ id: 'e1', amount: '20', balance: '20', kind: '充值', reason: '首充', createdAt: '2026-11-10 10:00' }, { id: 'e2', amount: '-7.5', balance: '12.5', kind: '消费', reason: '视频生成', createdAt: '2026-11-12 10:00' }], charges: [{ id: 'ch1', label: '视频生成', usage: { taskId: 't1', status: '待核对', settled: false }, createdAt: '2026-11-12' }] }
  else if (p === '/api/admin/workflow-concurrency/users') data = (url.searchParams.get('ids') || '').split(',').filter(Boolean).map(id => ({ userId: Number(id), limit: 0, revision: 1, defaultLimit: 2, effectiveLimit: 2 }))
  else if (p === '/api/admin/workflow-concurrency' && method === 'GET') data = { perUser: 2, perProvider: 4, revision: 1 }
  else if (p === '/api/admin/wallet/codes' && method === 'GET') data = codes
  else if (p === '/api/admin/wallet/codes' && method === 'POST') {
    const body = JSON.parse(request.postData()); assert.ok(body.requestId, '创建兑换码带 requestId')
    const created = Array.from({ length: body.count }, (_, i) => ({ id: `n${codes.length + i}`, code: `QA-FULL-CODE-${i}`, last4: `90${i}0`, amount: body.amount, label: body.label, createdAt: new Date().toISOString(), disabled: false }))
    codes = [...created.map(({ code, ...rest }) => rest), ...codes]; data = created
  } else if (p.startsWith('/api/admin/wallet/codes/') && method === 'DELETE') { const id = decodeURIComponent(p.split('/').at(-1)); codes = codes.map(c => c.id === id ? { ...c, disabled: true } : c); data = null }
  else if (p === '/api/admin/usage-records') {
    const status = url.searchParams.get('status'), size = Number(url.searchParams.get('pageSize') || 20)
    const list = records.filter(r => !status || r.status === status)
    data = { list: list.slice(0, size), total: list.length + (size === 1 ? 38 : 0), page: 1, pageSize: size }
  } else if (p.startsWith('/api/admin/usage-records/')) data = records.find(r => r.id === decodeURIComponent(p.split('/').at(-1)))
  else if (p === '/api/admin/text-providers') data = { list: [{ id: 't1', name: 'DeepSeek', base: 'https://api.deepseek.com/v1', models: ['deepseek-chat'], enabled: true, keyMasked: 'sk-****abcd' }], models: ['deepseek-chat', 'deepseek-reasoner'] }
  else if (p === '/api/admin/image-providers') data = { list: [{ id: 'i1', name: '图片服务', protocol: 'image-tasks', base: 'https://img.example.com', publicBase: '', models: ['gpt-image-2'], enabled: true, keyMasked: 'sk-****1234' }], models: ['gpt-image-2'] }
  else if (p === '/api/admin/video-providers') data = { list: [{ id: 'v1', name: '喵呜', protocol: 'miaowu', base: 'https://video.example.com', publicBase: '', models: ['seedance-2.0-fast'], enabled: true, keyMasked: 'sk-****9999', autoSync: true, syncedAt: new Date().toISOString(), catalog: [{ model: 'seedance-2.0-fast' }] }], protocols: ['miaowu', 'yihong'], modelsByProtocol: { miaowu: ['seedance-2.0-fast'], yihong: ['seedance-2.0'] } }
  // 智能助手设置页（系统设置的子页）随助手功能加入；此前夹具缺少该接口，补齐只读数据。
  else if (p === '/api/admin/agent/settings' && method === 'GET') data = { settings: { revision: 1, enabledSkills: ['canvas-help'], models: [], defaultModel: '', costLimitMicros: 1000000 }, catalog: { skills: [{ id: 'canvas-help', title: '画布使用帮助' }], models: [] } }
  else if (p === '/api/admin/model-routes' && method === 'GET') data = routes
  else if (p === '/api/admin/model-routes/capabilities' && method === 'POST') {
    const draft = JSON.parse(request.postData()); capabilityPreviews.push(draft)
    const withRelay = draft.members.some(member => member.provider === 't2')
    data = { status: 'ready', tools: !withRelay, vision: true, candidates: draft.members.map(member => ({ provider: member.provider, providerName: member.provider === 't3' ? '备用接口' : member.provider === 't2' ? '中转接口' : '官方接口', priority: member.priority, status: 'active', family: 'openai', protocol: 'responses', tools: member.provider !== 't2', vision: true })) }
  }
  else if (p.startsWith('/api/admin/model-prices/')) data = { kind: 'image', id: 'i1', models: [] }
  else if (p === '/api/admin/video-api/models') data = { models: [{ id: 'seedance-fast', name: 'Seedance Fast', routeRef: 'route:r1', enabled: true, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-10T00:00:00Z' }], routes: [{ ref: 'route:r1', name: 'Seedance 极速', model: 'seedance-2.0-fast', capabilities: {} }] }
  else if (p === '/api/admin/video-api/keys') data = [{ id: 'k1', name: '客户 A', userId: 4, prefix: 'sk-live-ab', createdAt: '2026-11-02T00:00:00Z' }]
  else if (p === '/api/admin/browser-video-pool') data = pool
  else if (p === '/api/admin/browser-video-pool/host') data = { enabled: true, ready: true, maxActive: 1, profiles: [] }
  else if (p === '/api/admin/example-canvas') data = { enabled: true, sourceUserId: 3, sourceWorkflowId: 'w1', revision: '1', name: '示例：仙侠开篇', nodeCount: 12 }
  else if (/^\/api\/admin\/users\/\d+\/view\/workflows$/.test(p)) data = [{ id: 'w1', name: '示例：仙侠开篇', nodeCount: 12 }]
  else if (p === '/api/admin/mail-settings') data = { enabled: true, host: 'smtp.example.com', port: '465', user: 'noreply@example.com', fromName: '漫剧造梦场', hasPassword: true }
  else if (p === '/api/admin/system-monitor') data = monitor
  else { errors.push(`unexpected API ${method} ${p}`); return route.fulfill({ status: 404, contentType: 'text/plain', body: 'unexpected' }) }
  await route.fulfill({ json: { code: 0, message: 'ok', data } })
})

const nav = () => page.getByRole('complementary').getByRole('navigation', { name: '后台页面' })
const hash = () => new URL(page.url()).hash
const noPageScroll = async label => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, `${label}: 页面不出现整页横向滚动`)

try {
  // 1. 旧地址改写，直接打开、刷新均落在新地址
  for (const [legacy, target, heading] of [
    ['#/account-settings/video', '#/providers/video', '服务商与价格'],
    ['#/account-settings', '#/providers/image', '服务商与价格'],
    ['#/settings', '#/settings/concurrency', '系统设置'],
    ['#/cookie-management', '#/doubao-accounts', '豆包账号池'],
    ['#/account-settings/doubao-pool', '#/doubao-accounts', '豆包账号池'],
    ['#/not-a-page', '#/overview', '数据概览'],
  ]) {
    await page.goto(base + legacy)
    await page.getByRole('heading', { level: 1, name: heading, exact: true }).waitFor()
    await page.waitForFunction(expected => location.hash === expected, target)
    await page.reload()
    await page.getByRole('heading', { level: 1, name: heading, exact: true }).waitFor()
    assert.equal(hash(), target, `${legacy} 刷新后仍是 ${target}`)
  }
  await page.goto(base + '#/providers/video')
  assert.equal(await page.getByRole('tab', { name: '视频服务商' }).getAttribute('aria-selected'), 'true')
  assert.equal(await nav().getByRole('link', { name: '服务商与价格' }).getAttribute('aria-current'), 'page')

  // 2. 概览运营卡片与告警铃铛（账号失效、分组故障、磁盘 85%、今日失败）
  await page.goto(base + '#/overview')
  const ops = page.getByRole('region', { name: '运营状态' })
  await ops.getByText('失败请求').waitFor()
  await page.getByRole('button', { name: /告警与待办，\d+ 项需要处理/ }).waitFor()
  await page.screenshot({ path: path.join(out, 'overview-alerts-closed.png') })
  await page.getByRole('button', { name: /告警与待办/ }).click()
  const panel = page.getByRole('region', { name: '告警与待办' })
  await panel.getByRole('link', { name: /已启用的豆包账号需要处理/ }).waitFor()
  await panel.getByRole('link', { name: /Seedance 极速/ }).waitFor()
  await panel.getByRole('link', { name: /磁盘 \/ 已使用 85/ }).waitFor()
  await page.screenshot({ path: path.join(out, 'overview-alerts-open.png') })
  await panel.getByRole('link', { name: /今日有 \d+ 条失败请求/ }).click()
  await page.getByRole('heading', { level: 1, name: '使用记录' }).waitFor()
  assert.match(hash(), /^#\/usage-records\?status=failed&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/)
  await page.waitForFunction(() => document.querySelector('select') && [...document.querySelectorAll('select')].some(s => s.value === 'failed'))
  assert.ok(calls.some(c => c.path === '/api/admin/usage-records' && c.search.includes('status=failed') && c.search.includes('pageSize=20')), '链接带入的失败筛选被用于查询')
  await page.getByRole('button', { name: '查看 第 3 集 · 镜头 12 的日志' }).click()
  const detail = page.getByRole('dialog', { name: '请求详情' })
  await detail.getByText('上游超时，已自动退款').first().waitFor()
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'hidden' })

  // 3. 侧栏分组折叠与记忆、当前分组不可折叠、键盘导航
  await page.goto(base + '#/overview')
  const systemToggle = page.getByRole('button', { name: '系统', exact: true })
  await systemToggle.click()
  assert.equal(await systemToggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await nav().getByRole('link', { name: '系统监控' }).isVisible(), false)
  await page.reload()
  await page.getByRole('heading', { level: 1, name: '数据概览' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '系统', exact: true }).getAttribute('aria-expanded'), 'false', '折叠状态刷新后保留')
  await page.getByRole('button', { name: '系统', exact: true }).click()
  assert.equal(await nav().getByRole('link', { name: '系统监控' }).isVisible(), true)
  const overviewToggle = page.getByRole('button', { name: '概览', exact: true })
  assert.equal(await overviewToggle.getAttribute('aria-disabled'), 'true')
  await overviewToggle.click({ force: true })
  assert.equal(await overviewToggle.getAttribute('aria-expanded'), 'true', '当前页面所在分组始终展开')
  await nav().getByRole('link', { name: '余额与兑换码' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { level: 1, name: '余额与兑换码' }).waitFor()
  assert.equal(await nav().getByRole('link', { name: '余额与兑换码' }).getAttribute('aria-current'), 'page')
  for (const name of ['收入与消费', '站内公告', '操作审计', '管理员与权限']) assert.match(await nav().getByRole('link', { name: new RegExp(name) }).textContent(), /预览/)

  // 4. 兑换码页：列表、筛选、创建、停用（二次确认）、导出只含尾号
  const codeTable = page.getByRole('region', { name: '兑换码列表（可横向滚动）' })
  await codeTable.getByText('****1111').waitFor()
  await page.getByLabel('兑换码状态').selectOption('disabled')
  assert.equal(await codeTable.locator('tbody tr').count(), 1)
  await page.getByLabel('兑换码状态').selectOption('')
  await page.getByLabel('兑换码面额').fill('20')
  await page.getByLabel('兑换码数量').fill('2')
  await page.getByLabel('批次备注').fill('QA 批次')
  await page.getByRole('button', { name: '创建兑换码' }).click()
  await page.getByRole('status').filter({ hasText: '已创建，请立即复制或下载' }).waitFor()
  await page.getByText('QA-FULL-CODE-0').waitFor()
  const createCall = calls.findLast(c => c.path === '/api/admin/wallet/codes' && c.method === 'POST')
  assert.deepEqual({ ...JSON.parse(createCall.body), requestId: 'x' }, { amount: '20', count: 2, label: 'QA 批次', expiresAt: '', requestId: 'x' })
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '导出当前列表' }).click()])
  const csv = await readFile(await download.path(), 'utf8')
  assert.ok(csv.includes('****1111') && !csv.includes('QA-FULL-CODE'), '导出只含尾号')
  await page.getByRole('button', { name: '停用尾号 1111 的兑换码' }).click()
  const confirm = page.getByRole('dialog', { name: '停用兑换码' })
  await confirm.waitFor()
  await page.screenshot({ path: path.join(out, 'wallet-disable-confirm.png') })
  await confirm.getByRole('button', { name: '停用' }).click()
  await page.getByRole('status').filter({ hasText: '尾号 1111 的兑换码已停用' }).waitFor()
  assert.ok(calls.some(c => c.method === 'DELETE' && c.path === '/api/admin/wallet/codes/c1'))

  // 5. 用户管理：余额抽屉、更多菜单停用（二次确认）、用户详情抽屉
  await nav().getByRole('link', { name: '用户管理' }).click()
  const userRow = page.getByRole('row').filter({ hasText: '用户03' })
  await userRow.getByRole('button', { name: '余额 / 充值' }).click()
  const wallet = page.getByRole('dialog', { name: '用户余额管理' })
  await wallet.getByText('¥12.5').first().waitFor()
  await page.keyboard.press('Escape')
  await wallet.waitFor({ state: 'hidden' })
  await userRow.getByRole('button', { name: '更多操作：用户03' }).click()
  await page.getByRole('group', { name: '更多操作：用户03' }).getByRole('button', { name: '停用' }).click()
  const stop = page.getByRole('dialog', { name: '停用账号' })
  await stop.getByRole('button', { name: '停用账号' }).click()
  await page.getByRole('status').filter({ hasText: '已停用「用户03」' }).waitFor()
  assert.ok(calls.some(c => c.method === 'PUT' && c.path === '/api/admin/users/3' && JSON.parse(c.body).status === 'disabled'))
  await userRow.getByRole('button', { name: '用户03', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: '用户03 的详情' })
  await drawer.getByText('近期使用记录').waitFor()
  await drawer.getByText('待核对扣费').waitFor()
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(out, 'users-detail-drawer.png') })
  await drawer.getByRole('button', { name: '余额 / 充值' }).click()
  await page.getByRole('dialog', { name: '用户余额管理' }).waitFor()
  assert.equal(await drawer.isVisible(), false, '详情抽屉先关闭再打开余额抽屉')
  await page.keyboard.press('Escape')
  assert.equal(await page.getByRole('region', { name: '用户列表（可横向滚动）' }).locator('th[data-sticky="end"]').evaluate(el => getComputedStyle(el).position), 'sticky', '操作列固定在右侧')

  // 6. 子页：点击、方向键、刷新与前进后退
  await nav().getByRole('link', { name: '服务商与价格' }).click()
  await page.getByRole('tab', { name: '图片服务商', selected: true }).focus()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => location.hash === '#/providers/video')
  await page.getByRole('heading', { name: '视频服务商' }).waitFor()
  await page.keyboard.press('Home')
  await page.waitForFunction(() => location.hash === '#/providers/text')
  await page.reload()
  assert.equal(await page.getByRole('tab', { name: '文本服务商' }).getAttribute('aria-selected'), 'true')
  await page.goBack()
  await page.waitForFunction(() => location.hash === '#/providers/video')
  await page.goForward()
  await page.waitForFunction(() => location.hash === '#/providers/text')
  await page.getByRole('button', { name: '添加服务商' }).click()
  const providerDrawer = page.getByRole('dialog', { name: '添加文本服务商' })
  await providerDrawer.waitFor()
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(out, 'providers-drawer.png') })
  await providerDrawer.getByRole('button', { name: '取消' }).click()

  // 系统设置：子页切换保留未保存的输入
  await nav().getByRole('link', { name: '系统设置' }).click()
  await page.getByLabel('默认单用户最大并发').fill('7')
  await page.getByRole('tab', { name: '邮件服务' }).click()
  await page.waitForFunction(() => location.hash === '#/settings/mail')
  await page.getByLabel('SMTP 服务器').waitFor()
  await page.getByRole('tab', { name: '任务并发' }).click()
  assert.equal(await page.getByLabel('默认单用户最大并发').inputValue(), '7', '切换子页不丢失草稿')

  // 模型分组：长表单在右侧抽屉，Esc 关闭
  await nav().getByRole('link', { name: '模型分组' }).click()
  await page.getByText('1 个故障停用').waitFor()
  await page.getByRole('button', { name: '添加图片路由组' }).click()
  const routeDrawer = page.getByRole('dialog', { name: '配置模型路由组' })
  await routeDrawer.waitFor()
  const routeBox = await routeDrawer.boundingBox()
  assert.ok(routeBox.x + routeBox.width >= 1439 && routeBox.x > 600, '分组配置为右侧抽屉')
  await page.keyboard.press('Escape')
  await routeDrawer.waitFor({ state: 'hidden' })
  // 文本分组的有效能力：卡片展示服务端结论与原因，候选明细可展开；不默认支持。
  const textCard = page.locator('article').filter({ has: page.getByRole('heading', { name: /写作助手/ }) })
  const caps = textCard.getByRole('region', { name: '有效能力' })
  await caps.getByText('仅问答 · 支持图片输入', { exact: true }).waitFor()
  await caps.getByText('中转接口 不支持工具调用，分组仅问答。', { exact: true }).waitFor()
  await caps.getByText('按 2 个参与路由的候选计算：官方接口、中转接口。', { exact: true }).waitFor()
  await caps.getByText('候选明细（2）').click()
  await caps.getByText('Anthropic · Chat Completions · 工具：不支持 · 图片输入：支持', { exact: true }).waitFor()
  assert.equal(await page.locator('article').filter({ has: page.getByRole('heading', { name: /GPT 图片/ }) }).getByRole('region', { name: '有效能力' }).count(), 0, '图片分组不显示文本能力')
  await page.screenshot({ path: path.join(out, 'model-routes-capabilities.png'), fullPage: true })
  // 编辑草稿：打开时直接使用已保存结果；取消中转接口、加入备用接口后由服务端只读预览，不保存。
  await textCard.getByRole('button', { name: '编辑分组 写作助手' }).click()
  await routeDrawer.waitFor()
  const preview = routeDrawer.getByRole('region', { name: '预览' })
  await preview.getByText('仅问答 · 支持图片输入', { exact: true }).waitFor()
  assert.equal(capabilityPreviews.length, 0, '打开编辑时不重复计算')
  await routeDrawer.getByRole('checkbox', { name: '中转接口', exact: true }).uncheck()
  await preview.getByText('支持工具调用 · 支持图片输入', { exact: true }).waitFor()
  await routeDrawer.getByRole('checkbox', { name: '备用接口', exact: true }).check()
  await preview.getByText('按 2 个参与路由的候选计算：官方接口、备用接口。', { exact: true }).waitFor()
  assert.equal(capabilityPreviews.length, 2)
  assert.deepEqual(capabilityPreviews.at(-1), { kind: 'text', model: 'writer-model', members: [{ provider: 't1', priority: 1 }, { provider: 't3', priority: 20 }] }, '预览只提交编号与优先级，不带故障状态')
  assert.ok(!calls.some(call => call.method !== 'GET' && call.path.startsWith('/api/admin/model-routes') && !call.path.endsWith('/capabilities')), '预览不保存分组')
  await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: 'dark' })
  await page.screenshot({ path: path.join(out, 'model-routes-capabilities-mobile-dark.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, '窄屏无横向滚动')
  await page.setViewportSize({ width: 1440, height: 900 }); await page.emulateMedia({ colorScheme: 'light' })
  await page.keyboard.press('Escape')
  await routeDrawer.waitFor({ state: 'hidden' })

  // 预览页：后端未接入
  for (const name of ['收入与消费', '站内公告', '操作审计', '管理员与权限']) {
    await nav().getByRole('link', { name: new RegExp(name) }).click()
    await page.getByRole('heading', { level: 1, name }).waitFor()
    await page.getByText('后端未接入').waitFor()
  }

  // 7. Ctrl+K 快速跳转（只跳转页面）
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: '快速跳转页面' })
  await palette.waitFor()
  await palette.getByRole('combobox', { name: '搜索页面' }).fill('邮件')
  await page.screenshot({ path: path.join(out, 'command-palette.png') })
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => location.hash === '#/settings/mail')
  await palette.waitFor({ state: 'hidden' })

  // 8. 主题三态切换与记忆
  await page.getByRole('button', { name: '深色' }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
  await page.reload()
  await page.getByRole('heading', { level: 1, name: '系统设置' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', '主题刷新后保留')
  assert.equal(await page.getByRole('button', { name: '深色' }).getAttribute('aria-pressed'), 'true')
  await page.getByRole('button', { name: '跟随系统' }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), undefined)

  // 9. 窄屏图标栏、手机抽屉（焦点锁定、Esc 关闭、焦点归还）
  await page.setViewportSize({ width: 900, height: 900 })
  await page.goto(base + '#/users')
  await page.getByRole('heading', { level: 1, name: '用户管理' }).waitFor()
  assert.equal(Math.round((await page.getByRole('complementary').boundingBox()).width), 64, '≤900px 收为图标栏')
  assert.equal(await nav().getByRole('link', { name: '使用记录' }).isVisible(), true, '图标栏保留每个入口的无障碍名称')
  await noPageScroll('900 用户管理')
  await page.setViewportSize({ width: 390, height: 844 })
  // 从图标栏切到手机宽度时有 0.22s 收起动画，等待其结束。
  await page.locator('#admin-sidebar').waitFor({ state: 'hidden', timeout: 2000 })
  const menuButton = page.getByRole('button', { name: '打开导航' })
  await menuButton.click()
  const drawerNav = page.getByRole('dialog', { name: '管理后台导航' })
  await drawerNav.waitFor()
  assert.ok(await drawerNav.evaluate(el => el.contains(document.activeElement)), '打开后焦点在抽屉内')
  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab')
  assert.ok(await drawerNav.evaluate(el => el.contains(document.activeElement)), 'Tab 焦点锁定在抽屉内')
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(out, 'mobile-drawer.png') })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '打开导航')
  assert.equal(await menuButton.getAttribute('aria-expanded'), 'false')
  await menuButton.click()
  await drawerNav.getByRole('link', { name: '系统监控' }).click()
  await page.getByRole('heading', { level: 1, name: '系统监控' }).waitFor()
  assert.equal(await menuButton.getAttribute('aria-expanded'), 'false', '选择页面后抽屉关闭')

  // 10. 各页面截图：1440 / 900 / 390 × 浅色 / 深色，并检查无整页横向滚动
  const shots = ['overview', 'users', 'wallet', 'usage-records', 'providers/image', 'model-routes', 'video-api', 'doubao-accounts', 'settings/concurrency', 'system-monitor', 'finance', 'admin-roles/roles']
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      for (const target of shots) {
        await page.goto(base + '#/' + target)
        await page.locator('main h1').waitFor()
        await page.waitForLoadState('networkidle')
        await noPageScroll(`${target} ${width} ${scheme}`)
        // 鼠标移到顶栏空白处并等过渡结束，截图不带悬停与切换动画残影。
        await page.mouse.move(Math.round(width * 0.6), 26)
        await page.waitForTimeout(250)
        await page.screenshot({ path: path.join(out, `${target.replace('/', '-')}-${width}-${scheme}.png`) })
      }
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })

  assert.deepEqual(errors, [])
  console.log(`PASS: legacy redirects/reload/history, collapsible sidebar with memory, active highlight, keyboard nav, 900 rail and 390 drawer (focus trap, Esc, focus return), sub-tab hash sync and arrow keys, wallet list/filter/create/disable/export, user drawers and confirm, settings draft kept across tabs, route drawer, preview pages, Ctrl+K, theme memory, ${shots.length * 6} screenshots in ${out}. No real backend.`)
} catch (error) {
  console.error(JSON.stringify({ errors, url: page.url() }))
  await page.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await new Promise(resolve => fixture.close(resolve))
}
