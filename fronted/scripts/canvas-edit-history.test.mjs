import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const code = ts.transpileModule(readFileSync(new URL('../src/pages/storyboard-flow/logic/editHistory.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const module = { exports: {} }
new Function('module', 'exports', code)(module, module.exports)
const { recordEdit, travelEdit, canvasHistoryShortcut, EDIT_HISTORY_LIMIT } = module.exports
const empty = () => ({ past: [], future: [] })
const node = (id, extra = {}) => ({ id, x: 0, y: 0, title: id, ...extra })
const graph = (nodes, edges = [], groups = []) => ({ nodes, edges, groups })

test('撤销和重做删节点时同时恢复连线、分组与节点顺序', () => {
  const a = node('a'), b = node('b'), c = node('c')
  const before = graph([a, b, c], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }], [{ id: 'g', name: '人物', nodeIds: ['a', 'b'] }])
  const after = graph([a, c], [], [{ ...before.groups[0], nodeIds: ['a'] }])
  const history = recordEdit(empty(), { before, after })
  const undo = travelEdit(history, after, false)
  assert.equal(undo.conflict, false); assert.deepEqual(undo.graph, before)
  const redo = travelEdit(undo.history, undo.graph, true)
  assert.equal(redo.conflict, false); assert.deepEqual(redo.graph, after)
  assert.deepEqual(before.nodes, [a, b, c])
})

test('撤销移动不会覆盖后来回传的成片、进度或新增任务，重做同样保留', () => {
  const before = graph([node('a', { imageHistory: [] })])
  const after = { ...before, nodes: [{ ...before.nodes[0], x: 120, y: -40 }] }
  const received = { ...after.nodes[0], imageGeneration: { status: 'succeeded' }, attachments: [{ assetId: 'new-video' }], imageHistory: [{ id: 'new' }] }
  const external = node('external')
  const live = { ...after, nodes: [received, external] }
  const undo = travelEdit(recordEdit(empty(), { before, after }), live, false)
  assert.equal(undo.conflict, false)
  assert.deepEqual(undo.graph.nodes, [{ ...received, x: 0, y: 0 }, external])
  const redo = travelEdit(undo.history, undo.graph, true)
  assert.equal(redo.conflict, false); assert.deepEqual(redo.graph, live)
  assert.strictEqual(redo.graph.nodes[0].attachments, received.attachments)
})

test('同字段的外部修改、生成后的新增节点或悬空连线禁止部分回退', () => {
  const before = graph([node('a')]), after = { ...before, nodes: [{ ...before.nodes[0], x: 50 }] }
  const live = { ...after, nodes: [{ ...after.nodes[0], x: 90 }] }
  assert.deepEqual(travelEdit(recordEdit(empty(), { before, after }), live, false), { conflict: true })
  assert.equal(live.nodes[0].x, 90)
  const added = { ...before, nodes: [...before.nodes, node('b')] }
  const completed = { ...added, nodes: [added.nodes[0], { ...added.nodes[1], resultHistory: [{ id: 'paid-result' }] }] }
  const history = recordEdit(empty(), { before, after: added })
  assert.deepEqual(travelEdit(history, completed, false), { conflict: true })
  assert.deepEqual(travelEdit(history, { ...added, edges: [{ from: 'a', to: 'b' }] }, false), { conflict: true })
})

test('新编辑清空重做分支，空操作不清空分支，历史限制为最近100步', () => {
  let value = graph([node('a')]), history = empty()
  assert.equal(travelEdit(history, value, false), null)
  for (let i = 1; i <= 105; i++) {
    const next = { ...value, nodes: [{ ...value.nodes[0], x: i }] }
    history = recordEdit(history, { before: value, after: next }); value = next
  }
  assert.equal(history.past.length, EDIT_HISTORY_LIMIT)
  const undo = travelEdit(history, value, false)
  assert.equal(undo.graph.nodes[0].x, 104)
  assert.strictEqual(recordEdit(undo.history, { before: undo.graph, after: undo.graph }), undo.history)
  const changed = { ...undo.graph, nodes: [{ ...undo.graph.nodes[0], title: '新编辑' }] }
  history = recordEdit(undo.history, { before: undo.graph, after: changed })
  assert.equal(travelEdit(history, changed, true), null)
})

test('整理作为一步保存前后视角，不将普通缩放当作图编辑', () => {
  const before = graph([node('a')]), after = { ...before, nodes: [{ ...before.nodes[0], y: 120 }] }
  const beforeView = { center: { x: 1, y: 2 }, zoom: 1 }, afterView = { center: { x: 90, y: 120 }, zoom: 0.8 }
  const history = recordEdit(empty(), { before, after, beforeView, afterView })
  const undo = travelEdit(history, after, false)
  assert.equal(undo.viewport, beforeView)
  assert.equal(travelEdit(undo.history, undo.graph, true).viewport, afterView)
  assert.equal(recordEdit(empty(), { before, after: before, beforeView, afterView }).past.length, 0)
})

test('识别Ctrl和Cmd撤销/重做，忽略输入法组合、Alt和已处理事件', () => {
  const event = { key: 'z', code: 'KeyZ', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, isComposing: false, defaultPrevented: false }
  assert.equal(canvasHistoryShortcut(event), 'undo')
  assert.equal(canvasHistoryShortcut({ ...event, ctrlKey: false, metaKey: true }), 'undo')
  assert.equal(canvasHistoryShortcut({ ...event, key: 'Z', shiftKey: true }), 'redo')
  assert.equal(canvasHistoryShortcut({ ...event, key: 'y', code: 'KeyY' }), 'redo')
  for (const flags of [{ ctrlKey: false }, { altKey: true }, { isComposing: true }, { defaultPrevented: true }]) assert.equal(canvasHistoryShortcut({ ...event, ...flags }), null)
})
