import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url), cache = new Map(), calls = []
let requestReply = () => Promise.resolve([])
function load(file) {
  if (file.endsWith('.json')) return { __esModule: true, default: JSON.parse(readFileSync(file, 'utf8')) }
  if (cache.has(file)) return cache.get(file)
  const exports = {}; cache.set(file, exports)
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('exports', 'require', js)(exports, name => name === './http' && file === resolve(root, 'src/api/workflow.ts')
    ? { request: (path, options) => { calls.push({ path, options }); return requestReply(path, options) } }
    : name.endsWith('/api/asset') ? { assetRawUrl: id => '/asset/' + id, assetPreviewUrl: id => '/asset/' + id + '/preview' }
    : name.startsWith('.') ? load([resolve(dirname(file), name), resolve(dirname(file), name) + '.ts'].find(existsSync)) : require(name))
  return exports
}
const input = load(resolve(root, 'src/pages/storyboard-flow/logic/independentImageInput.ts'))
const { createImageSubmissionJournal, createVideoSubmissionJournal } = load(resolve(root, 'src/pages/storyboard-flow/logic/videoSubmissionJournal.ts'))
const { createImageStateReader } = load(resolve(root, 'src/pages/storyboard-flow/logic/imageStateReader.ts'))
const api = load(resolve(root, 'src/api/workflow.ts'))
const attachment = (assetId, name = '同名.png') => ({ assetId, name, kind: 'img', mime: 'image/png' })
const node = (id, extra = {}) => ({ id, title: id, x: 0, y: 0, icon: '', io: true, role: 'image', model: 'route-image:gpt-image-2', input: '', instr: '', instructions: '', reads: [], writes: [], taskRevision: 'base_' + id, image: { prompt: '画一张图' }, ...extra })
function storage() {
  const data = new Map()
  return { get length() { return data.size }, key: i => [...data.keys()][i] ?? null, getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key), data }
}

test('600 unrelated broken tasks, cycles and upstream history never enter the image payload', () => {
  const nodes = [node('target'), node('source', { imageCurrentId: 'v1', attachments: [attachment('a')], imageHistory: [{ id: 'v1', source: 'upload', createdAt: '', attachment: attachment('a') }] }),
    node('history', { role: 'work', input: '来源的上游' }),
    ...Array.from({ length: 600 }, (_, i) => node('other_' + i, { model: '', imageCurrentId: 'missing' }))]
  const edges = [{ from: 'source', to: 'target' }, { from: 'history', to: 'source' }, { from: 'other_1', to: 'other_2' }, { from: 'other_2', to: 'other_1' }, { from: 'source', to: 'target', kind: 'version' }]
  const scope = input.independentImageInput('target', nodes, edges)
  assert.deepEqual(scope.sources.map(x => x.id), ['source'])
  assert.deepEqual(scope.edges.map(x => x.from), ['source'])
  const body = input.imageSubmissionRequest('request_123', scope)
  assert.equal(body.node.id, 'target'); assert.equal(body.baseRevision, 'base_target')
  assert.deepEqual(body.inputs.map(x => x.node.id), ['source'])
  assert.ok(JSON.stringify(body).length < 2000)
})

test('input order follows edge order and same names stay distinct by asset identity', () => {
  const nodes = [node('target'), node('a', { attachments: [attachment('asset_a')] }), node('b', { attachments: [attachment('asset_b')] })]
  const scope = input.independentImageInput('target', nodes, [{ from: 'b', to: 'target' }, { from: 'a', to: 'target' }])
  const body = input.imageSubmissionRequest('request_123', scope)
  assert.deepEqual(body.edges.map(x => x.from), ['b', 'a'])
  assert.deepEqual(body.inputs.map(x => x.node.attachments[0].assetId), ['asset_b', 'asset_a'])
})

test('drafts never carry generation state, generated history or snapshots', () => {
  const draft = input.imageTaskDraft(node('target', {
    imageGeneration: { id: 'img_forged', status: 'succeeded' }, resultHistory: [{ id: 'r' }],
    imageHistory: [{ id: 'gen', source: 'generated', createdAt: '', prompt: '旧提示', attachment: attachment('g') }, { id: 'up', source: 'upload', createdAt: 't', prompt: '不应携带', attachment: attachment('u') }],
  }))
  assert.equal(draft.imageGeneration, undefined); assert.equal(draft.resultHistory, undefined)
  assert.deepEqual(draft.imageHistory, [{ id: 'up', source: 'upload', createdAt: 't', attachment: attachment('u') }])
})

test('deleted or retyped target produces no request', () => {
  assert.equal(input.independentImageInput('gone', [node('target')], []).node, undefined)
  assert.equal(input.independentImageInput('target', [node('target', { role: 'video' })], []).node, undefined)
  assert.throws(() => input.imageSubmissionRequest('request_123', { sources: [], edges: [] }))
})

test('image submission journal is isolated from video and between users, canvases and nodes', () => {
  const store = storage()
  const image = createImageSubmissionJournal(1, store), video = createVideoSubmissionJournal(1, store), other = createImageSubmissionJournal(2, store)
  image.begin('wf', 'node', 'image_submission_1')
  assert.equal(video.read('wf', 'node'), undefined)
  assert.equal(other.read('wf', 'node'), undefined)
  assert.equal(image.read('wf2', 'node'), undefined)
  assert.equal(image.read('wf', 'node').submissionId, 'image_submission_1')
  // 同一节点已有未决编号时不生成新编号。
  assert.equal(image.begin('wf', 'node', 'image_submission_2').submissionId, 'image_submission_1')
  assert.deepEqual(video.list('wf'), [])
  image.clear('wf', 'node', 'image_submission_1')
  assert.equal(image.read('wf', 'node'), undefined)
})

test('status reads are batched, deduplicated and bounded without whole-canvas fallback', async () => {
  calls.length = 0
  requestReply = path => Promise.resolve(decodeURIComponent(path.split('nodes=')[1]).split(',').map(nodeId => ({ nodeId })))
  assert.deepEqual(await api.fetchImageStates('wf', []), [])
  assert.equal(calls.length, 0)
  const ids = Array.from({ length: 700 }, (_, i) => 'node_' + i)
  const states = await api.fetchImageStates('wf', [...ids, ...ids])
  assert.equal(states.length, 700)
  assert.ok(calls.length >= 3)
  for (const call of calls) {
    assert.match(call.path, /^\/api\/workflows\/wf\/image-generations\?nodes=/)
    assert.ok(call.path.length <= 6000)
    assert.ok(call.path.split('nodes=')[1].split('%2C').length <= 256)
  }
  calls.length = 0
  const long = Array.from({ length: 40 }, (_, i) => '长编码节点'.repeat(10) + i)
  await api.fetchImageStates('wf', long)
  for (const call of calls) assert.ok(call.path.length <= 6000)
  await assert.rejects(api.fetchImageStates('wf', ['x'.repeat(7000)]))
})

test('status reads use at most four parallel requests and can be cancelled', async () => {
  calls.length = 0
  let active = 0, peak = 0
  requestReply = path => { active++; peak = Math.max(peak, active); return new Promise(resolve => setTimeout(() => { active--; resolve(decodeURIComponent(path.split('nodes=')[1]).split(',').map(nodeId => ({ nodeId }))) }, 5)) }
  await api.fetchImageStates('wf', Array.from({ length: 256 * 7 }, (_, i) => 'n' + i))
  assert.ok(peak <= 4)
  const controller = new AbortController(); controller.abort()
  await assert.rejects(api.fetchImageStates('wf', ['a'], controller.signal))
})

test('state reader merges concurrent node reads into one scoped request and cancels cleanly', async () => {
  const requests = []
  const reader = createImageStateReader((workflowId, ids, signal) => { requests.push({ workflowId, ids: [...ids], signal }); return Promise.resolve(ids.map(nodeId => ({ nodeId, imageGeneration: { id: 'img_' + nodeId, status: 'running' } }))) }, 1)
  const [a, b, again] = await Promise.all([reader.read('wf', 'a'), reader.read('wf', 'b'), reader.read('wf', 'a')])
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].ids, ['a', 'b'])
  assert.equal(a.imageGeneration.id, 'img_a'); assert.equal(b.nodeId, 'b'); assert.equal(again.nodeId, 'a')
  const pending = reader.read('wf', 'c')
  reader.cancel()
  assert.equal(await pending, undefined)
  // 切换画布：旧画布批次立即发出，不与新画布混合。
  const first = reader.read('wf_old', 'x'), second = reader.read('wf_new', 'y')
  await Promise.all([first, second])
  assert.deepEqual(requests.slice(-2).map(x => x.workflowId), ['wf_old', 'wf_new'])
})

test('submission API paths are scoped by node and never use the legacy whole-canvas save', async () => {
  calls.length = 0
  requestReply = () => Promise.resolve({ submissionId: 's', status: 'accepted', generationId: 'img_1' })
  await api.submitNodeImage('wf a', 'node/1', { submissionId: 'request_123', node: node('node/1') })
  await api.getNodeImageSubmission('wf a', 'node/1', 'request_123')
  await api.fetchImageResult('wf a', 'node/1', 'img_1')
  assert.deepEqual(calls.map(x => x.path), [
    '/api/workflows/wf%20a/nodes/node%2F1/image-submissions',
    '/api/workflows/wf%20a/nodes/node%2F1/image-submissions/request_123',
    '/api/workflows/wf%20a/nodes/node%2F1/image-result?generationId=img_1',
  ])
  assert.equal(calls[0].options.method, 'POST')
  assert.ok(calls.every(call => !call.path.endsWith('/wf%20a') && !call.path.includes('generate-image')))
})

test('acknowledged submission adopts the current graph as saved only when nothing else changed', () => {
  const { cleanAfterAcknowledge } = load(resolve(root, 'src/pages/storyboard-flow/logic/nodeSaveRevisions.ts'))
  const target = node('target'), source = node('source'), other = node('other', { role: 'work' })
  const edge = { from: 'source', to: 'target' }, otherEdge = { from: 'other', to: 'x' }, groups = []
  const saved = { name: 'n', nodes: [node('target'), source, other], edges: [otherEdge], groups }
  // 已确认的目标与入边来自本次请求，其他节点与保存基线引用一致。
  assert.equal(cleanAfterAcknowledge({ ...saved, edges: [otherEdge, edge] }, { nodes: [target, source, other], edges: [otherEdge, edge], groups }, [target, source], 'target', [edge]), true)
  // 请求发出后目标又被编辑：不能视为已保存。
  assert.equal(cleanAfterAcknowledge(saved, { nodes: [{ ...target, input: '新' }, source, other], edges: [otherEdge, edge], groups }, [target, source], 'target', [edge]), false)
  // 无关节点有未保存修改：仍需整图保存。
  assert.equal(cleanAfterAcknowledge(saved, { nodes: [target, source, { ...other }], edges: [otherEdge, edge], groups }, [target, source], 'target', [edge]), false)
  // 无关连线变化或节点数量变化：不跳过保存。
  assert.equal(cleanAfterAcknowledge(saved, { nodes: [target, source, other], edges: [{ ...otherEdge }, edge], groups }, [target, source], 'target', [edge]), false)
  assert.equal(cleanAfterAcknowledge(saved, { nodes: [target, source], edges: [edge], groups }, [target, source], 'target', [edge]), false)
  // 目标入边在请求后被改：不跳过保存。
  assert.equal(cleanAfterAcknowledge(saved, { nodes: [target, source, other], edges: [otherEdge, { ...edge }], groups }, [target, source], 'target', [edge]), false)
  assert.equal(cleanAfterAcknowledge(null, { nodes: [], edges: [], groups }, [], 'target', []), false)
})
