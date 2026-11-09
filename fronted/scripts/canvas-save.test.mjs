import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const source = readFileSync(new URL('../src/pages/storyboard-flow/logic/canvasSaveSession.ts', import.meta.url), 'utf8')
const module = { exports: {} }
new Function('exports', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module.exports)
const { createCanvasSaveSession } = module.exports

test('60023 相同载荷只禁止自动重提，新编辑和显式重试允许提交', () => {
  const session = createCanvasSaveSession('a'), payload = JSON.stringify({ nodes: [{ input: '草稿' }] })
  assert.equal(session.canSubmit(payload, false), true)
  session.rejected(payload, 60023)
  for (let i = 0; i < 10; i++) assert.equal(session.canSubmit(JSON.stringify(JSON.parse(payload)), false), false)
  assert.equal(session.canSubmit(JSON.stringify({ nodes: [{ input: '修改后的草稿' }] }), false), true)
  assert.equal(session.canSubmit(payload, true), true)
})
test('普通错误保持自动重试；保存成功清除抑制状态', () => {
  const session = createCanvasSaveSession('a')
  for (const code of [undefined, 500, 401, 60001]) {
    session.rejected('payload', 60023)
    session.rejected('payload', code)
    assert.equal(session.canSubmit('payload', false), true)
  }
  session.rejected('payload', 60023)
  session.succeeded()
  assert.equal(session.canSubmit('payload', false), true)
})
test('重新载入相同 ID 也创建独立保存会话，旧响应不能污染新会话', () => {
  const old = createCanvasSaveSession('a'), current = createCanvasSaveSession('a')
  assert.notEqual(old, current)
  old.rejected('payload', 60023)
  assert.equal(current.canSubmit('payload', false), true)
})
