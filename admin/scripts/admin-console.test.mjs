import test from 'node:test'
import assert from 'node:assert/strict'
import { alertCount, deriveAlerts, emptySnapshot, poolSummary } from '../src/pages/dashboard/logic/opsAlerts.ts'
import { codesCSV, codeTotals, filterCodes, summarizeBatches } from '../src/pages/dashboard/wallet/logic/codeView.ts'
import { draftInput, draftIssue, emptyDraft, parseUserIds } from '../src/pages/dashboard/announcements/logic/announcementForm.ts'
import { groupState, newRoleDraft, roleIssue, togglePermission } from '../src/pages/dashboard/admin-roles/logic/roleDraft.ts'
import { filtersFromQuery } from '../src/pages/dashboard/usage-records/logic/filters.ts'
import { allPermissions, hasPermission, legacyPermissions } from '../src/utils/permissionCatalog.ts'
import { permissionsFromFailure, permissionsFromRemote } from '../src/utils/permissionLoad.ts'
import { ApiError, HttpError } from '../src/api/http.ts'

const account = (id, enabled, status, extra = {}) => ({ id, name: id, enabled, hosted: true, hostSession: { status }, models: [], ...extra })

test('告警：已启用账号失效、号池无可用账号、分组故障、磁盘与今日失败', () => {
  const snapshot = {
    ...emptySnapshot,
    pool: { enabled: true, queued: 2, active: 0, accounts: [account('a', true, 'expired'), account('b', false, 'valid'), account('c', true, 'verification')] },
    routes: { groups: [
      { id: 'g1', name: '视频', kind: 'video', enabled: true, members: [{ blocked: true }, { blocked: true }] },
      { id: 'g2', name: '图片', kind: 'image', enabled: true, members: [{ blocked: true }, { blocked: false }] },
      { id: 'g3', name: '停用组', kind: 'text', enabled: false, members: [{ blocked: true }] },
    ] },
    monitor: { disks: [{ mount: '/', usedPercent: 93 }, { mount: '/data', usedPercent: 81 }], memory: { usedPercent: 50 } },
    usage: { date: '2026-11-16', total: 40, failed: 3 },
    errors: {},
  }
  const alerts = deriveAlerts(snapshot)
  const ids = alerts.map(alert => alert.id)
  assert.ok(ids.includes('pool-session') && ids.includes('pool-empty'))
  assert.equal(alerts.find(alert => alert.id === 'route-g1').tone, 'danger')
  assert.equal(alerts.find(alert => alert.id === 'route-g2').tone, 'warning')
  assert.ok(!ids.includes('route-g3'), '停用分组不告警')
  assert.equal(alerts.find(alert => alert.id === 'disk-/').tone, 'danger')
  assert.equal(alerts.find(alert => alert.id === 'disk-/data').tone, 'warning')
  assert.equal(alerts.find(alert => alert.id === 'usage-failed').href, '#/usage-records?status=failed&from=2026-11-16&to=2026-11-16')
  assert.equal(alertCount(alerts), alerts.length)
  assert.equal(poolSummary(snapshot.pool).needsAction, 2)
})

test('告警：读取失败只提示、不计入角标；一切正常时为空', () => {
  const alerts = deriveAlerts({ ...emptySnapshot, errors: { monitor: '读取超时' } })
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].tone, 'info')
  assert.equal(alertCount(alerts), 0)
  assert.equal(deriveAlerts({ ...emptySnapshot, usage: { date: '2026-11-16', total: 5, failed: 0 } }).length, 0)
})

test('兑换码：状态筛选、批次汇总、导出不含完整码', () => {
  const now = Date.parse('2026-11-16T12:00:00Z')
  const codes = [
    { id: '1', code: 'FULL-SECRET-1', last4: '1111', amount: '10', label: '双十一', createdAt: '2026-11-11T10:00:00Z', disabled: false },
    { id: '2', last4: '2222', amount: '10', label: '双十一', createdAt: '2026-11-11T10:00:00Z', disabled: false, usedBy: 7, usedAt: '2026-11-12T00:00:00Z' },
    { id: '3', last4: '3333', amount: '5', label: '补偿', createdAt: '2026-11-13T10:00:00Z', disabled: true },
    { id: '4', last4: '4444', amount: '5', label: '补偿', createdAt: '2026-11-13T10:00:00Z', disabled: false, expiresAt: '2026-11-14T00:00:00Z' },
  ]
  assert.deepEqual(filterCodes(codes, { query: '', status: 'unused' }, now).map(code => code.id), ['1'])
  assert.deepEqual(filterCodes(codes, { query: '', status: 'expired' }, now).map(code => code.id), ['4'])
  assert.deepEqual(filterCodes(codes, { query: '2222', status: '' }, now).map(code => code.id), ['2'])
  const batches = summarizeBatches(codes, now)
  assert.equal(batches.length, 2)
  assert.deepEqual(batches[0], { key: batches[0].key, label: '补偿', createdAt: '2026-11-13T10:00:00Z', amounts: ['5'], total: 2, unused: 0, redeemed: 0, inactive: 2 })
  assert.deepEqual(codeTotals(codes, now), { total: 4, unused: 1, redeemed: 1, inactive: 2, unusedAmount: '10' })
  const csv = codesCSV(codes, now)
  assert.ok(!csv.includes('FULL-SECRET-1'), '导出只含尾号')
  assert.match(csv, /\*\*\*\*1111/)
})

test('公告表单：必填、投放位置、定向用户与时间校验', () => {
  assert.match(draftIssue(emptyDraft), /标题/)
  const ok = { ...emptyDraft, title: '维护通知', body: '今晚维护' }
  assert.equal(draftIssue(ok), '')
  assert.match(draftIssue({ ...ok, placements: [] }), /投放位置/)
  assert.match(draftIssue({ ...ok, audience: 'users', userIds: '' }), /至少/)
  assert.match(draftIssue({ ...ok, audience: 'users', userIds: '1, abc' }), /数字/)
  assert.match(draftIssue({ ...ok, startsAt: '2026-11-20T10:00', endsAt: '2026-11-20T09:00' }), /结束时间/)
  assert.deepEqual(parseUserIds('3，3 5、8'), [3, 5, 8])
  assert.deepEqual(draftInput({ ...ok, audience: 'all', userIds: '1,2' }).userIds, [], '全部用户时不提交 ID 列表')
})

test('角色草稿：勾选操作自动包含查看权限，取消查看清空该页', () => {
  let draft = { ...newRoleDraft, name: '运营', permissions: [] }
  draft = togglePermission(draft, 'wallet.codes.create', true)
  assert.deepEqual(draft.permissions, ['wallet.view', 'wallet.codes.create'])
  draft = togglePermission(draft, 'wallet.view', false)
  assert.deepEqual(draft.permissions, [])
  assert.match(roleIssue(draft, []), /权限点/)
  draft = togglePermission(draft, 'users.view', true)
  assert.equal(roleIssue(draft, [{ id: 'x', name: '运营' }]), '已有同名角色，请换一个名称。')
  assert.deepEqual(groupState(draft, 'users'), { count: 1, total: 5, all: false, none: false })
})

test('权限：未接入时按全部权限；权限点不重复', () => {
  assert.equal(new Set(allPermissions).size, allPermissions.length)
  assert.ok(allPermissions.every(key => hasPermission(legacyPermissions, key)))
  const limited = { source: 'remote', superAdmin: false, roleName: '只读', granted: new Set(['users.view']) }
  assert.ok(hasPermission(limited, 'users.view'))
  assert.ok(!hasPermission(limited, 'users.status'))
})

test('权限读取：服务端“所有管理员同权”可用；只有接口未接入沿用旧显示，其余失败不授予任何权限', () => {
  const uniform = permissionsFromRemote({ roleId: 'admin', roleName: '管理员', superAdmin: true, permissions: [], mode: 'uniform' })
  assert.equal(uniform.source, 'remote'); assert.ok(allPermissions.every(key => hasPermission(uniform, key)))
  assert.equal(permissionsFromRemote({ roleId: 'x', roleName: '', superAdmin: 'true', permissions: null }).superAdmin, false, 'superAdmin 只接受严格的 true')
  // 路由未注册（纯文本 404/405）或 501：沿用旧版全部权限显示
  for (const error of [new HttpError(404, 'x'), new HttpError(405, 'x'), new HttpError(501, 'x'), new ApiError(1, 'x', 501)]) {
    const result = permissionsFromFailure(error, false)
    assert.equal(result.status, 'ready'); assert.equal(result.permissions.source, 'legacy')
  }
  // 未登录、无权限、服务异常、网络异常、超时：一律报错，不授予权限
  for (const [error, timedOut] of [[new ApiError(10004, '未登录或会话已过期', 401), false], [new ApiError(10005, '无权限执行此操作', 403), false], [new ApiError(1, '服务异常', 500), false], [new HttpError(500, 'x'), false], [new HttpError(502, 'x'), false], [new ApiError(1, 'not found', 404), false], [new Error('无法连接服务器'), false], [new Error('无法连接服务器'), true], [new HttpError(404, 'x'), true]]) {
    const result = permissionsFromFailure(error, timedOut)
    assert.equal(result.status, 'error', `${error.message} ${timedOut}`); assert.equal('permissions' in result, false)
  }
  assert.equal(permissionsFromFailure(new Error('x'), true).message, '读取管理员权限超时')
})

test('使用记录地址筛选：只接受合法用户 ID 与日期', () => {
  assert.deepEqual(filtersFromQuery('status=failed&from=2026-11-16&to=2026-11-16&userId=12'), { query: '', userId: '12', kind: '', status: 'failed', from: '2026-11-16', to: '2026-11-16' })
  assert.deepEqual(filtersFromQuery('userId=abc&from=11/16&q=x'), { query: 'x', userId: '', kind: '', status: '', from: '', to: '' })
})
