import test from 'node:test'
import assert from 'node:assert/strict'
import { navGroups, pages, resolveHash, routeHash } from '../src/utils/adminRoutes.ts'
import { buildNav, filterPalette, paletteEntries } from '../src/pages/dashboard/logic/navModel.ts'
import { capabilityView } from '../src/pages/dashboard/model-routes/logic/routeCapabilities.ts'

const all = () => true

test('所有新地址都能直接解析，不需要改写', () => {
  const cases = [
    ['#/overview', 'overview', null], ['#/finance', 'finance', null],
    ['#/users', 'users', null], ['#/wallet', 'wallet', null], ['#/usage-records', 'usage-records', null], ['#/announcements', 'announcements', null],
    ['#/providers/text', 'providers', 'text'], ['#/providers/image', 'providers', 'image'], ['#/providers/video', 'providers', 'video'],
    ['#/model-routes', 'model-routes', null], ['#/video-api', 'video-api', null], ['#/doubao-accounts', 'doubao-accounts', null],
    ['#/settings/concurrency', 'settings', 'concurrency'], ['#/settings/example', 'settings', 'example'],
    ['#/settings/mail', 'settings', 'mail'], ['#/settings/registration', 'settings', 'registration'],
    ['#/system-monitor', 'system-monitor', null], ['#/audit-logs', 'audit-logs', null],
    ['#/admin-roles/roles', 'admin-roles', 'roles'], ['#/admin-roles/members', 'admin-roles', 'members'],
  ]
  for (const [hash, page, tab] of cases) {
    const resolved = resolveHash(hash)
    assert.equal(resolved.redirect, false, hash)
    assert.equal(resolved.canonical, hash)
    assert.equal(resolved.route.page, page, hash)
    assert.equal(resolved.route.tab, tab, hash)
  }
})

test('旧地址全部改写到新地址', () => {
  const cases = [
    ['#/account-settings', '#/providers/image'],
    ['#/account-settings/text', '#/providers/text'],
    ['#/account-settings/image', '#/providers/image'],
    ['#/account-settings/video', '#/providers/video'],
    ['#/account-settings/doubao-pool', '#/doubao-accounts'],
    ['#/cookie-management', '#/doubao-accounts'],
    ['#/settings', '#/settings/concurrency'],
    ['#account-settings/video', '#/providers/video'],
  ]
  for (const [hash, target] of cases) {
    const resolved = resolveHash(hash)
    assert.equal(resolved.redirect, true, hash)
    assert.equal(resolved.canonical, target, hash)
    // 改写后的地址本身稳定，不会再次跳转。
    assert.equal(resolveHash(target).redirect, false, target)
  }
})

test('未知地址回到概览，缺省或未知子页回到第一个子页', () => {
  for (const hash of ['', '#', '#/', '#/nope', '#/admin', '#/nope?status=failed']) {
    const resolved = resolveHash(hash)
    assert.equal(resolved.canonical, '#/overview', hash)
    assert.equal(resolved.route.page, 'overview')
    assert.equal(resolved.route.query, '', '未知页面不带走查询串')
  }
  assert.equal(resolveHash('#/providers').canonical, '#/providers/image', '与旧「账号设置」入口一致，默认图片服务商')
  assert.equal(resolveHash('#/providers/unknown').canonical, '#/providers/image')
  assert.equal(resolveHash('#/settings/unknown').canonical, '#/settings/concurrency')
  assert.equal(resolveHash('#/admin-roles').canonical, '#/admin-roles/roles')
  assert.equal(resolveHash('#/users/123').canonical, '#/users')
})

test('使用记录等页面保留查询串作为初始筛选', () => {
  const hash = '#/usage-records?status=failed&from=2026-11-16&to=2026-11-16'
  assert.deepEqual(resolveHash(hash), { route: { page: 'usage-records', tab: null, query: 'status=failed&from=2026-11-16&to=2026-11-16' }, canonical: hash, redirect: false })
  assert.equal(resolveHash('#/usage-records/x?userId=3').canonical, '#/usage-records?userId=3')
  assert.equal(routeHash('settings', 'mail'), '#/settings/mail')
  assert.equal(routeHash('settings', 'bad'), '#/settings/concurrency')
})

test('每个页面都属于侧栏分组，地址可往返', () => {
  const groupIDs = new Set(navGroups.map(group => group.id))
  for (const page of pages) {
    assert.ok(groupIDs.has(page.group), page.id)
    assert.equal(resolveHash(routeHash(page.id)).route.page, page.id)
  }
  const nav = buildNav(resolveHash('#/providers/video').route, all)
  assert.deepEqual(nav.map(group => group.label), ['概览', '用户与运营', '模型与渠道', '豆包渠道', '系统'])
  assert.equal(nav.find(group => group.active)?.id, 'models')
  assert.equal(nav.flatMap(group => group.items).filter(item => item.active).length, 1)
  assert.deepEqual(nav.flatMap(group => group.items).filter(item => item.preview).map(item => item.id).sort(), ['admin-roles', 'announcements', 'audit-logs', 'finance'])
})

test('无查看权限的页面不出现在侧栏与快速跳转中', () => {
  const can = key => key !== 'finance.view' && key !== 'doubao.view'
  const nav = buildNav(resolveHash('#/overview').route, can)
  const ids = nav.flatMap(group => group.items.map(item => item.id))
  assert.ok(!ids.includes('finance') && !ids.includes('doubao-accounts'))
  assert.ok(!nav.some(group => group.id === 'doubao'), '空分组隐藏')
  const entries = paletteEntries(can)
  assert.ok(!entries.some(entry => entry.href.startsWith('#/finance')))
})

test('快速跳转按名称、子页与关键词搜索', () => {
  const entries = paletteEntries(all)
  assert.equal(filterPalette(entries, '兑换码')[0].href, '#/wallet')
  assert.equal(filterPalette(entries, '邮件')[0].href, '#/settings/mail')
  assert.ok(filterPalette(entries, 'cookie').some(entry => entry.href === '#/doubao-accounts'))
  assert.ok(filterPalette(entries, '账号设置').some(entry => entry.href.startsWith('#/providers')), '旧名称仍可搜到')
  assert.equal(filterPalette(entries, '不存在的页面').length, 0)
  assert.equal(filterPalette(entries, '').length, entries.length)
})

test('分组有效能力：只展示服务端结论并说明原因，无结果或无可用候选时不默认支持', () => {
  assert.equal(capabilityView(undefined), undefined)
  const candidates = [
    { provider: 'a', providerName: '甲', priority: 1, status: 'active', family: 'openai', protocol: 'responses', tools: true, vision: true },
    { provider: 'b', providerName: '乙', priority: 2, status: 'active', family: 'anthropic', protocol: 'chat_completions', tools: false, vision: true, toolsDisabled: 'price' },
    { provider: 'c', providerName: '丙', priority: 3, status: 'active', family: 'deepseek', protocol: 'chat_completions', tools: true, vision: false },
    { provider: 'd', providerName: '丁', priority: 4, status: 'invalid', family: 'deepseek', protocol: 'responses', tools: false, vision: false, reason: 'DeepSeek 系列不支持 responses 协议' },
    { provider: 'e', priority: 5, status: 'blocked', tools: false, vision: false, reason: '连续故障已停用，恢复前不参与路由' },
  ]
  const view = capabilityView({ status: 'ready', tools: false, vision: false, candidates })
  assert.equal(view.title, '仅问答 · 不支持图片输入'); assert.equal(view.tone, 'warning')
  assert.deepEqual(view.lines, ['按 3 个参与路由的候选计算：甲、乙、丙。', '乙 不支持工具调用，分组仅问答。', '丙 不支持图片输入，分组不接收图片。', '配置无效、发送前会被拒绝：丁。', '未参与路由：e。'])
  assert.deepEqual(view.candidates.map(c => [c.name, c.status, c.tone]), [['甲', '参与路由', 'success'], ['乙', '参与路由', 'success'], ['丙', '参与路由', 'success'], ['丁', '配置无效', 'danger'], ['e', '故障停用', 'warning']])
  assert.equal(view.candidates[1].detail, 'Anthropic · Chat Completions · 工具：已在模型价格中关闭 · 图片输入：支持')
  assert.match(view.candidates[3].detail, /DeepSeek · Responses：DeepSeek 系列不支持/)
  const ok = capabilityView({ status: 'ready', tools: true, vision: true, candidates: candidates.slice(0, 1) })
  assert.equal(ok.title, '支持工具调用 · 支持图片输入'); assert.equal(ok.tone, 'success')
  const unknown = capabilityView({ status: 'unknown', tools: false, vision: false, reason: '没有可参与路由的候选，无法确认能力', candidates: candidates.slice(3) })
  assert.equal(unknown.tone, 'danger'); assert.match(unknown.title, /能力未知/); assert.deepEqual(unknown.lines, ['没有可参与路由的候选，无法确认能力。', '配置无效：丁。', '未参与路由：e。'])
})
