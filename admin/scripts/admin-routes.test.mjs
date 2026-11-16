import test from 'node:test'
import assert from 'node:assert/strict'
import { navGroups, pages, resolveHash, routeHash } from '../src/utils/adminRoutes.ts'
import { buildNav, filterPalette, paletteEntries } from '../src/pages/dashboard/logic/navModel.ts'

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
