import test from 'node:test'
import assert from 'node:assert/strict'
import { availableModes, formFromVersion, microsYuan, newVersion, versionFromForm, yuanMicros } from '../src/pages/dashboard/billing/logic/priceEditor.ts'
import { billingReviewReason, billingStatusLabel, fundsText, settlementFields } from '../src/utils/billing.ts'

const offering = { subject: 'route-video:fixture', title: '隔离模型', model: 'fixture', kind: 'video', scope: 'retail', metrics: ['invocation_count', 'requested_duration_ms', 'input_tokens_total', 'output_tokens_total'], domains: { resolution: ['720p', '1080p'], audio: ['yes', 'no'] } }
test('单价字符串精确转换，边界与非法金额拒绝', () => {
  assert.equal(yuanMicros('1.000001'), 1000001)
  assert.equal(yuanMicros('0'), 0)
  assert.equal(microsYuan(1000001), '1.000001')
  for (const value of ['-1', '1e3', 'NaN', '', '0.0000001', '9999999999']) assert.throws(() => yuanMicros(value), value)
})
test('三模板仅构造规范价格项，规格覆盖不丢失', () => {
  assert.equal(availableModes(offering).length, 3)
  const form = formFromVersion(offering)
  assert.equal(form.groups.length, 4)
  const groups = form.groups.map((g, index) => ({ ...g, unit: String(index + 1), input: '2', output: '3' }))
  for (const [mode, metric, basis] of [['per_request', 'invocation_count', 1], ['per_second', 'requested_duration_ms', 1000], ['per_token', 'input_tokens_total', 1000000]]) {
    const result = versionFromForm({ ...form, groups, mode })
    assert.equal(result.items.length, mode === 'per_token' ? 8 : 4)
    assert.equal(result.items[0].metric, metric)
    assert.equal(result.items[0].basis, basis)
    assert.equal(result.items[0].conditions.length, 2)
    assert.equal(result.items[0].conditions[0].op, 'in')
    assert.equal(result.policy.auxiliary, 'platform')
    assert.equal(result.legacy, false)
    assert.equal('maxOutputTokens' in result, false)
  }
})
test('兼容价格保留收费政策，明确免费与未填分开', () => {
  const version = newVersion({ ...offering, domains: undefined })
  version.legacy = true
  version.policy.auxiliary = 'user'
  version.items = [{ id: 'count', metric: 'invocation_count', basis: 1, rateMicros: 0 }]
  const form = formFromVersion({ ...offering, domains: undefined }, version)
  assert.equal(versionFromForm(form).policy.auxiliary, 'user')
  assert.equal(versionFromForm(form).items[0].rateMicros, 0)
  assert.throws(() => versionFromForm({ ...form, groups: form.groups.map(g => ({ ...g, unit: '' })) }))
})
test('不支持的组合或自定义基数不会被模板静默覆盖', () => {
  const version = newVersion(offering)
  version.items = [{ id: 'count', metric: 'invocation_count', basis: 1, rateMicros: 1 }, { id: 'token', metric: 'output_tokens_total', basis: 1000000, rateMicros: 1 }]
  assert.throws(() => formFromVersion(offering, version), /组合/)
  version.items = [{ id: 'count', metric: 'invocation_count', basis: 10, rateMicros: 1 }]
  assert.throws(() => formFromVersion(offering, version), /基数/)
})
test('钱包释放与退款区分，未知成本不显示实际利润', () => {
  assert.match(fundsText({ state: 'released', reservedMicros: 0, debitedMicros: 0, refundedMicros: 0, authorizedMicros: 10 }), /未扣款/)
  const fields = settlementFields({ operationId: 'op', invocationId: 'i', attemptId: 'a', payer: 'site', executionStatus: 'succeeded', usageStatus: 'complete', status: 'settled', cost: { status: 'unknown' } })
  assert.equal(fields.find(f => f.label.includes('可靠实际成本')).value, '未知 / 未知 / 未知')
})
test('明确拒绝的预留在后台显示未受理，保留原因说明', () => {
  assert.equal(billingStatusLabel('rejected'), '未受理（未扣费）')
  assert.match(billingReviewReason('reservation_rejected'), /未派发、未扣费/)
  assert.match(billingReviewReason('authorization_reservation_rejected'), /未额外扣款/)
})
