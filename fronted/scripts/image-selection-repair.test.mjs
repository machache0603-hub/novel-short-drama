import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

class ApiError extends Error { constructor(code) { super('fixture error'); this.code = code } }
const modules = new Map()
function logic(name) {
  if (modules.has(name)) return modules.get(name)
  const exports = {}; modules.set(name, exports)
  const source = readFileSync(new URL(`../src/pages/storyboard-flow/logic/${name}.ts`, import.meta.url), 'utf8')
  const require = path => path === '../../../api/http' ? { ApiError } : logic(path.replace(/^\.\//, ''))
  new Function('exports', 'require', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exports, require)
  return exports
}
const { repairImageSelection, savedImageSelectionNodes, mergeSavedImageSelections, imageSaveIssueHint } = logic('imageSelectionRepair')
const { generatedImagePatch } = logic('imageTask')
const { saveCanvasWithImageRecovery } = logic('canvasImageSave')
const { createCanvasSaveSession } = logic('canvasSaveSession')
const version = id => ({ id, source: 'generated', prompt: '原始正文', attachment: { kind: 'img', assetId: 'asset-' + id } })
const v = version('v1')
const stale = () => ({ id: 'image', title: '图片 1', role: 'image', input: '新草稿', image: { prompt: '新提示词', references: [] }, x: 12, imageHistory: [v], attachments: [] })
const stored = () => ({ ...stale(), imageCurrentId: v.id, attachments: [v.attachment] })
const snap = () => ({ name: '画布', nodes: [stale()], edges: [], groups: [] })
const receipt = () => ({ imageRepairs: [{ nodeId: 'image', imageHistory: [v], imageCurrentId: v.id, attachments: [v.attachment] }] })

test('已有同一历史但当前 ID 缺失：生成查询补齐关联并保留草稿', () => {
  const node = stale(), original = structuredClone(node)
  const patch = generatedImagePatch(node, stored())
  assert.equal(patch.imageCurrentId, v.id)
  const next = { ...node, ...patch }
  assert.equal(next.input, original.input); assert.equal(next.image, node.image); assert.equal(next.x, 12)
  assert.deepEqual(node, original)
  assert.equal(generatedImagePatch(next, stored()), undefined)
})

test('合法旧选择不被切换，显式版本缺历史只恢复同一版本', () => {
  const newer = version('v2'), old = stored(), server = { ...old, imageHistory: [v, newer], imageCurrentId: newer.id }
  assert.equal(repairImageSelection(old, server), undefined)
  assert.equal(generatedImagePatch({ ...old, imageHistory: server.imageHistory }, server), undefined)
  const incomplete = { ...old, imageHistory: [] }
  assert.equal(repairImageSelection(incomplete, server).imageCurrentId, v.id)
})

test('拒绝未知、资产冲突、跨节点、换类型、重复或歧义历史及新的生成生命周期', () => {
  for (const [node, server] of [
    [{ ...stale(), imageCurrentId: 'unknown' }, stored()],
    [{ ...stale(), imageHistory: [{ ...v, attachment: { kind: 'img', assetId: 'foreign' } }] }, stored()],
    [{ ...stale(), attachments: [{ kind: 'img', assetId: 'foreign' }] }, stored()],
    [{ ...stale(), imageHistory: [v, v] }, stored()],
    [{ ...stale(), imageHistory: [v, version('v2')] }, { ...stored(), imageHistory: [v, version('v2')] }],
    [stale(), { ...stored(), id: 'another' }],
    [stale(), { ...stored(), role: 'video' }],
    [{ ...stale(), imageGeneration: { id: 'new' } }, { ...stored(), imageGeneration: { id: 'old' } }],
  ]) assert.equal(repairImageSelection(node, server), undefined)
})

test('保存回执只修图片关联；迟到回执不影响删除、类型、版本或新任务', () => {
  const initial = snap(), persisted = savedImageSelectionNodes(initial.nodes, receipt().imageRepairs)
  assert.equal(persisted[0].imageCurrentId, v.id)
  assert.equal(mergeSavedImageSelections(initial.nodes, initial.nodes, persisted), persisted)
  const edited = [{ ...initial.nodes[0], input: '保存期间的新编辑', x: 200 }]
  const next = mergeSavedImageSelections(edited, initial.nodes, persisted)
  assert.equal(next[0].input, edited[0].input); assert.equal(next[0].x, 200); assert.equal(next[0].imageCurrentId, v.id)
  for (const current of [[], [{ ...initial.nodes[0], role: 'video' }], [{ ...initial.nodes[0], imageCurrentId: 'v2' }], [{ ...initial.nodes[0], imageGeneration: { id: 'new' } }], [{ ...initial.nodes[0], imageHistory: [...initial.nodes[0].imageHistory] }]]) {
    assert.equal(mergeSavedImageSelections(current, initial.nodes, persisted), current)
  }
})

test('新后端修正回执不额外读画布、不会重复保存', async () => {
  const initial = snap(); let writes = 0, reads = 0
  const result = await saveCanvasWithImageRecovery(initial, { save: async () => { writes++; return receipt() }, read: async () => { reads++; return [] }, current: () => true })
  assert.equal(writes, 1); assert.equal(reads, 0); assert.equal(result.nodes[0].imageCurrentId, v.id)
  assert.equal(result.nodes[0].image, initial.nodes[0].image)
})

test('60023 仅只读核对一次、修复后只重试一次；失败交回原保存抑制', async () => {
  const initial = snap(); let writes = 0, reads = 0
  const persistence = { save: async value => { writes++; if (writes === 1) throw new ApiError(60023); assert.equal(value.nodes[0].imageCurrentId, v.id); return null }, read: async () => { reads++; return [stored()] }, current: () => true }
  const result = await saveCanvasWithImageRecovery(initial, persistence)
  assert.equal(writes, 2); assert.equal(reads, 1); assert.equal(result.nodes[0].input, initial.nodes[0].input)
  writes = 0; reads = 0
  await assert.rejects(saveCanvasWithImageRecovery(initial, { ...persistence, save: async () => { writes++; throw new ApiError(60023) } }), e => e.code === 60023)
  assert.equal(writes, 2); assert.equal(reads, 1)
  const session = createCanvasSaveSession('wf'); session.rejected(initial, 60023)
  assert.equal(session.canSubmit(initial, false), false); assert.equal(session.canSubmit(initial, true), true)
  assert.equal(session.canSubmit({ ...initial, nodes: [...initial.nodes] }, false), true)
})

test('普通错误不核对；未知版本、切画布、核对中编辑不进行重试', async () => {
  for (const mode of ['network', 'other-code', 'unknown', 'left', 'changed-during-read']) {
    let writes = 0, reads = 0, active = mode !== 'left'
    const initial = snap(); if (mode === 'unknown') initial.nodes[0].imageCurrentId = 'unknown'
    await assert.rejects(saveCanvasWithImageRecovery(initial, {
      save: async () => { writes++; throw mode === 'network' ? new Error('offline') : new ApiError(mode === 'other-code' ? 60001 : 60023) },
      read: async () => { reads++; if (mode === 'changed-during-read') active = false; return [stored()] }, current: () => active,
    }))
    assert.equal(writes, 1)
    assert.equal(reads, ['unknown', 'changed-during-read'].includes(mode) ? 1 : 0)
  }
  assert.match(imageSaveIssueHint(snap().nodes), /图片 1/)
})
