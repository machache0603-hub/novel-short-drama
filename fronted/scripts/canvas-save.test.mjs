import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const source = readFileSync(new URL('../src/pages/storyboard-flow/logic/canvasSaveSession.ts', import.meta.url), 'utf8')
const module = { exports: {} }
new Function('exports', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module.exports)
const { createCanvasSaveSession } = module.exports
const snapshot = () => ({ name: '画布', nodes: [{ input: '草稿' }], edges: [], groups: [] })

test('60023 按快照字段引用拦下自动重提，不依赖外层快照对象身份', () => {
  const session = createCanvasSaveSession('a'), snap = snapshot()
  assert.equal(session.canSubmit(snap, false), true)
  session.rejected(snap, 60023)
  for (let i = 0; i < 10; i++) assert.equal(session.canSubmit({ ...snap }, false), false)
  assert.equal(session.canSubmit(snap, true), true)
})
test('名称变化或任一集合引用变化都允许再次自动保存，即使新集合内容相同', () => {
  const session = createCanvasSaveSession('a'), snap = snapshot()
  session.rejected(snap, 60023)
  for (const next of [{ ...snap, name: '改名' }, ...['nodes', 'edges', 'groups'].map(key => ({ ...snap, [key]: [...snap[key]] }))]) {
    assert.equal(session.canSubmit(next, false), true)
  }
  // 记录的是当时的字段；外层包装对象之后被复用也不能改写拒绝快照。
  snap.nodes = [...snap.nodes]
  assert.equal(session.canSubmit(snap, false), true)
})
test('判断拒绝快照不遍历节点、连线或分组，不调用 JSON 序列化', () => {
  const collection = () => new Proxy([], { get() { throw new Error('不得遍历或序列化画布') } })
  const snap = { name: '大画布', nodes: collection(), edges: collection(), groups: collection() }
  const session = createCanvasSaveSession('a')
  session.rejected(snap, 60023)
  assert.equal(session.canSubmit({ ...snap }, false), false)
  assert.equal(session.canSubmit(snap, true), true)
  assert.equal(session.canSubmit({ ...snap, groups: collection() }, false), true)
})
test('普通错误保持自动重试；保存成功清除抑制状态', () => {
  const session = createCanvasSaveSession('a'), snap = snapshot()
  for (const code of [undefined, 500, 401, 60001]) {
    session.rejected(snap, 60023)
    session.rejected(snap, code)
    assert.equal(session.canSubmit(snap, false), true)
  }
  session.rejected(snap, 60023)
  session.succeeded()
  assert.equal(session.canSubmit(snap, false), true)
})
test('重新载入相同 ID 也创建独立保存会话，旧响应不能污染新会话', () => {
  const old = createCanvasSaveSession('a'), current = createCanvasSaveSession('a'), snap = snapshot()
  assert.notEqual(old, current)
  old.rejected(snap, 60023)
  assert.equal(current.canSubmit(snap, false), true)
})
