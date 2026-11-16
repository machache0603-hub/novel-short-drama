import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import ts from 'typescript'
const cache = new Map()
function load(file) {
  file = resolve(file); if (cache.has(file)) return cache.get(file)
  if (file.endsWith('.json')) return JSON.parse(readFileSync(file, 'utf8'))
  const module = { exports: {} }; cache.set(file, module.exports)
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('module', 'exports', 'require', source)(module, module.exports, name => load(resolve(dirname(file), /\.(json|ts)$/.test(name) ? name : name + '.ts')))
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
