import assert from 'node:assert/strict'
import test from 'node:test'
import { imageProviderSaveIssue } from '../src/pages/dashboard/image-models/logic/imageProviderForm.ts'

const configured = { id: 'configured', name: '图片服务', base: 'https://fixture.example', protocol: 'image-tasks', models: ['gpt-image-2', 'b/gpt-image-2'], revision: 'original-revision' }
const form = { ...configured, key: '', publicBase: '', unitPrice: '', models: [...configured.models] }

test('editing saved reference limits and resetting defaults needs no upstream discovery', () => {
  for (const referenceLimits of [{}, { maxReferences: 20, maxImageBytes: 30 * 1024 * 1024 }]) {
    assert.equal(imageProviderSaveIssue({ ...form, referenceLimits }, configured, null), '')
  }
  assert.equal(imageProviderSaveIssue({ ...form, name: '改名', base: '  https://fixture.example  ', key: '  ' }, configured, null), '')
  assert.equal(imageProviderSaveIssue({ ...form, models: ['b/gpt-image-2'] }, configured, null), '')
  assert.equal(imageProviderSaveIssue({ ...form, protocol: 'xuetianai' }, { ...configured, protocol: 'xuetianai' }, null), '')
  assert.equal(imageProviderSaveIssue(form, { ...configured, protocol: '' }, null), '')
})

test('new providers and changed connection or model selection still require explicit discovery', () => {
  assert.match(imageProviderSaveIssue({ ...form, models: [] }, undefined, null), /先获取模型与计费/)
  for (const changed of [{ base: 'https://other.example' }, { protocol: 'xuetianai' }, { key: 'replacement-key' }, { models: ['gemini-3-pro-image-preview'] }]) {
    const edited = { ...form, ...changed }
    assert.match(imageProviderSaveIssue(edited, configured, null), /已更改.*先获取模型与计费/)
    assert.equal(imageProviderSaveIssue(edited, configured, []), '')
  }
  assert.match(imageProviderSaveIssue({ ...form, models: [] }, configured, null), /至少选择一个/)
  assert.match(imageProviderSaveIssue({ ...form, models: [] }, undefined, []), /至少选择一个/)
})
