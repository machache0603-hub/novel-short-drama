import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import ts from 'typescript'
const cache = new Map()
const mockReact = { useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}], useRef: current => ({ current }), useCallback: fn => fn }
function load(file) {
  file = resolve(file); if (cache.has(file)) return cache.get(file)
  if (file.endsWith('.json')) return JSON.parse(readFileSync(file, 'utf8'))
  const module = { exports: {} }; cache.set(file, module.exports)
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('module', 'exports', 'require', source)(module, module.exports, name => name === 'react' ? mockReact : load(resolve(dirname(file), /\.(json|ts)$/.test(name) ? name : name + '.ts')))
  return module.exports
}
const root = new URL('../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const { searchDocs } = load(resolve(root, 'pages/docs/logic/docsSearch.ts'))
test('文档检索返回现有章节原文、可定位链接和最多五个结果', () => {
  const matches = searchDocs('怎么连接任务和断开连线')
  assert.ok(matches.length >= 3 && matches.length <= 5)
  assert.equal(matches[0].section, 'ports')
  assert.match(matches[0].text, /重复连接|环路/)
  assert.equal(matches[0].link, '#/docs?topic=workflow&section=ports')
  assert.deepEqual(searchDocs('zyxw987123-unavailable'), [])
  assert.deepEqual(searchDocs('  '), [])
  assert.ok(Buffer.byteLength(JSON.stringify({ sections: matches })) < 65536)
})
const { summarizeCanvas } = load(resolve(root, 'pages/storyboard-flow/logic/agent/canvasContext.ts'))
const { executeCanvasRead } = load(resolve(root, 'pages/storyboard-flow/logic/agent/canvasTools.ts'))
test('画布摘要只包含元数据，视口上限50；读工具按ID读取且过滤原始错误', async () => {
  const nodes = Array.from({ length: 80 }, (_, index) => ({ id: 'n' + index, title: '任务' + index, role: 'work', model: 'test', input: '隐藏正文\n保留换行', instructions: '任务指令', attachments: [{ assetId: 'private-asset', url: 'https://private' }] }))
  const snapshot = { name: '测试', graph: { nodes, edges: [], groups: [] }, states: { n0: { status: 'failed', error: 'provider secret https://private/' } }, selected: ['n0'], visible: nodes.map(node => node.id) }
  const summary = summarizeCanvas(snapshot); assert.equal(summary.visible.length, 50); assert.equal(summary.counts.work, 80); assert.ok(!JSON.stringify(summary).includes('隐藏正文')); assert.ok(!JSON.stringify(summary).includes('private-asset'))
  const large=summarizeCanvas({...snapshot,graph:{...snapshot.graph,nodes:nodes.map(node=>({...node,title:'很长的任务名称'.repeat(50)}))}});assert.equal(large.truncated,true);assert.ok(Buffer.byteLength(JSON.stringify(large))<=15000);assert.equal(large.total,80)
  const host = { scope: () => 'canvas-a', snapshot: () => snapshot, searchIndex: async () => [{ id: 'n0', fields: [{ label: '提示词', text: '隐藏正文 保留换行', normalized: '隐藏正文 保留换行' }] }] }
  const result = await executeCanvasRead({ name: 'canvas.read_nodes', arguments: { ids: ['n0'] } }, host)
  assert.equal(result.nodes.length, 1); assert.equal(result.nodes[0].text, '隐藏正文\n保留换行'); assert.ok(!JSON.stringify(result).includes('private-asset'))
  const state = await executeCanvasRead({ name: 'canvas.node_status', arguments: { id: 'n0' } }, host)
  assert.ok(!state.error.includes('secret')); assert.ok(!state.error.includes('http'))
  await assert.rejects(executeCanvasRead({ name: 'canvas.read_nodes', arguments: { ids: ['missing'] } }, host))
})
test('画布工具拒绝切换画布后到达的正文和超大回执', async () => {
  let scope = 'a'
  const snapshot = { name: 'test', graph: { nodes: [{ id: 'n', title: 'task' }], edges: [], groups: [] }, states: {}, selected: [], visible: [] }
  await assert.rejects(executeCanvasRead({ name: 'canvas.find_nodes', arguments: { query: 'x' } }, { snapshot: () => snapshot, scope: () => scope, searchIndex: async () => { scope = 'b'; return [] } }), /画布已切换/)
  await assert.rejects(executeCanvasRead({ name: 'canvas.read_nodes', arguments: { ids: ['n'] } }, { snapshot: () => snapshot, scope: () => 'a', searchIndex: async () => [{ id: 'n', fields: [{ label: '提示词', text: 'x'.repeat(66000) }] }] }), /64KB/)
})
const { useWorkflowGraph } = load(resolve(root, 'pages/storyboard-flow/logic/useWorkflowGraph.ts'))
const { createCanvasCommandBus } = load(resolve(root, 'pages/storyboard-flow/logic/agent/canvasCommandBus.ts'))
function commandFixture(count = 2) {
  const graph = useWorkflowGraph(), initial = { nodes: Array.from({ length: count }, (_, i) => ({ id: 'n' + i, title: '任务' + i, role: 'work', x: i * 300, y: 0, input: '' })), edges: [], groups: [] }
  graph.resetGraph(initial); let executions = 0, saves = 0
  const host = { scope: () => 'a', graph: graph.readGraph, blocked: () => '', locked: () => false, seed: (role, id) => ({ id, role, title: '新任务', input: '', x: 0, y: 0 }), validateNode: () => '', flushDrafts: graph.flush, transact: graph.transact,
    execute(c) { executions++; if (c.type === 'update_node') graph.setNodes(nodes => nodes.map(n => n.id === c.id ? { ...n, title: c.title } : n)); if (c.type === 'group') graph.setGroups([{ id: 'g', name: c.name, nodeIds: c.ids }]); if (c.type === 'delete_nodes') graph.setNodes(nodes => nodes.filter(n => !c.ids.includes(n.id))); if (c.type === 'arrange') { graph.beginViewEdit({ center: { x: 0, y: 0 }, zoom: 1 }); graph.setNodes(nodes => nodes.map(n => ({ ...n, y: 500 }))); graph.endViewEdit({ center: { x: 0, y: 500 }, zoom: 1 }) } },
    undo(id) { const result = graph.travel(false, id); if (!result || result.conflict) throw new Error('撤销冲突') }, save: async () => { saves++ },
  }
  return { graph, initial, host, bus: createCanvasCommandBus(host), executions: () => executions, saves: () => saves }
}
test('命令预览列出涉及的已有任务供高亮与定位，不含新建任务和整体整理', () => {
  const f = commandFixture(4)
  assert.deepEqual(f.bus.preview([{ type: 'update_node', id: 'n2', title: '改' }, { type: 'group', ids: ['n0','n2'], name: '组' }, { type: 'arrange' }]).nodeIds, ['n2','n0'])
  assert.deepEqual(f.bus.preview([{ type: 'create_node', kind: 'text', id: 'new-a', title: '新任务' }, { type: 'focus', id: 'n1' }, { type: 'select', ids: ['n1','n3'] }]).nodeIds, ['n1','n3'])
  assert.deepEqual(f.bus.preview([{ type: 'arrange' }]).nodeIds, [])
  assert.equal(f.executions(), 0)
})
test('命令预览无副作用；更新、分组、整理是一项真实编辑历史，撤销和重做整组恢复', async () => {
  const f = commandFixture(), preview = f.bus.preview([{ type: 'update_node', id: 'n0', title: '修改后' }, { type: 'group', ids: ['n0','n1'], name: '同组' }, { type: 'arrange' }])
  assert.equal(f.executions(), 0); assert.strictEqual(f.graph.readGraph(), f.initial); assert.match(preview.lines[0], /任务0 → 修改后/)
  const { undoId } = await preview.apply(false), applied = f.graph.readGraph(); assert.ok(undoId); assert.equal(f.executions(), 3); assert.equal(f.saves(), 1); assert.equal(applied.nodes[0].title, '修改后'); assert.equal(applied.nodes[1].y, 500)
  preview.undo(undoId); assert.deepEqual(f.graph.readGraph(), f.initial); assert.equal(f.graph.travel(false), null)
  const redo = f.graph.travel(true); assert.equal(redo.conflict, false); assert.deepEqual(f.graph.readGraph(), applied)
  await assert.rejects(preview.apply(false), /已应用/)
})
test('命令校验复用连线规则、锁定和只读拦截，拒绝付费或未知字段', () => {
  const f = commandFixture()
  for (const commands of [[{ type: 'connect', from: 'n0', to: 'n0' }], [{ type: 'connect', from: 'n0', to: 'n1' }, { type: 'connect', from: 'n1', to: 'n0' }], [{ type: 'connect', from: 'n0', to: 'n1' }, { type: 'connect', from: 'n0', to: 'n1' }], [{ type: 'generate', id: 'n0' }], [{ type: 'update_node', id: 'n0', wallet: 'free' }]]) assert.equal(f.bus.validate(commands).valid, false)
  f.host.blocked = () => '只读'; assert.equal(f.bus.validate([{ type: 'arrange' }]).valid, false)
  f.host.blocked = () => ''; f.host.locked = id => id === 'n0'; assert.equal(f.bus.validate([{ type: 'update_node', id: 'n0', title: '不可修改' }]).valid, false)
  assert.strictEqual(f.graph.readGraph(), f.initial); assert.equal(f.executions(), 0)
})
test('应用前提交编辑器草稿，草稿变化或画布切换不覆盖；删除超过10个需二次确认', async () => {
  const f = commandFixture(12), preview = f.bus.preview([{ type: 'delete_nodes', ids: f.initial.nodes.map(n => n.id) }])
  await assert.rejects(preview.apply(false), /再次确认/); assert.equal(f.executions(), 0)
  const result = await preview.apply(true); assert.equal(f.graph.readGraph().nodes.length, 0); preview.undo(result.undoId); assert.equal(f.graph.readGraph().nodes.length, 12)
  const draftPreview = f.bus.preview([{ type: 'update_node', id: 'n0', title: '覆盖' }]); f.host.flushDrafts = () => f.graph.setNodes(nodes => nodes.map(n => n.id === 'n0' ? { ...n, input: '新草稿' } : n))
  await assert.rejects(draftPreview.apply(false), /草稿已变化/); assert.equal(f.graph.readGraph().nodes[0].input, '新草稿'); assert.equal(f.graph.readGraph().nodes[0].title, '任务0')
  f.host.flushDrafts = f.graph.flush; const stale = f.bus.preview([{ type: 'arrange' }]); f.host.scope = () => 'other'; await assert.rejects(stale.apply(false), /画布已切换/)
})
test('事务异常整组回退；卡片撤销不能回退之后的用户编辑', async () => {
  const f = commandFixture(); assert.throws(() => f.graph.transact(() => { f.graph.setNodes([]); throw new Error('失败') }), /失败/); assert.deepEqual(f.graph.readGraph(), f.initial); assert.equal(f.graph.travel(false), null)
  const p = f.bus.preview([{ type: 'update_node', id: 'n0', title: '助手修改' }]), result = await p.apply(false)
  f.graph.setNodes(nodes => nodes.map(n => n.id === 'n1' ? { ...n, title: '后来的用户编辑' } : n)); f.graph.flush()
  assert.throws(() => p.undo(result.undoId), /冲突/); assert.equal(f.graph.readGraph().nodes[1].title, '后来的用户编辑')
})
test('仅定位和选择也记为助手的一步历史，撤销及重做恢复视角与选择且不改图', () => {
  const f=commandFixture(), beforeView={version:1,center:{x:0,y:0},zoom:1},afterView={version:1,center:{x:300,y:200},zoom:2}
  const beforeSelection={node:'n0',edge:null,nodes:[]},afterSelection={node:null,edge:null,nodes:['n1']}
  let view=beforeView,selection=beforeSelection
  const id=f.graph.transact(()=>{view=afterView;selection=afterSelection},{viewport:()=>view,selection:()=>selection})
  assert.ok(id);assert.strictEqual(f.graph.readGraph(),f.initial)
  const undo=f.graph.travel(false,id);assert.equal(undo.conflict,false);assert.deepEqual(undo.viewport,beforeView);assert.deepEqual(undo.selection,beforeSelection);assert.deepEqual(undo.graph,f.initial);assert.equal(f.graph.travel(false),null)
  const redo=f.graph.travel(true);assert.equal(redo.conflict,false);assert.deepEqual(redo.viewport,afterView);assert.deepEqual(redo.selection,afterSelection);assert.deepEqual(redo.graph,f.initial)
})
const { validateCanvasParameters } = load(resolve(root, 'pages/storyboard-flow/logic/agent/canvasParameters.ts'))
test('命令总线参数复用型号能力，拒绝无效画幅、时长、图片组合和不可见模型', () => {
  const models = { text: [{ ref: 'text' }], video: [{ ref: 'video', ready: true, modes: [{ id: 'text', durationMin: 1, durationMax: 15, resolutions: ['720p'], aspectRatios: ['16:9','9:16'], seed: false }]}], image: [{ ref: 'image', ready: true, capabilities: { aspectRatios: ['1:1'], resolutions: ['1K'], qualities: ['high'], maxReferences: 3 } }] }
  const video = { role: 'video', model: 'video', video: { mode: 'text', durationSec: 10, aspectRatio: '9:16', resolution: '720p' } }
  assert.equal(validateCanvasParameters(video, { type: 'update_node', id: 'n', params: video.video }, models), '')
  assert.ok(validateCanvasParameters({ ...video, video: { ...video.video, durationSec: 99 } }, { type: 'update_node', id: 'n', params: { durationSec: 99 } }, models))
  assert.ok(validateCanvasParameters({ ...video, video: { ...video.video, aspectRatio: '2:7' } }, { type: 'update_node', id: 'n', params: { aspectRatio: '2:7' } }, models))
  assert.ok(validateCanvasParameters({ role: 'image', model: 'image', image: { aspectRatio: '16:9', resolution: '1K', quality: 'high' } }, { type: 'update_node', id: 'n', params: { aspectRatio: '16:9' } }, models))
  assert.ok(validateCanvasParameters({ role: 'work', model: 'hidden' }, { type: 'update_node', id: 'n', model: 'hidden' }, models))
})
