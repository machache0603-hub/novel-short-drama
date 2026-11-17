import test from 'node:test'
import assert from 'node:assert/strict'
import { applyConnectionPreset, availableConnectionName, catalogRows, connectionBase, effectiveCatalogProtocol, emptyConnection, joinModelRoute, newModelRoute } from '../src/pages/dashboard/text-models/logic/providerSetup.ts'
import { parseModels } from '../src/pages/dashboard/text-models/logic/textSettings.ts'
import { availableModes, formFromVersion, versionFromForm } from '../src/components/BillingPriceEditor/logic/priceEditor.ts'

test('系列预设只改默认协议，保留自填中转地址与执行设置', () => {
  const form = { ...emptyConnection(), base: 'https://relay.example/v1', key: 'fixture', executionSettings: { maxOutputTokens: 1234 } }
  const next = applyConnectionPreset(form, 'anthropic')
  assert.equal(next.settings.protocol, 'messages')
  assert.equal(next.settings.family, 'anthropic')
  assert.equal(next.base, form.base)
  assert.equal(next.key, form.key)
  assert.deepEqual(next.executionSettings, form.executionSettings)
  assert.equal(applyConnectionPreset(emptyConnection(), 'deepseek').base, 'https://api.deepseek.com/v1')
  assert.equal(availableConnectionName('OpenAI', ['openai', 'OpenAI 2']), 'OpenAI 3')
  assert.equal(applyConnectionPreset({ ...form, name: 'OpenAI 2' }, 'anthropic', ['Anthropic']).name, 'Anthropic 2')
  assert.equal(applyConnectionPreset({ ...form, name: '我的自定义线路' }, 'anthropic', ['Anthropic']).name, '我的自定义线路')
})
test('模型目录完整显示别名与手动型号，搜索和去重不猜测型号', () => {
  const rows = catalogRows([{ id: 'upstream-alias', name: 'My Model' }, { id: 'gpt-6.1-sol' }], ['manual-model', 'gpt-6.1-sol'], '')
  assert.deepEqual(new Set(rows.map(r => r.id)), new Set(['manual-model', 'gpt-6.1-sol', 'upstream-alias']))
  assert.equal(catalogRows(rows, [], 'my model')[0].id, 'upstream-alias')
  assert.deepEqual(parseModels('a, b\na；c，b'), ['a', 'b', 'c'])
})
test('根地址补全 v1，原地址保持；完整接口路径与不安全地址拒绝', () => {
  assert.equal(connectionBase('https://api.openai.com/'), 'https://api.openai.com/v1')
  assert.equal(connectionBase('https://relay.example/custom/v1/'), 'https://relay.example/custom/v1')
  assert.equal(connectionBase('https://old.example', 'https://old.example'), 'https://old.example')
  for (const value of ['http://relay.example/v1', 'https://user:secret@relay.example', 'https://relay.example/v1?key=private', 'https://relay.example/v1/messages', 'https://relay.example/v1/responses']) assert.throws(() => connectionBase(value), value)
  assert.equal(effectiveCatalogProtocol({ ...emptyConnection(), settings: {}, base: 'https://api.anthropic.com' }), 'messages')
})
test('新模型分组一次单渠道，加入备用保留原身份、优先级、故障状态与停用状态', () => {
  const group = { ...newModelRoute('fixture', 'old'), id: 'route_existing', enabled: false, revision: 12, name: '原有展示名', members: [{ provider: 'old', priority: 8, blocked: true, failures: 6 }] }
  const next = joinModelRoute(group, 'new')
  assert.equal(next.id, group.id)
  assert.equal(next.enabled, false)
  assert.equal(next.revision, 12)
  assert.equal(next.name, group.name)
  assert.deepEqual(next.members[0], group.members[0])
  assert.equal(next.members[1].priority, 9)
  assert.equal(joinModelRoute(group, 'old'), group)
  assert.throws(() => joinModelRoute({ ...group, members: [{ ...group.members[0], priority: 9999 }] }, 'new'))
})
test('文本默认 Token，可选按次，不支持时长不能用响应时间伪造', () => {
  const offering = { subject: 'route-text:fixture', kind: 'text', scope: 'retail', model: 'fixture', title: '', metrics: ['invocation_count', 'input_tokens_total', 'output_tokens_total'] }
  const form = formFromVersion(offering)
  assert.equal(form.mode, 'per_token')
  assert.deepEqual(availableModes(offering).map(m => m.value), ['per_request', 'per_token'])
  const priced = versionFromForm({ ...form, groups: form.groups.map(g => ({ ...g, input: '2.5', output: '5' })) })
  assert.deepEqual(priced.items.map(i => [i.metric, i.basis, i.rateMicros]), [['input_tokens_total', 1000000, 2500000], ['output_tokens_total', 1000000, 5000000]])
  const count = versionFromForm({ ...form, mode: 'per_request', groups: form.groups.map(g => ({ ...g, unit: '0.01' })) })
  assert.deepEqual(count.items.map(i => [i.metric, i.basis, i.rateMicros]), [['invocation_count', 1, 10000]])
})
