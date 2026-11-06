import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src/pages/storyboard-flow/logic')
const require = createRequire(import.meta.url), cache = new Map()
function load(path) {
  if (cache.has(path)) return cache.get(path).exports
  const module = { exports: {} }; cache.set(path, module)
  const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const localRequire = name => {
    if (!name.startsWith('.')) return require(name)
    const base = resolve(dirname(path), name)
    return load([base, base + '.ts'].find(existsSync))
  }
  new Function('require', 'module', 'exports', js)(localRequire, module, module.exports)
  return module.exports
}
const { layoutWorkflow, applyNodePositions } = load(resolve(root, 'workflowLayout.ts'))
const { layoutWorkflowByCategory } = load(resolve(root, 'workflowCategoryLayout.ts'))
const { workflowNodeCategory } = load(resolve(root, 'workflowCategories.ts'))
const { classifyImages, selectionImageCategory, selectedImages } = load(resolve(root, 'canvasClassification.ts'))
const { arrangedCanvasViewport, canvasGridSpacing } = load(resolve(root, 'canvasViewport.ts'))
const { nodeBounds } = load(resolve(root, 'graph.ts'))
const { groupViews } = load(resolve(root, 'workflowGroups.ts'))
const node = (id, extra = {}) => ({ id, x: 450, y: -120, width: 236, height: 134, ...extra })
const edge = (from, to, extra = {}) => ({ from, to, ...extra })
const group = (id, nodeIds, collapsed = false) => ({ id, name: id, nodeIds, collapsed })
function freeze(value) { if (value && typeof value === 'object') { Object.freeze(value); for (const item of Object.values(value)) freeze(item) } return value }
function bounds(nodes) {
  const boxes = nodes.map(nodeBounds)
  return { left: Math.min(...boxes.map(b => b.left)), right: Math.max(...boxes.map(b => b.right)), top: Math.min(...boxes.map(b => b.top)), bottom: Math.max(...boxes.map(b => b.bottom)) }
}
function intersects(a, b) { return a.left < b.right - 0.01 && b.left < a.right - 0.01 && a.top < b.bottom - 0.01 && b.top < a.bottom - 0.01 }
function separated(nodes, titleSpace = 24) {
  const boxes = nodes.map(n => { const b = nodeBounds(n); return { ...b, top: b.top - titleSpace } })
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!intersects(boxes[i], boxes[j]), `${nodes[i].id} and ${nodes[j].id} overlap, including titles and ports`)
}
function arranged(nodes, edges, groups = []) {
  const result = layoutWorkflow(nodes, edges, groups)
  assert.equal(result.cycle, false)
  assert.equal(result.positions.size, nodes.length)
  for (const p of result.positions.values()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y))
  return applyNodePositions(nodes, result.positions)
}
function groupSeparation(groups, nodes) {
  const views = groupViews(groups, nodes).map(g => ({ ...g, left: g.x, top: g.y, right: g.x + g.width, bottom: g.y + g.height }))
  for (let i = 0; i < views.length; i++) {
    for (let j = i + 1; j < views.length; j++) assert.ok(!intersects(views[i], views[j]), `groups ${views[i].id}/${views[j].id} overlap`)
    for (const n of nodes) if (!views[i].nodeIds.includes(n.id)) assert.ok(!intersects(views[i], nodeBounds(n)), `group ${views[i].id} contains foreign node ${n.id}`)
  }
}
function crossings(nodes, edges) {
  const byId = new Map(nodes.map(n => [n.id, { x: n.x + n.width / 2, y: n.y + n.height / 2 }]))
  const orient = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  let count = 0
  for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
    const a = edges[i], b = edges[j]
    if (new Set([a.from, a.to, b.from, b.to]).size !== 4) continue
    const [p, q, r, s] = [a.from, a.to, b.from, b.to].map(id => byId.get(id))
    if (orient(p, q, r) * orient(p, q, s) < -0.01 && orient(r, s, p) * orient(r, s, q) < -0.01) count++
  }
  return count
}

test('批量手动分类优先，保留预设和内容，混选跳过视频并支持恢复自动识别', () => {
  const nodes = freeze([node('a', { role: 'image', title: '人物 甲', imagePreset: { id: 'person', name: '人物三视图' }, attachments: [{ assetId: 'a', kind: 'img' }] }), node('b', { role: 'image', imageDisplayOnly: true, title: '场景 山洞' }), node('v', { role: 'video' }), node('unselected', { role: 'image' })])
  const ids = new Set(['a', 'b', 'v'])
  const result = classifyImages(nodes, ids, 'prop')
  assert.equal(selectedImages(result, ids).length, 2)
  assert.equal(selectionImageCategory(selectedImages(result, ids)), 'prop')
  assert.equal(workflowNodeCategory(result[0]).key, 'image:prop')
  assert.equal(workflowNodeCategory(result[1]).key, 'image:prop')
  assert.equal(result[2], nodes[2]); assert.equal(result[3], nodes[3])
  assert.equal(result[0].imagePreset, nodes[0].imagePreset); assert.equal(result[0].attachments, nodes[0].attachments)
  assert.equal(classifyImages(result, ids, 'prop'), result, '无变化时不创建保存和撤销步骤')
  const automatic = classifyImages(result, ids, 'auto')
  assert.equal(workflowNodeCategory(automatic[0]).key, 'image:character')
  assert.equal(workflowNodeCategory(automatic[1]).key, 'image:scene')
  assert.equal(nodes[0].imageCategory, undefined)
  assert.equal(workflowNodeCategory(classifyImages(result, ids, 'other')[0]).key, 'image:other')
  assert.equal(selectionImageCategory([result[0], automatic[1]]), 'mixed')
})

test('大型画布整理保持可读缩放，锚点定位稳定且低倍率网格不会挤成像素纹', () => {
  const nodes = [node('first', { x: 80, y: 110 }), node('last', { x: 16000, y: 32000 })]
  const size = { width: 1440, height: 1000 }
  for (const zoom of [0.1, 0.6, 1, 2]) {
    const view = arrangedCanvasViewport(nodes, size, zoom)
    assert.equal(view.zoom, Math.max(0.6, zoom))
    const first = nodeBounds(nodes[0])
    assert.equal(first.left * view.zoom + view.pan.x, 80)
    assert.equal(first.top * view.zoom + view.pan.y, 130)
    assert.deepEqual(arrangedCanvasViewport(nodes, size, view.zoom), view)
  }
  const anchored = arrangedCanvasViewport(nodes, { width: 390, height: 844 }, 1, nodes[1])
  assert.equal(nodeBounds(nodes[1]).top + anchored.pan.y, 184)
  for (const zoom of [0.1, 0.15, 0.2, 0.3, 0.55, 0.8, 1]) assert.ok(canvasGridSpacing(zoom) >= 10 && canvasGridSpacing(zoom) < 20)
})

test('分类区域从左向右并排，同类保持创建顺序而非名称排序', () => {
  const task = (id, role, name) => node(id, { role, title: id, ...(name ? { imagePreset: { id: name, name } } : {}) })
  const nodes = [task('视频2', 'video'), task('人物乙', 'image', '人物三视图'), task('场景1', 'image', '场景四视图'), task('道具1', 'image', '道具六视图'), task('人物甲', 'image', '人物三视图'), task('视频1', 'video'), task('场景2', 'image', '场景四视图'), task('道具2', 'image', '道具六视图')]
  freeze(nodes)
  const original = structuredClone(nodes)
  const placed = applyNodePositions(nodes, layoutWorkflowByCategory(nodes, nodes).positions)
  const expected = [['人物乙', '人物甲'], ['场景1', '场景2'], ['道具1', '道具2'], ['视频2', '视频1']]
  const regions = expected.map(ids => {
    const members = placed.filter(n => ids.includes(n.id))
    assert.deepEqual(members.slice().sort((a, b) => a.y - b.y || a.x - b.x).map(n => n.id), ids)
    return bounds(members)
  })
  for (let i = 1; i < regions.length; i++) {
    assert.ok(regions[i].left > regions[i - 1].right, '不同类别占据独立的左右区域')
    assert.equal(regions[i].top, regions[0].top, '各区域从顶部开始排列')
  }
  assert.deepEqual(nodes, original)
  assert.deepEqual(placed.map(n => n.id), original.map(n => n.id), '只改坐标，不改变持久化节点顺序')
  assert.deepEqual(layoutWorkflowByCategory(placed, placed).positions, layoutWorkflowByCategory(nodes, nodes).positions)
  separated(placed)
})

test('一百个人物在左区最多三列向下排列，新增视频不改变人物区布局', () => {
  const characters = Array.from({ length: 100 }, (_, i) => node(`character-${i}`, { role: 'image', title: `人物 ${i}`, height: [134, 300, 450][i % 3] }))
  const videos = Array.from({ length: 40 }, (_, i) => node(`video-${i}`, { role: 'video' }))
  const nodes = [...videos.slice(0, 3), ...characters, ...videos.slice(3)]
  const result = layoutWorkflowByCategory(nodes, nodes)
  const placed = applyNodePositions(nodes, result.positions)
  const left = placed.filter(n => n.role === 'image'), right = placed.filter(n => n.role === 'video')
  const rows = Map.groupBy(left, n => n.y)
  assert.ok(rows.size >= Math.ceil(characters.length / 3), '数量增加时区域向下延伸')
  for (const members of rows.values()) assert.ok(members.length <= 3)
  assert.deepEqual(left.slice().sort((a, b) => a.y - b.y || a.x - b.x).map(n => n.id), characters.map(n => n.id))
  assert.ok(bounds(left).right < bounds(right).left, '所有人物都在所有视频左侧')
  const alone = layoutWorkflowByCategory(characters, characters)
  for (const n of characters) assert.deepEqual(result.positions.get(n.id), alone.positions.get(n.id))
  assert.deepEqual(layoutWorkflowByCategory(placed, placed).positions, result.positions)
  separated(placed)
})

test('旧图片使用明确主体、文件名，忽略上游参考，上传视频也进入视频区', () => {
  const category = extra => workflowNodeCategory({ title: '未分类', role: 'image', ...extra }).key
  assert.equal(category({ attachments: [{ kind: 'img', name: '人物 林昭 (2).png' }] }), 'image:character')
  assert.equal(category({ title: '营地', image: { prompt: '场景名称：营地\n【角色资料】\n人物名称：林昭' } }), 'image:scene')
  assert.equal(category({ image: { prompt: '道具名称：石斧', references: [{ name: '人物 林昭.png' }] } }), 'image:prop')
  assert.equal(category({ title: '视频参考图', image: { references: [{ name: '场景四视图.png' }] } }), 'image:other')
  assert.equal(category({ imagePreset: { id: 'saved', name: '道具六视图' }, title: '人物设定图', image: { prompt: '人物名称：林昭' } }), 'image:prop', '创建分类快照优先')
  assert.equal(category({ imagePreset: { id: 'creatures', name: '生物设计' } }), 'image:preset:creatures')
  assert.equal(category({ title: '图片', mediaDisplayOnly: true, role: 'input', attachments: [{ kind: 'video' }] }), 'video')
})

test('类别网格容纳长图和密集接口，分组完整、折叠空间保留', () => {
  const nodes = Array.from({ length: 36 }, (_, i) => node(String(i), { title: `人物 ${i}`, role: i % 6 ? 'image' : 'video', height: [134, 450, 236][i % 3], inputPorts: [{ id: 'in', side: 'top', offset: -20 }], outputPorts: [{ id: 'out', side: 'bottom', offset: 260 }] }))
  const groups = freeze([group('人物组', ['1', '2', '3'], true), group('手动混合组', ['7', '12'])])
  const original = structuredClone(groups)
  const result = layoutWorkflowByCategory(nodes, nodes, groups)
  const placed = applyNodePositions(nodes, result.positions)
  separated(placed); groupSeparation(groups, placed)
  assert.deepEqual(groups, original)
  assert.deepEqual(layoutWorkflowByCategory(placed, placed, groups).positions, result.positions)
  assert.deepEqual(layoutWorkflowByCategory(nodes, nodes, groups.map(g => ({ ...g, collapsed: false }))).positions, result.positions)
})

test('较高流程旁的短流程下方可放独立素材，避免整排高度留下空白', () => {
  const branches = Array.from({ length: 6 }, (_, i) => node(`branch-${i}`, { height: 380 }))
  const chain = ['short-a', 'short-b', 'short-c'].map(id => node(id))
  const loose = Array.from({ length: 12 }, (_, i) => node(`loose-${i}`))
  const nodes = [node('root'), ...branches, ...chain, ...loose]
  const edges = [...branches.map(n => edge('root', n.id)), edge('short-a', 'short-b'), edge('short-b', 'short-c')]
  const placed = arranged(nodes, edges)
  const tall = bounds(placed.filter(n => n.id === 'root' || n.id.startsWith('branch-')))
  const short = bounds(placed.filter(n => n.id.startsWith('short-')))
  assert.ok(placed.some(n => n.id.startsWith('loose-') && n.x >= tall.right && n.y > short.bottom && n.y + n.height < tall.bottom), '短流程下方应利用空余空间，而非把全部素材推到高流程底部')
  separated(placed)
})

test('整理按共享下游调整分支顺序，消除创建顺序带来的可避免交叉', () => {
  // 固定 a,b,c 的旧排法会让 a→y 与 b→x 交叉；b,a,c 可无交叉地连接两个汇合点。
  const nodes = ['a', 'b', 'c', 'x', 'y', 'merge'].map(id => node(id))
  const edges = [edge('a', 'x'), edge('a', 'y'), edge('b', 'x'), edge('c', 'y'), edge('x', 'merge'), edge('y', 'merge')]
  const placed = arranged(nodes, edges)
  assert.equal(crossings(placed, edges), 0)
  const byId = new Map(placed.map(n => [n.id, n]))
  for (const e of edges) assert.ok(byId.get(e.from).x + byId.get(e.from).width < byId.get(e.to).x)
  separated(placed)
})

test('24张独立图片整理成紧凑多列，长宽图与标题不会互相覆盖', () => {
  const nodes = Array.from({ length: 24 }, (_, i) => node(`image-${i}`, { height: [134, 236, 354, 420][i % 4], x: i % 3 * 30, y: i * 11 }))
  const placed = arranged(nodes, [])
  const area = bounds(placed), ratio = (area.right - area.left) / (area.bottom - area.top)
  assert.ok(new Set(placed.map(n => n.x)).size >= 3, 'independent cards should no longer form one vertical column')
  assert.ok(ratio >= 0.5 && ratio <= 3.5, `independent card board should remain compact, got aspect ${ratio}`)
  separated(placed)
  assert.deepEqual(layoutWorkflow(placed, []).positions, layoutWorkflow(nodes, []).positions)
})

test('多个独立子流程整块分区排布，不互相穿插或挤压卡片', () => {
  const nodes = [], edges = [], components = []
  for (let i = 0; i < 8; i++) {
    const ids = [`reference-${i}`, `result-${i}`]; components.push(ids)
    nodes.push(node(ids[0], { height: 134 + i * 9 }), node(ids[1], { height: i % 2 ? 300 : 134 }))
    edges.push(edge(...ids))
  }
  const placed = arranged(nodes, edges)
  const regions = components.map(ids => bounds(placed.filter(n => ids.includes(n.id))))
  for (let i = 0; i < regions.length; i++) for (let j = i + 1; j < regions.length; j++) assert.ok(!intersects(regions[i], regions[j]), `subflows ${i}/${j} interleave`)
  separated(placed)
})

test('混合高宽卡片、卡片外接口和跨层引用仍有间距，重复整理稳定', () => {
  const nodes = [node('a', { height: 640, outputPorts: [{ id: 'below', side: 'left', offset: 730 }] }), node('b', { width: 360, height: 110, inputPorts: [{ id: 'before', side: 'top', offset: -90 }] }), node('c', { height: 420 }), node('d'), node('e', { height: 56 }), node('f')]
  const edges = [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd'), edge('a', 'd'), edge('d', 'e'), edge('e', 'f', { kind: 'version' })]
  const placed = arranged(nodes, edges)
  separated(placed)
  assert.deepEqual(layoutWorkflow(placed, edges).positions, layoutWorkflow(nodes, edges).positions)
  assert.deepEqual(layoutWorkflow(nodes, [...edges, edge('a', 'b', { fromPort: 'another' }), edge('missing', 'd')]).positions, layoutWorkflow(nodes, edges).positions)
})

test('分组按完整边框占位，组框与外部任务及其他组互不重叠', () => {
  const nodes = [node('a1'), node('b1'), node('outside'), node('a2', { height: 400 }), node('b2'), node('a3'), node('independent')]
  const edges = [edge('a1', 'a2'), edge('a2', 'a3'), edge('b1', 'b2'), edge('a1', 'b1'), edge('a3', 'outside'), edge('b2', 'outside')]
  const groups = [group('scene', ['a1', 'a2', 'a3']), group('character', ['b1', 'b2'])]
  const placed = arranged(nodes, edges, groups)
  separated(placed); groupSeparation(groups, placed)
  assert.deepEqual(layoutWorkflow(placed, edges, groups).positions, layoutWorkflow(nodes, edges, groups).positions)
})

test('折叠分组整理保留展开空间，展开后不会盖住其他任务', () => {
  const nodes = [node('portrait', { height: 500 }), node('scene'), node('video'), node('other'), node('other-child')]
  const edges = [edge('portrait', 'scene'), edge('scene', 'video'), edge('other', 'other-child')]
  const expanded = [group('generation', ['portrait', 'scene']), group('other-group', ['other', 'other-child'])]
  const collapsed = expanded.map(g => ({ ...g, collapsed: true }))
  const placed = arranged(nodes, edges, collapsed)
  groupSeparation(collapsed, placed); groupSeparation(expanded, placed); separated(placed)
  assert.deepEqual(layoutWorkflow(placed, edges, collapsed).positions, layoutWorkflow(placed, edges, expanded).positions)
})

test('跨组往返依赖仍是合法DAG，组级收缩产生的假环不会阻止整理', () => {
  const nodes = [node('a1'), node('outside'), node('a2'), node('unused')]
  const edges = [edge('a1', 'outside'), edge('outside', 'a2')]
  const groups = [group('same-group', ['a1', 'a2'])]
  const placed = arranged(nodes, edges, groups)
  separated(placed); groupSeparation(groups, placed)
  assert.deepEqual(layoutWorkflow(placed, edges, groups).positions, layoutWorkflow(nodes, edges, groups).positions)
  assert.deepEqual(layoutWorkflow(nodes, [...edges, edge('a2', 'a1')], groups), { positions: new Map(), cycle: true })
})

test('整理仅生成坐标，不修改模型、提示词、资产、历史、连线或分组', () => {
  const nodes = freeze([node('a', { model: 'original-model', input: 'original prompt', attachments: [{ assetId: 'asset-a' }], imageHistory: [{ id: 'v1', attachment: { assetId: 'asset-a' } }] }), node('b', { video: { durationSec: 15 } })])
  const edges = freeze([edge('a', 'b', { fromSide: 'left', toSide: 'right' })]), groups = freeze([group('g', ['a'])])
  const before = structuredClone({ nodes, edges, groups })
  const placed = arranged(nodes, edges, groups)
  for (let i = 0; i < nodes.length; i++) {
    const { x, y, ...properties } = placed[i]
    assert.deepEqual(properties, (({ x: _x, y: _y, ...rest }) => rest)(before.nodes[i]))
    assert.equal(placed[i].attachments, nodes[i].attachments)
    assert.equal(placed[i].imageHistory, nodes[i].imageHistory)
    assert.ok(Number.isFinite(x) && Number.isFinite(y))
  }
  assert.deepEqual({ nodes, edges, groups }, before)
  assert.deepEqual(layoutWorkflow([], [], []), { positions: new Map(), cycle: false })
})

test('千节点长链与大批独立素材可整理，不递归溢出且耗时有界', () => {
  const nodes = Array.from({ length: 2000 }, (_, i) => node(`n-${i}`))
  const edges = nodes.slice(1).map((n, i) => edge(nodes[i].id, n.id))
  const started = performance.now()
  const chain = layoutWorkflow(nodes, edges), cards = layoutWorkflow(nodes, [])
  assert.equal(chain.cycle, false); assert.equal(cards.cycle, false)
  assert.equal(chain.positions.size, nodes.length); assert.equal(cards.positions.size, nodes.length)
  for (const positions of [chain.positions, cards.positions]) for (const p of positions.values()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y))
  assert.equal(new Set([...chain.positions.values()].map(p => p.y)).size, 1)
  assert.ok(performance.now() - started < 3000, '2000-node chain plus detached material board should finish within 3 seconds')
})
