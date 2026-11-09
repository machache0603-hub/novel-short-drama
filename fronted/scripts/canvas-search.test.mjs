import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src/pages/storyboard-flow/logic')
const require = createRequire(import.meta.url), cache = new Map()
let workflowReads = [], outputReads = []
let readWorkflow = async () => { throw new Error('Unexpected workflow read') }
let readOutputs = async () => { throw new Error('Unexpected output read') }
function load(path) {
  if (cache.has(path)) return cache.get(path).exports
  if (path.endsWith('.json')) return JSON.parse(readFileSync(path, 'utf8'))
  const module = { exports: {} }; cache.set(path, module)
  const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const localRequire = name => {
    if (name.endsWith('/api/workflow')) return {
      getWorkflow: (...args) => { workflowReads.push(args); return readWorkflow(...args) },
      fetchRunOutputs: (...args) => { outputReads.push(args); return readOutputs(...args) },
    }
    if (name.endsWith('/api/asset')) return { assetRawUrl: id => '/asset/' + id, assetPreviewUrl: id => '/asset/' + id + '/preview' }
    if (!name.startsWith('.')) return require(name)
    const base = resolve(dirname(path), name)
    return load([base, base + '.ts'].find(existsSync))
  }
  new Function('require', 'module', 'exports', js)(localRequire, module, module.exports)
  return module.exports
}
const { buildCanvasSearchIndex, searchCanvas } = load(resolve(root, 'canvasSearch.ts'))
const { loadCanvasSearchIndex } = load(resolve(root, 'canvasSearchDetails.ts'))
const { createCanvasSearchSource } = load(resolve(root, 'canvasSearchSource.ts'))
const node = (id, role = 'image', extra = {}) => ({ id, role, title: id, icon: 'image', io: false, x: 0, y: 0, model: '', instructions: '', instr: '', input: '', reads: [], writes: [], ...extra })
const index = (nodes, edges = [], runStates = {}) => {
  const upstream = new Map()
  for (const edge of edges) {
    if (edge.kind === 'version') continue
    const ids = upstream.get(edge.to) ?? []
    ids.push(edge.from); upstream.set(edge.to, ids)
  }
  return buildCanvasSearchIndex(nodes, new Map(nodes.map(n => [n.id, n])), upstream, runStates)
}
const ids = (items, query) => searchCanvas(items, query).map(item => item.id)
const image = (assetId, name) => ({ assetId, name, kind: 'img', mime: 'image/png' })
function freeze(value) { if (value && typeof value === 'object') { Object.freeze(value); for (const child of Object.values(value)) freeze(child) } return value }
function loadIndex(nodes, upstream, states = {}, runId = 'run-current', workflowId = 'canvas-current') {
  return loadCanvasSearchIndex(workflowId, nodes, new Map(nodes.map(item => [item.id, item])), new Map(upstream), states, runId)
}
const state = (output, extra = {}) => ({ status: 'done', output, tokens: 0, durationMs: 0, ...extra })
function resetReads() { workflowReads = []; outputReads = [] }

test('进度、排队、费用和位置变化保留同一搜索索引及完整正文缓存身份', () => {
  const select = createCanvasSearchSource()
  const nodes = freeze([node('source', 'work'), node('target', 'video'), node('image', 'image', { image: { prompt: '营地全景' } })])
  const upstream = new Map([['target', ['source']]])
  const states = freeze({ source: state('摘要', { outputTruncated: true, generationId: 'g1' }), target: state('', { status: 'running' }) })
  const first = select('wf', nodes, upstream, states, 'run')
  for (let i = 0; i < 60; i++) {
    const moved = nodes.map(n => ({ ...n, x: i, y: i, imageGeneration: { id: 'img1', status: 'running', progress: i } }))
    const progress = { ...states, target: { ...states.target, status: i === 59 ? 'done' : 'running', durationMs: i * 1000, videoProgress: { progress: i }, queue: { position: i }, usage: { actualCost: '0.3' } } }
    assert.equal(select('wf', moved, new Map([['target', ['source']]]), progress, 'run'), first)
  }
})

test('正文、名称、指令、引用及结果版本变更必须更新搜索，不能复用旧正文', () => {
  const attachment = image('asset-1', '营地')
  const original = freeze([node('source', 'image', { attachments: [attachment], imageCurrentId: 'img1', imageHistory: [{ id: 'img1', attachment }] }),
    node('target', 'video', { videoInputOverride: '营地全景', image: { prompt: '图片正文', references: [attachment] }, resultHistory: [{ id: 'r1', runId: 'run', state: state('结果') }] })])
  const changes = [
    { title: '新标题' }, { role: 'work' }, { input: '新正文' }, { instr: '旧正文更新' }, { instructions: '新指令' }, { videoInputOverride: '' },
    { resultCurrentId: 'r1' }, { imageCurrentId: 'img2' }, { mediaDisplayOnly: true },
    { image: { ...original[1].image, prompt: '新图片正文' } }, { image: { ...original[1].image, references: [{ ...attachment, name: '新参考名' }] } },
    { attachments: [{ ...attachment, assetId: 'new' }] }, { imageHistory: [{ id: 'img2', attachment }] },
    { resultHistory: [{ id: 'r1', runId: 'run', state: state('新结果') }] },
    { resultHistory: [{ id: 'r1', runId: 'run', editBase: '', state: state('结果') }] },
  ]
  for (const change of changes) {
    const select = createCanvasSearchSource(), first = select('wf', original, new Map(), {}, 'run')
    assert.notEqual(select('wf', [original[0], { ...original[1], ...change }], new Map(), {}, 'run'), first, JSON.stringify(change))
  }
})

test('全文输出与读取身份变化、连线、增删重排及跨画布独立失效', () => {
  const nodes = [node('source', 'work'), node('target', 'video')], upstream = new Map([['target', ['source']]])
  const states = { source: state('摘要', { outputTruncated: true, generationId: 'g1', outputAssetId: 'asset' }) }
  const changes = [
    ['other', nodes, upstream, states, 'run'], ['wf', nodes, upstream, states, 'other-run'],
    ['wf', nodes, new Map(), states, 'run'], ['wf', [...nodes].reverse(), upstream, states, 'run'],
    ['wf', nodes.slice(0, 1), upstream, states, 'run'], ['wf', [...nodes, node('new')], upstream, states, 'run'],
    ...[{ output: '摘要 完整正文' }, { outputTruncated: false }, { generationId: 'g2' }, { outputAssetId: 'new' }].map(patch => ['wf', nodes, upstream, { source: { ...states.source, ...patch } }, 'run']),
  ]
  for (const args of changes) {
    const select = createCanvasSearchSource(), first = select('wf', nodes, upstream, states, 'run')
    assert.notEqual(select(...args), first)
  }
  const select = createCanvasSearchSource(), first = select('wf', nodes, upstream, states, 'run')
  assert.equal(select('wf', structuredClone(nodes), structuredClone(upstream), structuredClone(states), 'run'), first)
  assert.notEqual(createCanvasSearchSource()('wf', nodes, upstream, states, 'run'), first)
})

test('名称与完整提示词搜索不受卡片摘要长度限制，所有命中保持节点顺序', () => {
  const nodes = [
    node('name', 'image', { title: '场景 青阳镇' }),
    node('image', 'image', { image: { prompt: '长提示词。'.repeat(600) + '青阳镇旧药铺，夜景。' } }),
    node('video', 'video', { videoInputOverride: '镜头转向青阳镇街道' }),
    node('text', 'work', { input: '写一段青阳镇对白' }),
  ]
  const results = searchCanvas(index(nodes), '青阳镇')
  assert.deepEqual(results.map(item => item.id), ['name', 'image', 'video', 'text'])
  assert.equal(results[0].matchedField, '名称')
  assert.equal(results[1].matchedField, '提示词')
  assert.ok(results[1].excerpt.includes('青阳镇旧药铺'))
  assert.ok(results.every(item => item.excerpt.length <= 92))
})

test('不同任务使用当前有效输入，主动清空不回落旧提示词', () => {
  const nodes = [
    node('source', 'work'),
    node('image-empty', 'image', { input: 'obsolete image', image: { prompt: '' } }),
    node('image-follow', 'image', { input: 'unused local' }),
    node('video-empty', 'video', { input: 'obsolete video', videoInputOverride: '' }),
    node('video-follow', 'video'),
    node('video-own', 'video', { videoInputOverride: 'local override' }),
    node('legacy', 'work', { instr: 'legacy body' }),
    node('new', 'work', { input: 'current body', instr: 'obsolete instr' }),
    node('output', 'output'),
  ]
  const edges = nodes.slice(1, 6).map(n => ({ from: 'source', to: n.id })).concat({ from: 'source', to: 'output' })
  const entries = index(nodes, edges, { source: { status: 'done', output: 'full upstream content'.repeat(100) + ' upstream tail' } })
  assert.deepEqual(ids(entries, 'upstream tail'), ['image-follow', 'video-follow', 'output'])
  assert.deepEqual(ids(entries, 'local override'), ['video-own'])
  assert.deepEqual(ids(entries, 'legacy body'), ['legacy'])
  assert.deepEqual(ids(entries, 'current body'), ['new'])
  assert.deepEqual(ids(entries, 'obsolete'), [])
  assert.deepEqual(ids(entries, 'unused local'), [])
})

test('按可见引用名搜索，单图任务改名即时生效，内部 ID 与旧名不命中', () => {
  const source = node('secret-node-id', 'image', { title: '人物 沈觅', attachments: [image('secret-current-asset', '旧图.png')], imageHistory: [{ id: 'current', attachment: image('secret-current-asset', '旧图.png') }, { id: 'old', attachment: image('secret-old-asset', '旧版.png') }], imageCurrentId: 'current' })
  const target = node('target', 'image', { image: { prompt: '{{图片:secret-node-id:旧图.png}}，参考{{参考图:secret-old-asset}}，搭配{{参考图:secret-own-asset}}', references: [image('secret-own-asset', '红木桌.png')] } })
  const entries = index([source, target], [{ from: source.id, to: target.id }])
  assert.deepEqual(ids(entries, '沈觅'), [source.id, target.id])
  assert.deepEqual(ids(entries, '红木桌'), [target.id])
  assert.deepEqual(ids(entries, 'secret-'), [])
  assert.deepEqual(ids(entries, '旧图'), [])
  assert.deepEqual(ids(entries, '旧版'), [])
  const renamed = index([{ ...source, title: '人物 柳玉柔' }, target], [{ from: source.id, to: target.id }])
  assert.deepEqual(ids(renamed, '柳玉柔'), [source.id, target.id])
  assert.deepEqual(ids(renamed, '沈觅'), [])
})

test('多图文字来源保留文件名，本地引用优先，任务与角色记号只搜名称', () => {
  const source = node('source', 'work', { title: '对白草稿', attachments: [image('shared', '门窗.png')] })
  const target = node('target', 'video', {
    videoInputOverride: '{{图片:source:门窗.png}} {{参考图:shared}} {{任务:source:旧标题}} {{角色:林天}} {{附件:雨声.wav}} {{参考图:missing-secret}} {{图片:missing-secret}}',
    attachments: [image('shared', '本地快照.png')],
  })
  const entries = index([source, target], [{ from: source.id, to: target.id }])
  for (const text of ['门窗', '本地快照', '对白草稿', '林天', '雨声.wav']) assert.ok(ids(entries, text).includes('target'))
  assert.deepEqual(ids(entries, '旧标题'), [])
  assert.deepEqual(ids(entries, 'missing-secret'), [])
})

test('字面搜索忽略大小写及多余空白，字段边界与空白查询不误命中', () => {
  const entries = index([node('a', 'image', { title: 'Blue Castle', image: { prompt: '  bright\n\n   SKY [a.*] İABC  ' }, instructions: '只画一个人物' })])
  assert.deepEqual(ids(entries, ' BLUE  castle '), ['a'])
  assert.deepEqual(ids(entries, 'bright\tSky'), ['a'])
  assert.deepEqual(ids(entries, '[a.*]'), ['a'])
  assert.deepEqual(ids(entries, '.*'), ['a'])
  assert.deepEqual(ids(entries, '^bright'), [])
  assert.deepEqual(ids(entries, 'Castle bright'), [])
  assert.deepEqual(ids(entries, '  \n\t '), [])
  assert.equal(searchCanvas(entries, '只画')[0].matchedField, '指令')
  assert.ok(searchCanvas(entries, 'ABC')[0].excerpt.includes('İABC'))
})

test('搜索不读取历史、模型或其它画布，不修改图及执行状态', () => {
  const nodes = freeze([node('current', 'image', { model: 'secret-model', image: { prompt: '当前场景' }, imageHistory: [{ prompt: '旧历史专用词', attachment: image('a', 'a.png') }], resultHistory: [{ state: { output: '旧结果专用词' } }] })])
  const states = freeze({ current: { status: 'done', output: '结果专用词', error: '错误专用词' } })
  const before = structuredClone({ nodes, states })
  const entries = index(nodes, [], states)
  for (const term of ['旧历史', '旧结果', '结果专用词', '错误专用词', 'secret-model']) assert.deepEqual(ids(entries, term), [])
  assert.deepEqual(ids(entries, '当前场景'), ['current'])
  assert.deepEqual(ids(index([node('other', 'work', { input: '另一个画布' })]), '当前场景'), [])
  assert.deepEqual({ nodes, states }, before)
})

test('超过50个匹配仍返回所有任务供全画布高亮，重复搜索结果稳定', () => {
  const entries = index(Array.from({ length: 300 }, (_, i) => node('n' + i, 'image', { image: { prompt: '共享场景 ' + i } })))
  assert.equal(searchCanvas(entries, '共享场景').length, 300)
  assert.deepEqual(searchCanvas(entries, '共享场景'), searchCanvas(entries, '共享场景'))
})

test('仅跟随摘要的任务需要读取全文，空覆盖、本地文字和完整内容无需网络', async () => {
  resetReads()
  const source = node('source', 'work')
  const nodes = [source, node('img-follow'), node('vid-follow', 'video'), node('output', 'output'), node('image-empty', 'image', { image: { prompt: '' } }), node('video-empty', 'video', { videoInputOverride: '' }), node('local', 'work', { input: '本地正文' })]
  const upstream = nodes.slice(1).map(n => [n.id, ['source']])
  const states = { source: state('摘要', { outputTruncated: true }) }
  const entries = buildCanvasSearchIndex(nodes, new Map(nodes.map(n => [n.id, n])), new Map(upstream), states)
  assert.deepEqual(entries.filter(item => item.needsDetails).map(item => item.id), ['img-follow', 'vid-follow', 'output'])
  const independent = nodes.filter(n => ['source', 'image-empty', 'video-empty', 'local'].includes(n.id))
  const complete = await loadIndex(independent, upstream, states)
  assert.ok(complete.every(item => !item.needsDetails))
  assert.deepEqual(workflowReads, []); assert.deepEqual(outputReads, [])
})

test('全文读取聚合共享上游并保留本地草稿，搜索到摘要后的完整内容', async () => {
  resetReads()
  const nodes = freeze([node('source', 'work'), node('img'), node('video', 'video'), node('local', 'image', { title: '未保存标题', image: { prompt: '未保存提示词' } })])
  const states = freeze({ source: state('摘要', { generationId: 'gen-1', outputTruncated: true }) })
  const before = structuredClone({ nodes, states })
  readOutputs = async () => ({ source: state('摘要 后面的完整青阳镇', { generationId: 'gen-1' }) })
  const result = await loadIndex(nodes, [['img', ['source']], ['video', ['source']]], states)
  assert.deepEqual(ids(result, '完整青阳镇'), ['img', 'video'])
  assert.deepEqual(ids(result, '未保存提示词'), ['local'])
  assert.deepEqual(outputReads, [['canvas-current', 'run-current', ['source']]])
  assert.deepEqual(workflowReads, [])
  assert.deepEqual({ nodes, states }, before)
})

test('选中历史只补当前同ID版本，忽略服务端新选择和覆盖本地草稿的字段', async () => {
  resetReads()
  const selected = { id: 'old', runId: 'old-run', createdAt: '', state: state('旧版本摘要', { generationId: 'old-gen', outputTruncated: true }) }
  const nodes = freeze([node('source', 'work', { resultCurrentId: 'old', resultHistory: [selected] }), node('target', 'video', { title: '本地标题' }), node('draft', 'image', { image: { prompt: '本地草稿' } })])
  const states = freeze({ source: state('最新运行不应使用', { generationId: 'new-gen', outputTruncated: true }) })
  const before = structuredClone({ nodes, states })
  readWorkflow = async () => ({ workflow: { nodes: [{ ...nodes[0], resultCurrentId: 'new', resultHistory: [{ ...selected, state: state('旧版本摘要 完整旧画面', { generationId: 'old-gen' }) }, { id: 'new', runId: 'new-run', state: state('错误新画面') }] }, { ...nodes[1], title: '远程标题', videoInputOverride: '远程正文' }, { ...nodes[2], image: { prompt: '远程草稿' } }] } })
  const result = await loadIndex(nodes, [['target', ['source']]], states)
  assert.deepEqual(ids(result, '完整旧画面'), ['target'])
  for (const text of ['错误新画面', '最新运行', '远程正文', '远程草稿', '远程标题']) assert.deepEqual(ids(result, text), [])
  assert.deepEqual(ids(result, '本地草稿'), ['draft'])
  assert.deepEqual(ids(result, '本地标题'), ['target'])
  assert.deepEqual(workflowReads, [['canvas-current', true]]); assert.deepEqual(outputReads, [])
  assert.deepEqual({ nodes, states }, before)
})

test('跨节点采用的同版本按原owner补齐，多个请求合并读取历史', async () => {
  resetReads()
  const selected = { id: 'adopted', runId: 'run-old', createdAt: '', state: state('来源摘要', { generationId: 'gen-old', outputTruncated: true }) }
  const nodes = [node('owner', 'work', { resultHistory: [selected] }), node('source', 'work', { resultCurrentId: 'adopted' }), node('target', 'video')]
  let resolveWorkflow
  readWorkflow = () => new Promise(resolve => { resolveWorkflow = resolve })
  const first = loadIndex(nodes, [['target', ['source']]])
  const second = loadIndex(nodes, [['target', ['source']]])
  assert.equal(workflowReads.length, 1)
  resolveWorkflow({ workflow: { nodes: [{ ...nodes[0], resultHistory: [{ ...selected, state: state('来源摘要 跨块完整正文', { generationId: 'gen-old' }) }] }] } })
  const [a, b] = await Promise.all([first, second])
  assert.deepEqual(ids(a, '跨块完整正文'), ['target']); assert.deepEqual(a, b)
})

test('全文仍缺失、版本不一致、已编辑内容不得伪装为完整搜索结果', async () => {
  const nodes = [node('source', 'work'), node('target', 'video')]
  const states = { source: state('摘要', { generationId: 'wanted', outputTruncated: true }) }
  for (const response of [{}, { source: state('摘要', { generationId: 'wanted', outputTruncated: true }) }, { source: state('摘要 完整', { generationId: 'other' }) }, { source: state('别的正文', { generationId: 'wanted' }) }]) {
    readOutputs = async () => response
    await assert.rejects(loadIndex(nodes, [['target', ['source']]], states), /完整提示词|内容已变化/)
  }
  const history = { id: 'wanted', runId: 'run-1', createdAt: '', state: states.source }
  const withHistory = [{ ...nodes[0], resultCurrentId: 'wanted', resultHistory: [history] }, nodes[1]]
  readWorkflow = async () => ({ workflow: { nodes: [{ ...withHistory[0], resultHistory: [{ ...history, id: 'replacement', state: state('摘要 完整', { generationId: 'wanted' }) }] }] } })
  await assert.rejects(loadIndex(withHistory, [['target', ['source']]]), /当前采用版本/)
  readWorkflow = async () => ({ workflow: { nodes: [{ ...withHistory[0], resultHistory: [{ ...history, state: state('摘要 完整', { generationId: 'wanted' }) }] }] } })
  await assert.rejects(loadIndex([{ ...withHistory[0], resultHistory: [{ ...history, editBase: '原始内容' }] }, nodes[1]], [['target', ['source']]]), /内容已变化/)
})
