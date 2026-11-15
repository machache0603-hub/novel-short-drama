import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url), cache = new Map(), calls = []
let requestReply = () => Promise.resolve({})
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
const input = load(resolve(root, 'src/pages/storyboard-flow/logic/independentVideoInput.ts'))
const revisions = load(resolve(root, 'src/pages/storyboard-flow/logic/nodeSaveRevisions.ts'))
const { createVideoSubmissionJournal, definiteVideoSubmissionRejection, VideoSubmissionPendingError } = load(resolve(root, 'src/pages/storyboard-flow/logic/videoSubmissionJournal.ts'))
const node = (id, extra = {}) => ({ id, title: id, x: 0, y: 0, icon: '', io: false, role: 'video', model: 'managed:test', input: '生成一个视频', instr: '', instructions: '', reads: [], writes: [], taskRevision: 'base_' + id, ...extra })
const model = { ref: 'managed:test', name: '模型', ready: true, protocol: 'seedance-video-tasks' }
const state = output => ({ status: 'done', output, tokens: 0, durationMs: 0 })
const resolveInput = (target, nodes, edges = [], states = {}) => input.independentVideoInput(target, input.createVideoInputIndex(nodes, edges), states)
function storage() {
  const data = new Map()
  return { get length() { return data.size }, key: i => [...data.keys()][i] ?? null, getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key), data }
}

test('600 unrelated incomplete tasks, broken edges and cycles do not enter independent validation or payload', () => {
  const nodes = [node('target'), ...Array.from({ length: 600 }, (_, i) => node('other_' + i, { model: '', input: '' }))]
  const scope = resolveInput('target', nodes, [{ from: 'missing', to: 'other_0' }, { from: 'other_1', to: 'other_2' }, { from: 'other_2', to: 'other_1' }])
  assert.deepEqual(scope.nodes.map(x => x.id), ['target'])
  assert.deepEqual(input.checkIndependentVideo(scope, [model]).issues, [])
  const body = input.videoSubmissionRequest('request_123', scope)
  assert.deepEqual(body.inputs, []); assert.deepEqual(body.edges, [])
  assert.ok(JSON.stringify(body).length < 800)
})

test('reference order follows input edge order and same names never identify assets', () => {
  const image = (id, assetId) => node(id, { role: 'image', attachments: [{ assetId, name: '同名.png', kind: 'img' }] })
  const nodes = [node('target'), image('a', 'asset_a'), image('b', 'asset_b')]
  const scope = resolveInput('target', nodes, [{ from: 'b', to: 'target' }, { from: 'a', to: 'target' }])
  const body = input.videoSubmissionRequest('request_123', scope)
  assert.deepEqual(body.edges.map(x => x.from), ['b', 'a'])
  assert.deepEqual(body.inputs.map(x => x.node.attachments[0].assetId), ['asset_b', 'asset_a'])
})

test('actual input cycles fail while an adopted output terminates dependency traversal', () => {
  const a = node('a', { role: 'input', io: true }), b = node('b', { role: 'input', io: true })
  const edges = [{ from: 'a', to: 'target' }, { from: 'b', to: 'a' }, { from: 'a', to: 'b' }]
  assert.match(resolveInput('target', [node('target'), a, b], edges).issues[0].message, /循环/)
  const selected = { ...a, resultCurrentId: 'selected', resultHistory: [{ id: 'selected', state: state('已生成正文') }] }
  const scope = resolveInput('target', [node('target'), selected, b], edges, { a: state('已生成正文') })
  assert.deepEqual(scope.nodes.map(n => n.id), ['target', 'a'])
  assert.deepEqual(scope.issues, [])
})

test('IO always transmits current drafts and current input edges despite an older completed live state', () => {
  const io = node('io', { role: 'input', io: true, input: '当前透传正文' })
  const scope = resolveInput('target', [node('target'), io], [{ from: 'io', to: 'target' }], { io: state('旧正文') })
  assert.equal(scope.states.io.output, '当前透传正文')
  const source = node('source', { role: 'work', resultHistory: [{ id: 'source_result', state: state('当前采用的来源结果') }] })
  const connected = resolveInput('target', [node('target'), io, source], [{ from: 'io', to: 'target' }, { from: 'source', to: 'io' }], { io: state('旧正文') })
  assert.equal(connected.states.io.output, '当前采用的来源结果')
  assert.deepEqual(input.videoSubmissionRequest('request_123', connected).inputs.find(value => value.node.id === 'io').incoming, [{ from: 'source', to: 'io' }])
})

test('automatic output references include their authoritative owner without traversing its historical input graph', () => {
  const owner = node('owner', { role: 'work', resultHistory: [{ id: 'result', state: state('原生成结果') }] })
  const output = node('output', { role: 'output', io: true, autoOutputFor: 'owner' })
  const scope = resolveInput('target', [node('target'), output, owner], [{ from: 'output', to: 'target' }, { from: 'irrelevant', to: 'owner' }])
  assert.deepEqual(scope.nodes.map(value => value.id), ['target', 'output', 'owner'])
  assert.equal(scope.states.output.output, '原生成结果')
  assert.deepEqual(scope.issues, [])
})

test('explicit video body bypasses unfinished text dependency while keeping reference images', () => {
  const nodes = [node('target', { videoInputOverride: '本地正文' }), node('text', { role: 'work' }), node('image', { role: 'image', attachments: [{ assetId: 'asset', kind: 'img', name: '图片.png' }] })]
  const scope = resolveInput('target', nodes, [{ from: 'text', to: 'target' }, { from: 'image', to: 'target' }])
  assert.deepEqual(scope.issues, [])
  assert.equal(scope.nodes.length, 3)
  assert.deepEqual(input.checkIndependentVideo(scope, [model]).issues, [])
})

test('input drafts cannot submit generated histories, diagnostics or forged task state', () => {
  const source = node('text', { role: 'work', resultCurrentId: 'result', resultHistory: [{ id: 'result', state: state('正文') }], imageGeneration: { id: 'forged', status: 'succeeded' }, imageHistory: [{ id: 'forged' }] })
  const body = input.videoSubmissionRequest('request_123', resolveInput('target', [node('target'), source], [{ from: 'text', to: 'target' }]))
  assert.equal(body.inputs[0].node.resultCurrentId, 'result')
  assert.equal('resultHistory' in body.inputs[0].node, false)
  assert.equal('imageGeneration' in body.inputs[0].node, false)
  assert.equal('imageHistory' in body.inputs[0].node, false)
  assert.equal(body.baseRevision, 'base_target')
})

test('only traversed IO inputs carry complete incoming edges; adopted result owner keeps its old graph', () => {
  const owner = node('owner', { role: 'work', resultHistory: [{ id: 'result', state: state('原结果') }] })
  const io = node('io', { io: true, role: 'input' }), selected = node('selected', { role: 'work', resultCurrentId: 'result' })
  const scope = resolveInput('target', [node('target'), io, selected, owner], [{ from: 'io', to: 'target' }, { from: 'selected', to: 'io' }, { from: 'irrelevant', to: 'owner' }])
  const body = input.videoSubmissionRequest('request_123', scope)
  assert.deepEqual(body.edges, [{ from: 'io', to: 'target' }])
  assert.deepEqual(body.inputs.find(x => x.node.id === 'io').incoming, [{ from: 'selected', to: 'io' }])
  assert.equal(body.inputs.find(x => x.node.id === 'owner').incoming, undefined)
})

test('explicit unconnected image references remain valid and are appended after direct references by asset identity', () => {
  const source = node('image', { role: 'image', attachments: [{ assetId: 'outside', kind: 'img', name: '同名.png' }] })
  const unrelated = node('unused', { role: 'work', input: '' })
  const target = node('target', { input: '使用 {{图片:image:图片标题}}，{{参考图:outside}}', attachments: [{ assetId: 'own', kind: 'img', name: '同名.png' }] })
  const scope = resolveInput('target', [target, source, unrelated])
  assert.deepEqual(scope.nodes.map(node => node.id), ['target', 'image'])
  assert.deepEqual(input.independentVideoReferences(scope).map(ref => ref.assetId), ['own', 'outside'])
  assert.deepEqual(input.checkIndependentVideo(scope, [model]).issues, [])
  assert.deepEqual(input.videoSubmissionRequest('request_123', scope).edges, [], 'image references must not create new graph edges')
  const hidden = resolveInput('target', [{ ...target, input: '视频正文', instructions: '{{图片:image:图片标题}}' }, source])
  assert.deepEqual(hidden.nodes.map(node => node.id), ['target', 'image'])
})

test('dependency patch count is bounded at 256 including the target', () => {
  const nodes = [node('target'), ...Array.from({ length: 256 }, (_, i) => node('io_' + i, { io: true, role: 'input' }))]
  const edges = nodes.slice(1).map((node, i) => ({ from: node.id, to: i ? 'io_' + (i - 1) : 'target' }))
  assert.match(resolveInput('target', nodes, edges).issues.at(-1).message, /输入过多/)
})

test('missing current target and actual missing source return scoped errors', () => {
  assert.match(resolveInput('removed', [node('target')]).issues[0].message, /删除/)
  assert.match(resolveInput('target', [node('target')], [{ from: 'removed', to: 'target' }]).issues[0].message, /删除/)
})

test('only the chosen model and parameters are checked with an empty-body error for the actual target', () => {
  const scope = resolveInput('target', [node('target', { input: '' }), node('other', { model: 'missing' })])
  assert.deepEqual(input.checkIndependentVideo(scope, [model]).issues.map(issue => issue.category), ['输入'])
  assert.match(input.checkIndependentVideo(scope, []).issues[0].message, /模型不存在/)
})

test('submission journal survives reload and isolates users, canvases and nodes', () => {
  const data = storage(), first = createVideoSubmissionJournal(1, data)
  first.begin('wf', '82', 'submission_82'); first.begin('wf', '83', 'submission_83')
  const after = createVideoSubmissionJournal(1, data)
  assert.equal(after.read('wf', '82').submissionId, 'submission_82')
  assert.equal(after.begin('wf', '82', 'new_submission').submissionId, 'submission_82')
  assert.equal(createVideoSubmissionJournal(2, data).read('wf', '82'), undefined)
  assert.equal(after.read('other', '82'), undefined)
  assert.deepEqual(after.list('wf').map(x => x.nodeId), ['82', '83'])
  assert.doesNotMatch([...data.data.values()].join(), /prompt|cookie|token|model/)
})

test('journal clear requires original submission identity and never deletes another node', () => {
  const journal = createVideoSubmissionJournal(1, storage())
  journal.begin('wf', '82', 'submission_82'); journal.begin('wf', '83', 'submission_83')
  journal.clear('wf', '82', 'old_submission')
  assert.equal(journal.read('wf', '82').submissionId, 'submission_82')
  journal.clear('wf', '82', 'submission_82')
  assert.equal(journal.read('wf', '82'), undefined)
  assert.equal(journal.read('wf', '83').submissionId, 'submission_83')
})

test('corrupt or unavailable durable journal blocks new requests before they can be sent', () => {
  const data = storage(), journal = createVideoSubmissionJournal(1, data)
  journal.begin('wf', '82', 'submission_82'); data.data.set(data.key(0), '{broken')
  assert.throws(() => journal.begin('wf', '82', 'new_submission'), VideoSubmissionPendingError)
  journal.begin('wf', '83', 'submission_83')
  assert.deepEqual(journal.list('wf').map(value => value.nodeId), ['83'], 'one corrupt node must not prevent other original receipts being checked')
  const unavailable = createVideoSubmissionJournal(1, { ...storage(), setItem() { throw new Error('quota') } })
  assert.throws(() => unavailable.begin('wf', '82', 'submission_82'), /任务尚未发送/)
})

test('unknown and reused submissions retain journal; another original submission explicitly rejects this new ID', () => {
  for (const code of [60052, 60054, 60056]) assert.equal(definiteVideoSubmissionRejection(code, 409), false)
  assert.equal(definiteVideoSubmissionRejection(60055, 409), true)
  for (const status of [500, 502, 503, 504]) assert.equal(definiteVideoSubmissionRejection(10000, status), false)
  assert.equal(definiteVideoSubmissionRejection(60053, 400), true)
  assert.equal(definiteVideoSubmissionRejection(10001, 403), true)
})

test('late save advances the base revision of later local edits but cannot revert a newer receipt', () => {
  const before = node('82'), sent = [before], after = [{ ...before, taskRevision: 'revision_saved' }]
  const edited = [{ ...before, input: '请求期间的新正文' }]
  const next = revisions.mergeSavedNodeRevisions(edited, sent, after)
  assert.equal(next[0].input, '请求期间的新正文'); assert.equal(next[0].taskRevision, 'revision_saved')
  const newer = [{ ...edited[0], taskRevision: 'revision_newer' }]
  assert.equal(revisions.mergeSavedNodeRevisions(newer, sent, after), newer)
  assert.deepEqual(revisions.savedNodeVersions(sent), { '82': 'base_82' })
})

test('independent save acknowledges only its own draft and preserves unrelated dirty nodes and edges', () => {
  const original = node('82'), unrelated = node('83'), scope = resolveInput('82', [{ ...original, input: '发送正文' }])
  const saved = { name: '画布', nodes: [original, unrelated], edges: [{ from: 'x', to: '83' }], groups: [] }
  const after = revisions.acknowledgeVideoInput(saved, scope, { submissionId: 'request_123', status: 'accepted', runId: 'run', nodeRevision: 'saved_82' })
  assert.equal(after.nodes[0].input, '发送正文'); assert.equal(after.nodes[0].taskRevision, 'saved_82')
  assert.equal(after.nodes[1], unrelated); assert.deepEqual(after.edges, saved.edges)
  const newer = { ...saved, nodes: [{ ...original, taskRevision: 'newer_82', input: '较新的保存' }, unrelated] }
  assert.equal(revisions.acknowledgeVideoInput(newer, scope, { nodeRevision: 'older_82' }).nodes[0].input, '较新的保存')
})

test('late whole-canvas save cannot roll back a newer accepted draft, its baseline or its incoming edges', () => {
  const old = node('82'), other = node('83'), accepted = { ...old, input: '已受理的新正文', taskRevision: 'new_82' }
  const before = { name: '画布', nodes: [old, other], edges: [{ from: 'old_source', to: '82' }], groups: [] }
  const latest = { ...before, nodes: [accepted, other, node('new_node', { taskRevision: 'created' })], edges: [{ from: 'new_source', to: '82' }] }
  const result = revisions.mergeCanvasSavedBaseline(latest, before, revisions.savedNodeVersions(before.nodes))
  assert.equal(result.nodes.find(node => node.id === '82'), accepted)
  assert.equal(result.nodes.find(node => node.id === '83'), other)
  assert.ok(result.nodes.some(node => node.id === 'new_node'))
  assert.deepEqual(result.edges, [{ from: 'new_source', to: '82' }])
  assert.equal(revisions.savedNodeVersions(result.nodes)['82'], 'new_82')
})

test('queued save may inherit a confirmed base for the current draft but never lend it to obsolete content', () => {
  const original = node('82'), sent = { ...original, input: '继续编辑的正文' }, acknowledged = { ...original, input: '上一次保存的正文', taskRevision: 'new_base' }
  const versions = revisions.savedNodeVersions([original])
  assert.equal(revisions.queuedSaveNodeVersions(versions, [sent], [{ ...sent, taskRevision: 'new_base', x: 90 }], [acknowledged])['82'], 'new_base')
  assert.equal(revisions.queuedSaveNodeVersions(versions, [original], [{ ...acknowledged, input: '更晚的正文' }], [acknowledged])['82'], 'base_82')
  assert.equal(revisions.queuedSaveNodeVersions(versions, [sent], [sent], [acknowledged], [{ from: 'old', to: '82' }], [{ from: 'new', to: '82' }])['82'], 'base_82')
  const image = { ...original, role: 'image', image: { prompt: '旧草稿' } }
  assert.equal(revisions.queuedSaveNodeVersions(versions, [image], [{ ...image, image: { prompt: '新草稿' } }], [acknowledged])['82'], 'base_82')
})

test('targeted draft flush commits its own node, retaining ordinary whole-canvas flush compatibility', () => {
  const { taskDraftFlushIncludes } = load(resolve(root, 'src/pages/storyboard-flow/logic/taskDraftEvents.ts'))
  const event = { detail: { nodeIds: ['82'] } }
  assert.equal(taskDraftFlushIncludes(event, '82'), true)
  assert.equal(taskDraftFlushIncludes(event, '83'), false)
  assert.equal(taskDraftFlushIncludes(event), false)
  assert.equal(taskDraftFlushIncludes({}, '83'), true)
})

test('node API encodes identities, sends only scoped data and keeps lookup and result reads read-only', async () => {
  const api = load(resolve(root, 'src/api/workflow.ts')), signal = new AbortController().signal
  const body = input.videoSubmissionRequest('request_123', resolveInput('82', [node('82')]))
  await api.submitNodeVideo('wf/a', '82 b', body, signal)
  await api.getNodeVideoSubmission('wf/a', '82 b', 'request/123', signal)
  await api.fetchVideoNodeResult('wf/a', '82 b', 'cv/a', signal)
  const [write, read, result] = calls.slice(-3)
  assert.equal(write.path, '/api/workflows/wf%2Fa/nodes/82%20b/video-submissions')
  assert.equal(write.options.method, 'POST'); assert.equal(write.options.signal, signal)
  assert.deepEqual(JSON.parse(write.options.body), JSON.parse(JSON.stringify(body)))
  assert.match(read.path, /video-submissions\/request%2F123$/)
  assert.equal(read.options.method, undefined); assert.equal(result.options.method, undefined)
  assert.match(result.path, /video-result\?runId=cv%2Fa$/)
})

test('active node reads split more than 256 identities, preserve original deduplication order and merge out-of-order replies', async () => {
  const api = load(resolve(root, 'src/api/workflow.ts')), offset = calls.length, pending = []
  const unique = Array.from({ length: 775 }, (_, i) => `node_${i}`), ids = [...unique.slice(0, 300), ...unique.slice(0, 25), ...unique.slice(300)]
  const signal = new AbortController().signal
  requestReply = path => new Promise(resolve => pending.push({ path, resolve }))
  try {
    const reading = api.fetchVideoRuns('wf', signal, ids)
    assert.equal(pending.length, 4)
    const scopes = calls.slice(offset).map(call => new URL(call.path, 'http://fixture.local').searchParams.get('nodes').split(','))
    assert.deepEqual(scopes.map(scope => scope.length), [256, 256, 256, 7])
    assert.deepEqual(scopes.flat(), unique)
    for (const call of calls.slice(offset)) {
      assert.equal(call.options.method, undefined); assert.equal(call.options.cache, 'no-store')
      assert.notEqual(call.options.signal, signal)
      assert.equal(call.options.signal.aborted, false)
    }
    for (const item of [...pending].reverse()) item.resolve(new URL(item.path, 'http://fixture.local').searchParams.get('nodes').split(',').map(id => ({ id: 'run_' + id, videoNodeId: id })))
    assert.deepEqual((await reading).map(run => run.videoNodeId), unique)
  } finally { requestReply = () => Promise.resolve({}) }
})

test('long encoded node identities stay within the complete URI budget and never exceed four parallel scoped reads', async () => {
  const api = load(resolve(root, 'src/api/workflow.ts')), offset = calls.length
  const ids = Array.from({ length: 70 }, (_, i) => '图'.repeat(100) + i), workflow = '画布'.repeat(30)
  let active = 0, peak = 0
  requestReply = async path => {
    active++; peak = Math.max(peak, active)
    await new Promise(resolve => setImmediate(resolve))
    active--
    return new URL(path, 'http://fixture.local').searchParams.get('nodes').split(',').map(id => ({ id, videoNodeId: id }))
  }
  try {
    const result = await api.fetchVideoRuns(workflow, undefined, ids)
    const reads = calls.slice(offset)
    assert.ok(reads.length > 4, 'fixture must exercise queued chunks beyond the first four requests')
    assert.equal(peak, 4)
    for (const call of reads) {
      assert.ok(Buffer.byteLength(call.path, 'utf8') <= 6000, call.path.length)
      assert.ok(new URL(call.path, 'http://fixture.local').searchParams.get('nodes').split(',').length <= 256)
      assert.ok(call.path.startsWith('/api/workflows/' + encodeURIComponent(workflow) + '/video-runs?nodes='))
    }
    assert.deepEqual(result.map(run => run.videoNodeId), ids)
    assert.equal(new Set(reads.map(call => call.options.signal)).size, 1, 'all chunks must share the same overall timeout')
  } finally { requestReply = () => Promise.resolve({}) }
})

test('empty active scope sends nothing and an aborted chunked read never dispatches queued requests', async () => {
  const api = load(resolve(root, 'src/api/workflow.ts')), offset = calls.length
  assert.deepEqual(await api.fetchVideoRuns('wf', undefined, []), [])
  assert.equal(calls.length, offset)
  const controller = new AbortController()
  requestReply = (_path, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }))
  try {
    const reading = api.fetchVideoRuns('wf', controller.signal, Array.from({ length: 2000 }, (_, i) => `node_${i}`))
    assert.equal(calls.length - offset, 4)
    controller.abort()
    await assert.rejects(reading, { name: 'AbortError' })
    assert.equal(calls.length - offset, 4, 'aborting the first wave must not dispatch queued chunks')
    assert.ok(calls.slice(offset).every(call => call.options.signal.aborted))
  } finally { requestReply = () => Promise.resolve({}) }
})

test('ordinary single-video entry, refresh and completion do not call full workflow read, save or validation', () => {
  const source = readFileSync(resolve(root, 'src/pages/storyboard-flow/logic/useStoryboardFlow.ts'), 'utf8')
  const submit = source.slice(source.indexOf('  async function submitIndependentVideo('), source.indexOf('  // 轮询运行状态。'))
  assert.doesNotMatch(submit, /getWorkflow\(|doSave\(|checkWorkflow\(/)
  const start = source.slice(source.indexOf("    if (mode === 'single' && candidate?.role === 'video'"), source.indexOf('    if (referenceUploadRef.current) { showToast'))
  assert.doesNotMatch(start, /checkWorkflow\(|getWorkflow\(|doSave\(/)
  const complete = source.slice(source.indexOf('  function completedIndependentVideo('), source.indexOf('  function videoSubmissionJournal('))
  assert.doesNotMatch(complete, /getWorkflow\(/); assert.match(complete, /fetchVideoNodeResult\(/)
  const refresh = source.slice(source.indexOf("    if (intent.mode === 'single' && candidate?.role === 'video'"), source.indexOf('    flushEditorDrafts()', source.indexOf('  async function refreshRunCheck(')))
  assert.doesNotMatch(refresh, /getWorkflow\(|checkWorkflow\(/)
})
