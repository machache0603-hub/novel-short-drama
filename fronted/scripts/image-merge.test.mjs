import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url), cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const exports = {}; cache.set(file, exports)
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('exports', 'require', js)(exports, name => name.endsWith('/api/asset') ? { assetRawUrl: id => '/asset/' + id, assetPreviewUrl: id => '/asset/' + id + '/preview' }
    : name.startsWith('.') ? load([resolve(dirname(file), name), resolve(dirname(file), name) + '.ts'].find(existsSync)) : require(name))
  return exports
}
const merge = load(resolve(root, 'src/pages/storyboard-flow/logic/imageMerge.ts'))
const history = load(resolve(root, 'src/pages/storyboard-flow/logic/editHistory.ts'))
const currentImage = load(resolve(root, 'src/pages/storyboard-flow/logic/imageTask.ts')).currentImage
const results = load(resolve(root, 'src/pages/storyboard-flow/logic/nodeResults.ts'))
const adoption = load(resolve(root, 'src/pages/storyboard-flow/logic/nodeResultSelection.ts'))
const attachment = (id, name = '原图.png') => ({ assetId: id, name, kind: 'img', mime: 'image/png', size: 100 })
const version = (id, asset, extra = {}) => ({ id, attachment: attachment(asset), source: 'generated', createdAt: '2026-11-16T00:00:00Z', prompt: '完整原提示词', model: 'model-original', params: { quality: 'high' }, ...extra })
const image = (id, title = '人物 林昭', extra = {}) => { const v = version('v_' + id, 'asset_' + id); return { id, title, role: 'image', io: false, x: 10, y: 20, icon: '', model: '', input: '', instr: '', instructions: '', reads: [], writes: [], taskRevision: 'r_' + id, imageHistory: [v], imageCurrentId: v.id, attachments: [v.attachment], ...extra } }
const task = (id, extra = {}) => ({ ...image(id, id), role: 'video', model: 'video', imageHistory: undefined, imageCurrentId: undefined, attachments: [], video: { mode: 'omni' }, ...extra })
const graph = (nodes, edges = [], groups = []) => ({ nodes, edges, groups })
let sequence = 0
const makeId = () => 'copied_' + ++sequence
const plan = (g, options = {}, limits) => merge.buildImageMergePlan(g, merge.imageMergeChoices(g, 'selection', ['a', 'b'], 'a').map(choice => ({ ...choice, ...options })), makeId, limits)

test('同名仅按trim后的精确标题分组，大小写、扩展名和不同名不会自动混合', () => {
  const g = graph([image('a', ' 人物 林昭 '), image('b'), image('c', '人物 林昭.png'), image('d', '人物 林昭.PNG'), image('e', '')])
  const choices = merge.imageMergeChoices(g, 'same-name')
  assert.equal(choices.length, 1); assert.deepEqual(choices[0].nodeIds, ['a', 'b'])
  assert.deepEqual(merge.imageMergeChoices(g, 'selection', []), [])
  assert.deepEqual(merge.imageMergeChoices(g, 'selection', ['a']), [])
  const rightClick = merge.imageMergeChoices(g, 'same-name', ['a', 'b'], 'b')[0]
  assert.equal(rightClick.targetId, 'b'); assert.equal(rightClick.fixedTarget, true)
})

test('默认明确保留目标当前采用项，复制全量源版本但不转移generated归属或改写原图', () => {
  const first = version('old', 'asset_old'), selected = version('chosen', 'asset_chosen'), source2 = version('b2', 'asset_b2', { snapshotTruncated: true })
  const a = image('a', '保留目标名', { imageHistory: [first, selected], imageCurrentId: selected.id, attachments: [selected.attachment] }), b = image('b', '不同名来源', { imageHistory: [version('b1', 'asset_b1'), source2], imageCurrentId: source2.id, attachments: [source2.attachment] })
  const g = graph([a, b]), frozen = JSON.stringify(g), result = plan(g), target = result.graph.nodes[0]
  assert.equal(target.title, '保留目标名'); assert.equal(target.imageCurrentId, 'chosen'); assert.equal(currentImage(target).attachment.assetId, 'asset_chosen')
  assert.equal(target.imageHistory.length, 4); assert.equal(target.imageHistory[0], first); assert.equal(target.imageHistory[1], selected)
  assert.deepEqual(target.imageHistory.slice(2).map(v => v.source), ['asset', 'asset'])
  assert.equal(target.imageHistory[2].prompt, '完整原提示词'); assert.equal(target.imageHistory[3].snapshotTruncated, true)
  assert.equal(result.requests[0].sourceCurrentId, 'b2'); assert.equal(result.requests[0].targetCurrentId, 'chosen'); assert.equal(result.requests[0].sourceTitle, '不同名来源')
  assert.deepEqual(result.requests[0].versions.map(v => v.sourceVersionId), ['b1', 'b2'])
  assert.equal(JSON.stringify(g), frozen); assert.equal(b.imageHistory[0].source, 'generated'); assert.deepEqual(result.removedIds, ['b'])
})

test('用户显式选择源的历史版本后采用新副本ID，绝不默认第一张或复用原versionID', () => {
  const older = version('older', 'older_asset'), recent = version('recent', 'recent_asset')
  const result = plan(graph([image('a'), image('b', '其他名', { imageHistory: [older, recent], imageCurrentId: recent.id, attachments: [recent.attachment] })]), { currentKey: merge.imageMergeVersionKey('b', 'older') })
  const adopted = currentImage(result.graph.nodes[0])
  assert.equal(adopted.attachment.assetId, 'older_asset'); assert.notEqual(adopted.id, older.id); assert.equal(adopted.source, 'asset')
})

test('当前采用项缺失、多个历史无明确匹配、重复版本或新ID冲突均整组拒绝且不改原图', () => {
  for (const extra of [
    { imageCurrentId: 'missing' },
    { imageHistory: [version('x', 'x'), version('y', 'y')], imageCurrentId: undefined, attachments: [] },
    { imageHistory: [version('x', 'x'), version('x', 'y')], imageCurrentId: 'x' },
  ]) {
    const g = graph([image('a'), image('b', '人物 林昭', extra)]), frozen = JSON.stringify(g)
    assert.throws(() => plan(g), /当前图片不明确|版本记录不完整/); assert.equal(JSON.stringify(g), frozen)
  }
  assert.throws(() => merge.buildImageMergePlan(graph([image('a'), image('b')]), merge.imageMergeChoices(graph([image('a'), image('b')]), 'selection', ['a', 'b']), () => 'v_a'), /编号/)
})

test('边与自定义连接点映射到保留目标，目标位置和分组保持、来源分组不抢占目标', () => {
  const a = image('a', '目标', { outputs: [{ id: 'same', name: '目标口' }] }), b = image('b', '来源', { outputs: [{ id: 'same', name: '来源口' }] })
  const g = graph([a, b, task('down')], [{ from: 'b', to: 'down', fromPort: 'same', toPort: 'input', fromSide: 'left', toSide: 'right' }], [{ id: 'source_group', name: '来源组', nodeIds: ['b'], collapsed: false }, { id: 'target_group', name: '目标组', nodeIds: ['a', 'down'], collapsed: false }])
  const result = plan(g), target = result.graph.nodes.find(n => n.id === 'a'), edge = result.graph.edges[0]
  assert.equal(edge.from, 'a'); assert.equal(edge.fromSide, 'left'); assert.notEqual(edge.fromPort, 'same')
  assert.equal(target.outputs.find(p => p.id === edge.fromPort).name, '来源口'); assert.equal(target.x, a.x); assert.equal(target.y, a.y)
  assert.deepEqual(result.graph.groups.map(g => [g.id, g.nodeIds]), [['target_group', ['a', 'down']]])
})

test('重写后等价连线去重，超出8个连接点不静默丢边', () => {
  const g = graph([image('a'), image('b'), task('down')], [{ from: 'a', to: 'down' }, { from: 'b', to: 'down', fromPort: 'output', toPort: 'input' }])
  assert.equal(plan(g).graph.edges.length, 1)
  const duplicate = { from: 'x', to: 'y' }, unrelated = graph([image('a'), image('b'), task('x'), task('y')], [duplicate, { ...duplicate }])
  assert.deepEqual(plan(unrelated).graph.edges, unrelated.edges, 'unrelated duplicate edges are not silently cleaned by this operation')
  const a = image('a', '目标', { outputs: Array.from({ length: 8 }, (_, i) => ({ id: 'p' + i, name: '口' + i })) })
  assert.throws(() => plan(graph([a, image('b'), task('down')], [{ from: 'b', to: 'down' }])), /连接点超过上限/)
})

test('合并引入自环或循环时整体拒绝，无关既有循环不扩大本次检查范围', () => {
  assert.throws(() => plan(graph([image('a'), image('b')], [{ from: 'a', to: 'b' }])), /自环/)
  assert.throws(() => plan(graph([image('a'), image('b'), task('middle')], [{ from: 'a', to: 'middle' }, { from: 'middle', to: 'b' }])), /循环/)
  assert.equal(plan(graph([image('a'), image('b'), task('x'), task('y')], [{ from: 'x', to: 'y' }, { from: 'y', to: 'x' }])).graph.nodes.length, 3)
})

test('稳定节点引用和连接来源的旧asset别名重写，固定asset引用和冻结历史正文不变', () => {
  const old = version('b_old', 'b_old_asset'), b = image('b', '来源', { imageHistory: [old, version('b_new', 'b_new_asset')], imageCurrentId: 'b_new', attachments: [attachment('b_new_asset')] })
  const text = '{{图片:b:旧标题}} {{任务:b:旧标题}} {{参考图:b_old_asset}}'
  const dynamic = task('dynamic', { input: text, instr: text, instructions: text, videoInputOverride: text, resultHistory: [{ id: 'frozen', state: { inputSnapshot: { prompt: text } } }] })
  const fixed = task('fixed', { input: text, attachments: [attachment('b_old_asset')] })
  const result = plan(graph([image('a', '用户保留名'), b, dynamic, fixed], [{ from: 'b', to: 'dynamic' }, { from: 'b', to: 'fixed' }]))
  const d = result.graph.nodes.find(n => n.id === 'dynamic'), f = result.graph.nodes.find(n => n.id === 'fixed')
  assert.equal(d.input, '{{图片:a:用户保留名}} {{任务:a:用户保留名}} {{图片:a:用户保留名}}'); assert.equal(d.videoInputOverride, d.input)
  assert.equal(d.resultHistory[0].state.inputSnapshot.prompt, text)
  assert.equal(f.input, '{{图片:a:用户保留名}} {{任务:a:用户保留名}} {{参考图:b_old_asset}}'); assert.equal(f.attachments[0].assetId, 'b_old_asset')
})

test('首尾帧动态别名采用合并后明确所选图，手动固定首尾帧不改变', () => {
  const dynamic = task('dynamic', { video: { mode: 'frames', firstFrameAssetId: 'asset_b', lastFrameAssetId: 'asset_b' } }), fixed = task('fixed', { attachments: [attachment('asset_b')], video: { mode: 'frames', firstFrameAssetId: 'asset_b' } })
  const result = plan(graph([image('a'), image('b'), dynamic, fixed], [{ from: 'b', to: 'dynamic' }, { from: 'b', to: 'fixed' }]))
  assert.equal(result.graph.nodes.find(n => n.id === 'dynamic').video.firstFrameAssetId, 'asset_a')
  assert.equal(result.graph.nodes.find(n => n.id === 'dynamic').video.lastFrameAssetId, 'asset_a')
  assert.equal(result.graph.nodes.find(n => n.id === 'fixed').video.firstFrameAssetId, 'asset_b')
})

test('受影响列表包括显式无连线引用及传递下游，合并后的参考图超限整组拒绝', () => {
  const nodes = [image('a'), image('b'), task('explicit', { input: '{{图片:b:来源}}' }), task('down'), task('task_token', { input: '{{任务:b:图片}}' }), task('auto', { autoOutputFor: 'task_token' }), task('action', { canvasActionFor: 'auto' }), task('unrelated', { attachments: [attachment('asset_b')] })]
  assert.deepEqual(new Set(merge.imageMergeAffectedIds(graph(nodes, [{ from: 'explicit', to: 'down' }]), ['a', 'b'])), new Set(['a', 'b', 'explicit', 'down', 'task_token', 'auto', 'action']))
  const g = graph([image('a'), image('b'), task('down', { attachments: [attachment('fixed')] })], [{ from: 'b', to: 'down' }])
  const models = [{ ref: 'video', protocol: 'seedance-video-tasks', defaultMode: 'omni', modes: [{ id: 'omni', imageMax: 1 }] }]
  assert.throws(() => plan(g, {}, { videoModels: models }), /参考图超过/)
  const imageDown = image('image_down', '下游', { image: { references: [attachment('fixed')] } })
  assert.throws(() => plan(graph([image('a'), image('b'), imageDown], [{ from: 'b', to: 'image_down' }]), {}, { imageLimits: () => ({ maxReferences: 1, maxImageBytes: 10000, maxTotalBytes: 20000 }) }), /最多支持 1 张/)
})

test('确认指纹忽略无关节点改变，但源采用/标题/相关边/分组改变立即失效', () => {
  const g = graph([image('a'), image('b'), task('down'), task('unrelated')], [{ from: 'b', to: 'down' }]), ids = merge.imageMergeAffectedIds(g, ['a', 'b']), before = merge.imageMergeFingerprint(g, ids)
  assert.equal(merge.imageMergeFingerprint({ ...g, nodes: g.nodes.map(n => n.id === 'unrelated' ? { ...n, input: '新正文' } : n) }, ids), before)
  assert.notEqual(merge.imageMergeFingerprint({ ...g, nodes: g.nodes.map(n => n.id === 'b' ? { ...n, imageCurrentId: 'changed' } : n) }, ids), before)
  assert.notEqual(merge.imageMergeFingerprint({ ...g, nodes: g.nodes.map(n => n.id === 'b' ? { ...n, title: '改名' } : n) }, ids), before)
  assert.notEqual(merge.imageMergeFingerprint({ ...g, edges: [...g.edges, { from: 'unrelated', to: 'down' }] }, ids), before)
})

test('一次撤销完整恢复节点/历史/连线/分组，重做复用原copy ID，仅真正删除源的保存发送映射', () => {
  const before = graph([image('a'), image('b'), task('down', { input: '{{图片:b:来源}}' })], [{ from: 'b', to: 'down' }], [{ id: 'group', name: '组', nodeIds: ['a', 'b'], collapsed: false }])
  const result = plan(before), record = history.recordEdit({ past: [], future: [] }, { before, after: result.graph })
  assert.equal(record.past.length, 1); assert.deepEqual(merge.pendingImageMerges(result.requests, result.graph, before.nodes), result.requests)
  assert.deepEqual(merge.pendingImageMerges(result.requests, result.graph, result.graph.nodes), [])
  const undo = history.travelEdit(record, result.graph, false); assert.equal(undo.conflict, false); assert.deepEqual(undo.graph, before)
  assert.deepEqual(merge.pendingImageMerges(result.requests, undo.graph, result.graph.nodes), [])
  const redo = history.travelEdit(undo.history, undo.graph, true); assert.equal(redo.conflict, false); assert.deepEqual(redo.graph, result.graph)
  assert.deepEqual(merge.pendingImageMerges(result.requests, redo.graph, before.nodes), result.requests)
})

test('undo回执前快速redo只补原确认的source令牌，不盲借最新版本且不覆盖已捕获token', () => {
  const g = graph([image('a'), image('b')]), result = plan(g), request = result.requests[0]
  const recorded = [{ request, sourceRevision: 'confirmed-original-b' }]
  const missing = merge.imageMergeSourceVersions([request], recorded)
  assert.deepEqual(missing, { b: 'confirmed-original-b' })
  assert.deepEqual({ ...missing, ...{ b: 'already-captured-b', a: 'captured-a' } }, { b: 'already-captured-b', a: 'captured-a' })
  assert.throws(() => merge.imageMergeSourceVersions([structuredClone(request)], recorded), /保存版本无法确认/)
})

test('弹窗期间新增无边稳定引用或autoOutput消费者使确认范围失效，不能修改未展示的新任务', () => {
  const before = graph([image('a'), image('b')]), participants = ['a', 'b']
  for (const late of [task('late', { input: '{{图片:b:来源}}' }), task('late', { input: '{{任务:b:来源}}' }), task('late', { autoOutputFor: 'b' }), task('late', { canvasActionFor: 'b' })]) {
    const live = { ...before, nodes: [...before.nodes, late] }, oldIds = merge.imageMergeAffectedIds(before, participants)
    assert.equal(merge.imageMergeFingerprint(before, oldIds), merge.imageMergeFingerprint(live, oldIds), 'reproduces the previous old-scope fingerprint gap')
    assert.equal(merge.imageMergeSnapshotMatches(before, live, participants), false)
    assert.equal(late.input, live.nodes.at(-1).input)
  }
  assert.equal(merge.imageMergeSnapshotMatches(before, { ...before, nodes: [...before.nodes, task('fixed', { attachments: [attachment('asset_b')] })] }, participants), true)
})

test('合并上传/资产/生成的全部版本均可浏览，复制版本标为素材副本而非生成记录', () => {
  const uploaded = version('upload', 'uploaded', { source: 'upload', prompt: undefined, model: undefined, params: undefined }), asset = version('asset', 'asset', { source: 'asset', prompt: undefined, model: undefined, params: undefined })
  const copied = version('copied', 'copied_asset', { source: 'asset', snapshotTruncated: true })
  const node = image('a', '用户命名', { imageDisplayOnly: true, imageHistory: [uploaded, asset, copied, version('generated', 'g')], imageCurrentId: 'upload', attachments: [uploaded.attachment] })
  const items = results.collectNodeResults([node], [], [], '', {}).get('a')
  assert.deepEqual(items.map(item => item.id), ['upload', 'asset', 'copied', 'generated'])
  assert.deepEqual(items.map(item => item.sourceLabel), ['上传图片', '资产图片', '素材副本', '生成图片'])
  assert.equal(items.every(item => item.name === '用户命名'), true); assert.equal(items[2].truncated, true)
  assert.equal(items[2].imageVersion.source, 'asset'); assert.equal(node.imageDisplayOnly, true)
})

test('显式采用素材副本恢复可信快照，纯上传版本只切换图片，不启用只展示块生成', () => {
  const original = image('a', '用户命名', { imageDisplayOnly: true }), copied = version('copy', 'copy_asset', { source: 'asset', prompt: '源的完整提示词', model: 'source-model', params: { resolution: '2K' }, references: [attachment('ref')] })
  const node = { ...original, imageHistory: [...original.imageHistory, copied, version('upload', 'upload_asset', { source: 'upload', prompt: undefined, model: undefined, params: undefined })] }
  const items = results.collectNodeResults([node], [], [], '', {}).get('a')
  const copiedPatch = adoption.resultAdoption(node, items.find(item => item.id === 'copy'))
  assert.equal(copiedPatch.imageCurrentId, 'copy'); assert.equal(copiedPatch.attachments[0].assetId, 'copy_asset'); assert.equal(copiedPatch.model, 'source-model'); assert.equal(copiedPatch.image.prompt, '源的完整提示词'); assert.equal(copiedPatch.image.resolution, '2K')
  assert.equal(copiedPatch.imageDisplayOnly, undefined); assert.equal({ ...node, ...copiedPatch }.imageDisplayOnly, true)
  const uploadPatch = adoption.resultAdoption(node, items.find(item => item.id === 'upload'))
  assert.equal(uploadPatch.imageCurrentId, 'upload'); assert.equal(uploadPatch.model, undefined); assert.equal(uploadPatch.image, undefined)
})
