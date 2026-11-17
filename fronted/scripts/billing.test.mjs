import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import ts from 'typescript'

const cache = new Map()
function load(file) {
  file = resolve(file); if (cache.has(file)) return cache.get(file)
  const module = { exports: {} }; cache.set(file, module.exports)
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('module', 'exports', 'require', source)(module, module.exports, name => load(resolve(dirname(file), /\.(json|ts)$/.test(name) ? name : `${name}.ts`)))
  return module.exports
}
const root = new URL('../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const reference = load(resolve(root, 'components/Agent/logic/referencePrice.ts'))
const price = load(resolve(root, 'pages/storyboard-flow/logic/modelPriceLabel.ts'))
const billing = load(resolve(root, 'utils/billing.ts'))
const models = load(resolve(root, 'components/Agent/logic/myModels.ts'))
const authorization = load(resolve(root, 'components/Wallet/logic/billingAuthorization.ts'))
const task = load(resolve(root, 'pages/storyboard-flow/logic/taskUsage.ts'))
test('个人参考价与明确移除使用规范契约，不写本站价目', () => {
  const form = reference.referenceForm()
  assert.equal(reference.referenceVersion(form), null)
  const version = reference.referenceVersion({ ...form, enabled: true, mode: 'per_token', input: '1.000001', output: '0' })
  assert.equal(version.scope, 'personal_reference')
  assert.equal(version.subject, 'personal:preview')
  assert.deepEqual(version.items.map(i => [i.metric, i.rateMicros, i.basis]), [['input_tokens_total', 1000001, 1000000], ['output_tokens_total', 0, 1000000]])
  assert.throws(() => reference.referenceVersion({ ...form, enabled: true, unit: '0.0000001' }))
})
test('个人模型保存逐型号保留参考价，不复制到同连接其他型号', () => {
  const form = models.emptyForm(), row = models.emptyRow()
  form.name = '我的连接'; form.base = 'https://example.invalid/v1'
  row.model = 'fixture'
  row.reference = { ...row.reference, enabled: true, unit: '0.1' }
  assert.equal(models.rowRequest(form, row, undefined, 'fixture-key').referencePrice.items[0].rateMicros, 100000)
  assert.equal(models.rowRequest(form, { ...row, reference: { ...reference.referenceForm(), modified: true } }, undefined, '').referencePrice, null)
  assert.equal('referencePrice' in models.rowRequest(form, { ...row, reference: reference.referenceForm() }, undefined, ''), false)
})
test('服务器价格说明优先于兼容范围，未定价与免费分开', () => {
  const legacy = { mode: 'per_request', min: '1', max: '2' }
  assert.equal(price.modelPriceLabel(legacy, undefined, { status: 'free', label: '明确免费' }), '明确免费')
  assert.equal(price.modelPriceLabel(legacy, undefined, { status: 'unpriced', label: '未定价' }), '未定价')
  assert.equal(price.modelPriceLabel(legacy), '¥1–2/次')
  assert.match(price.modelPriceDisplay(legacy, undefined, { status: 'owned', label: '本人渠道', detail: '不扣本站余额' }).priceTitle, /不扣本站余额/)
})
test('整数金额不丢微元，释放未扣预留和已退款分别显示', () => {
  assert.equal(billing.microsText(1000001), '¥1.000001')
  assert.equal(billing.microsText(undefined), '未知')
  assert.match(billing.fundsText({ state: 'released', authorizedMicros: 1, reservedMicros: 0, debitedMicros: 0, refundedMicros: 0 }), /已释放预留（未扣款）/)
  assert.equal(billing.refundLabel({ status: 'not_billed' }, String), '未扣费')
  assert.match(billing.settlementText({ payer: 'user_owned', status: 'exempt', result: { totalMicros: 1000, lines: [] } }), /个人参考估算 ¥0.001000（非上游实际账单）/)
  assert.equal(billing.settlementText({ payer: 'site', status: 'review', reviewReason: 'upstream https://private.invalid secret' }).includes('private.invalid'), false)
})
test('超授权只显示服务器账单差额，免费、本人渠道和未结束调用不能申请', () => {
  const row = { fingerprint: 'server-record', settlement: { payer: 'site', status: 'review', reviewReason: 'exceeds_authorization', quote: { authorizedMicros: 1000000 }, result: { totalMicros: 1500001 } } }
  assert.deepEqual(authorization.additionalAuthorization(row), { additionalMicros: 500001, original: '¥1.000000', effective: '¥1.000000', actual: '¥1.500001', additional: '¥0.500001' })
  assert.equal(authorization.additionalAuthorization({ ...row, effectiveAuthorizedMicros: 1400000, additionalRequiredMicros: 100001 }).additionalMicros, 100001)
  for (const change of [{ payer: 'user_owned' }, { status: 'settled' }, { reviewReason: 'usage_missing' }]) assert.equal(authorization.additionalAuthorization({ ...row, settlement: { ...row.settlement, ...change } }), undefined)
})
test('初始预留明确拒绝显示未受理未扣费，报价预留不冒充实际占用', () => {
  const rejected = { payer: 'site', status: 'rejected', reviewReason: 'reservation_rejected', quote: { estimateKnown: true, estimatedMicros: 100, reservedMicros: 100, authorizedMicros: 100, version: { id: 'original-quote' } } }
  assert.match(billing.settlementText(rejected), /^未受理（未扣费）/)
  assert.match(billing.settlementText(rejected), /计划预留（未生效）/)
  assert.equal(task.taskUsage({ settled: false, estimatedCost: '1', billing: rejected }).cost, '未受理（未扣费）')
})
