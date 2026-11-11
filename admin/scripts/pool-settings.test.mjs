import test from 'node:test'
import assert from 'node:assert/strict'
import { poolSettingsForm, configurationIssue, poolSettingsPayload } from '../src/pages/dashboard/doubao-accounts/logic/poolConfiguration.ts'

test('旧设置默认准备上限 30，合法范围与保存回读保持一致', () => {
  const pool = { enabled: true, concurrency: 1, prices: { 'seedance-2.0-fast': '1' }, revision: 2 }
  const form = poolSettingsForm(pool)
  assert.equal(form.prepareConcurrency, '30')
  for (const value of ['1','30','100']) {
    const updated = { ...form, prepareConcurrency: value }
    assert.equal(configurationIssue(updated), '')
    const payload = poolSettingsPayload(updated)
    assert.equal(payload.prepareConcurrency, Number(value))
    assert.equal(poolSettingsForm(payload).prepareConcurrency, value)
    assert.equal(payload.concurrency, 1)
  }
  for (const value of ['0','101','1.5','-1','', 'NaN']) assert.match(configurationIssue({ ...form, prepareConcurrency:value }), /转发准备并发上限/)
})
