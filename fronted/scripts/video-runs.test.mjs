import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url), cache = new Map()
const apiCalls = []
function load(file) {
  if (file.endsWith('.json')) return { __esModule: true, default: JSON.parse(readFileSync(file, 'utf8')) }
  if (cache.has(file)) return cache.get(file)
  const exports = {}; cache.set(file, exports)
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('exports', 'require', js)(exports, name => name === './http' && file === resolve(root,'src/api/workflow.ts') ? { request: (path, options) => { apiCalls.push({path,options}); return Promise.resolve([]) } } : name.endsWith('/api/asset') ? { assetRawUrl: id => '/asset/'+id, assetPreviewUrl: id => '/asset/'+id+'/preview' } : name.startsWith('.') ? load([resolve(dirname(file), name), resolve(dirname(file), name) + '.ts'].find(existsSync)) : require(name))
  return exports
}
const { createVideoRuns } = load(resolve(root, 'src/pages/storyboard-flow/logic/videoRunsState.ts'))
const { mergeVideoResults, videoRunSnapshots, detailRunStates, videoRunStates } = load(resolve(root, 'src/pages/storyboard-flow/logic/videoRunViews.ts'))
const settle = () => new Promise(resolve => setImmediate(resolve))
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const run = (node, id = `cv_${node}`, status = 'running', percent = 10) => ({ id, videoNodeId: node, status, startedAt: '2026-11-13T10:00:00.100001Z', states: { [node]: { status: status === 'running' ? 'running' : status === 'stopped' ? 'idle' : status, output: status === 'done' ? `${node}.mp4` : '', tokens: 0, durationMs: 1, videoProgress: { phase: 'canvas_generating', label: '视频生成中', percent } } } })
function fixture(context, extra = {}) {
  const starts = [], reads = [], completions = [], snapshots = [], fallback = []
  let visible = true
  const controller = createVideoRuns({
    read: (workflowId, signal, nodes) => { const item = { ...deferred(), workflowId, signal, nodes }; reads.push(item); return item.promise },
    readRun: (workflowId, id, signal) => { fallback.push({ workflowId, id, signal }); return Promise.resolve(run(id, id, 'done')) },
    submit: (node, current) => { const item = { ...deferred(), node, current }; starts.push(item); return item.promise },
    complete: (...args) => completions.push(args), change: value => snapshots.push(value), visible: () => visible,
    ...extra,
  })
  controller.activate(); controller.reset('wf_a'); context.after(() => controller.dispose())
  return { controller, starts, reads, fallback, completions, snapshots, get view() { return snapshots.at(-1) }, hidden: value => { visible = !value } }
}

test('different nodes submit concurrently; B can be accepted while A is pending and one node cannot double-submit', async context => {
  const f = fixture(context)
  assert.equal(f.controller.submit('82'), true)
  assert.equal(f.controller.submit('83'), true)
  assert.equal(f.controller.submit('82'), false)
  assert.deepEqual([...f.view.submitting], ['82', '83'])
  await settle(); assert.deepEqual(f.starts.map(x => x.node), ['82', '83'])
  f.starts[1].resolve('cv_83'); await settle()
  assert.equal(f.controller.get('83').status, 'running')
  assert.deepEqual(f.starts.map(x => x.node), ['82', '83'])
  assert.equal(f.view.submitting.has('82'), true)
  assert.equal(f.view.submitting.has('83'), false)
  f.starts[0].resolve('cv_82'); await settle()
  assert.deepEqual([...f.view.runs.keys()].sort(), ['82', '83'])
  assert.equal(f.reads.length, 1)
  assert.equal(f.reads[0].signal.aborted, false, 'B must not cancel the in-flight status read for A')
})

test('unknown admission is displayed as pending review and a known original receipt clears stale feedback', async context => {
  const { VideoSubmissionPendingError } = load(resolve(root, 'src/pages/storyboard-flow/logic/videoSubmissionJournal.ts'))
  const f = fixture(context); f.hidden(true)
  f.controller.submit('82'); await settle()
  f.starts[0].reject(new VideoSubmissionPendingError()); await settle()
  assert.equal(f.view.feedback.get('82').label, '提交待核对')
  assert.equal(f.view.feedback.get('82').tone, 'paused')
  f.controller.watch('82', 'original', true)
  assert.equal(f.view.feedback.has('82'), false)
  assert.equal(f.view.runs.get('82').id, 'original')
})

test('B completion and foreign retained states cannot overwrite A progress', context => {
  const f = fixture(context); f.hidden(true)
  f.controller.watch('82', 'cv_82'); f.controller.watch('83', 'cv_83')
  const b = run('83', 'cv_83', 'done', 100); b.states['82'] = { ...run('82').states['82'], status: 'idle' }
  f.controller.reconcile([run('82', 'cv_82', 'running', 37.5), b])
  assert.equal(f.view.runs.get('82').state.videoProgress.percent, 37.5)
  assert.equal(f.view.runs.get('83').status, 'done')
  assert.deepEqual(f.completions, [['wf_a', '83', 'cv_83']])
  assert.equal(f.controller.submit('82'), false)
  assert.equal(f.controller.submit('84'), true)
})

test('stopping A only invalidates its stale read; B keeps updating', context => {
  const f = fixture(context); f.hidden(true)
  f.controller.reconcile([run('82'), run('83')])
  const ticket = f.controller.capture()
  f.controller.wake('82')
  f.controller.reconcile([run('82', 'cv_82', 'running', 11), run('83', 'cv_83', 'running', 72)], ticket)
  assert.equal(f.view.runs.get('82').state.videoProgress.percent, 10)
  assert.equal(f.view.runs.get('83').state.videoProgress.percent, 72)
  f.controller.reconcile([run('82', 'cv_82', 'stopped'), run('83', 'cv_83', 'running', 73)])
  assert.equal(f.view.runs.get('82').status, 'stopped')
  assert.equal(f.view.runs.get('83').status, 'running')
})

test('polling is one paced request for 30 tasks and never a zero-delay loop', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(context)
  f.controller.reconcile(Array.from({ length: 30 }, (_, i) => run(String(i))))
  assert.equal(f.reads.length, 1)
  assert.deepEqual(f.reads[0].nodes, Array.from({ length: 30 }, (_, i) => String(i)))
  f.reads[0].resolve(Array.from({ length: 30 }, (_, i) => run(String(i), `cv_${i}`, 'running', 20)))
  await settle(); assert.equal(f.reads.length, 1)
  context.mock.timers.tick(899); await settle(); assert.equal(f.reads.length, 1)
  context.mock.timers.tick(1); await settle(); assert.equal(f.reads.length, 2)
  assert.equal(f.starts.length, 0, 'restoring 30 tasks must not submit any generation')
})

test('status polling reads only active original nodes and ignores unrequested foreign state', async context => {
  const f = fixture(context); f.hidden(true)
  f.controller.reconcile([run('finished', 'done', 'done'), run('82'), run('83')])
  f.hidden(false); f.controller.wake()
  assert.deepEqual(f.reads[0].nodes, ['82', '83'])
  f.reads[0].resolve([run('82'), run('83'), run('unrelated')]); await settle()
  assert.equal(f.view.runs.has('unrelated'), false)
  assert.equal(f.view.runs.get('finished').status, 'done')
})

test('transport errors retain every original ID; hidden pages resume read-only', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(context); f.controller.watch('82', 'original')
  f.reads[0].reject(new Error('offline')); await settle()
  assert.equal(f.controller.get('82').id, 'original')
  f.hidden(true); context.mock.timers.tick(1000); await settle(); assert.equal(f.reads.length, 1)
  f.hidden(false); f.controller.wake(); assert.equal(f.reads.length, 2)
  assert.equal(f.starts.length, 0)
})

test('a failed submission belongs to A and does not release or fail B', async context => {
  const f = fixture(context); f.hidden(true)
  f.controller.submit('82'); f.controller.submit('83'); await settle()
  f.starts[0].reject(new Error('82 保存失败')); await settle()
  assert.equal(f.view.feedback.get('82').message, '82 保存失败')
  assert.equal(f.view.submitting.has('83'), true)
  f.starts[1].resolve('cv_83'); await settle()
  assert.equal(f.view.runs.get('83').id, 'cv_83')
  assert.equal(f.view.feedback.has('83'), false)
  assert.equal(f.view.feedback.get('82').tone, 'error')
})

test('A to B to A ignores late admissions and an old finally cannot clear a newer submission', async context => {
  const f = fixture(context); f.hidden(true)
  f.controller.submit('82'); await settle()
  const old = f.starts[0]
  f.controller.reset('wf_b'); f.controller.reset('wf_a')
  f.controller.submit('82'); await settle()
  assert.equal(old.current(), false)
  old.resolve('old_accepted'); await settle()
  assert.equal(f.view.submitting.has('82'), true)
  assert.equal(f.view.runs.has('82'), false)
  f.starts[1].resolve('new_accepted'); await settle()
  assert.equal(f.view.runs.get('82').id, 'new_accepted')
})

test('an older read cannot replace a new local run, while unrelated nodes still refresh', context => {
  const f = fixture(context); f.hidden(true)
  f.controller.watch('82', 'cv_82')
  const ticket = f.controller.capture()
  f.controller.watch('83', 'new_83', true)
  f.controller.reconcile([run('82', 'cv_82', 'running', 50), run('83', 'old_83', 'done')], ticket)
  assert.equal(f.view.runs.get('83').id, 'new_83')
  assert.equal(f.view.runs.get('82').state.videoProgress.percent, 50)
})

test('initial terminal snapshots do not issue completion reads or create fake starts', context => {
  const f = fixture(context); f.controller.reconcile([run('82', 'old_done', 'done')])
  assert.equal(f.completions.length, 0); assert.equal(f.starts.length, 0); assert.equal(f.reads.length, 0)
})

test('a legacy missing terminal is recovered by its original ID only', async context => {
  const f = fixture(context, { readRun: async (_wf, id) => run('82', id, 'done') })
  f.controller.watch('82', 'legacy_82'); f.reads[0].resolve([]); await settle(); await settle()
  assert.equal(f.view.runs.get('82').id, 'legacy_82')
  assert.equal(f.view.runs.get('82').status, 'done')
  assert.equal(f.starts.length, 0)
  assert.equal(f.completions.length, 1)
})

test('reset aborts reads and cannot attach a prior canvas result', async context => {
  const f = fixture(context); f.controller.watch('82', 'old')
  const old = f.reads[0]; f.controller.reset('wf_b')
  assert.equal(old.signal.aborted, true)
  old.resolve([run('82', 'old', 'done')]); await settle()
  assert.equal(f.view.runs.size, 0); assert.equal(f.completions.length, 0)
})

test('owned run states merge per node without resetting another run or the legacy input', () => {
  const base = { text: { status: 'done', output: '原正文' }, '82': { status: 'idle' } }
  const state = run('82').states['82']
  const merged = videoRunStates(base, new Map([['82', { id: 'cv_82', state }]]))
  assert.equal(merged.text, base.text); assert.equal(merged['82'], state); assert.equal(base['82'].status, 'idle')
})

test('a late history read preserves prompt, position, references, newer versions and unsaved selection', () => {
  const version = (id, createdAt) => ({ id, runId: id, createdAt, state: { status: 'done', outputAssetId: id } })
  const local = [{ id: '82', role: 'video', input: '本地新正文', x: 123, y: 456, attachments: [{ assetId: 'local' }], resultCurrentId: 'chosen', resultHistory: [version('new', '2026-11-13T00:00:00.123600Z')] }, { id: '83', input: '不能改' }]
  const remote = [{ ...local[0], input: '旧正文', x: 0, resultCurrentId: '', attachments: [], resultHistory: [version('old', '2026-11-13T00:00:00.123400Z')] }]
  const next = mergeVideoResults(local, remote, new Set(['82']), new Map())
  assert.equal(next[0].input, local[0].input); assert.equal(next[0].x, 123)
  assert.equal(next[0].attachments, local[0].attachments); assert.equal(next[0].resultCurrentId, 'chosen')
  assert.deepEqual(next[0].resultHistory.map(x => x.id), ['old', 'new']); assert.equal(next[1], local[1])
  assert.deepEqual(mergeVideoResults([], remote, new Set(['82']), new Map()), [])
})

test('latest single-video detail does not seed foreign running retained states; old exclusive runs remain compatible', () => {
  const video = run('82'); video.states['83'] = { status: 'running' }
  const detail = { workflow: { nodes: [] }, lastRun: video, videoRuns: [video] }
  assert.deepEqual(Object.keys(detailRunStates(detail)), ['82'])
  assert.equal(videoRunSnapshots(detail).length, 1)
  const exclusive = { ...detail, lastRun: { ...video, id: 'rn_branch', videoNodeId: undefined, startedAt: '2026-11-13T11:00:00Z', status: 'done' }, videoRuns: [run('82', 'old', 'done')] }
  assert.equal(videoRunSnapshots(exclusive).length, 0)
  assert.deepEqual(Object.keys(detailRunStates(exclusive)), ['82', '83'])
})

test('ordinary video cards only disable their own submitting/running node across all four channels', () => {
  const { buildNodeViews } = load(resolve(root, 'src/pages/storyboard-flow/logic/nodeViews.ts'))
  const { useVideoSubmission } = load(resolve(root, 'src/pages/storyboard-flow/logic/useVideoSubmission.ts'))
  for (const model of ['browser:pool:seedance-2.0-fast', 'browser:personal:seedance-2.0-fast', 'canvas-protocol:exe:seedance-2.0-fast', 'canvas-protocol:chrome:seedance-2.0-fast', 'managed:api:seedance-2.0-fast']) {
    const nodes = ['82','83','84'].map((id,i) => ({ id,title:id,role:'video',model,input:'prompt',x:i*300,y:0,reads:[],writes:[] }))
    const active = run('82')
    const views = buildNodeViews({ nodes, nodeById:new Map(nodes.map(n=>[n.id,n])),upstreamIdsByNode:new Map(),runStates:active.states,runStatus:'running',runId:'legacy',
      videoRuns:new Map([['82',{id:active.id,status:'running',state:active.states['82']}]]),videoSubmitting:new Set(['83']),exclusiveRunStatus:'idle',videoActivityHint:'',referenceUploadingNodeId:'82',
      selected:null,multiSelected:new Set(),settingsOpen:false,instrNodeId:null,inputNodeId:null,renamingNodeId:null,modelNames:new Map(),videoModelNames:new Map() })
    assert.equal(views[0].runDisabled,true);assert.equal(views[0].videoRunId,active.id)
    assert.equal(views[1].runDisabled,true);assert.equal(views[1].videoSubmitting,true)
    assert.equal(views[2].runDisabled,false);assert.equal(views[2].referenceUploading,false)
    const submission = useVideoSubmission(views[2],{canGenerate:true,generationLabel:'生成视频',generationHint:''},{runStarting:false,runActivityHint:'任务「82」正在运行，完成后可继续生成。',referenceUploading:true},{loading:false,restoring:false,pastingImages:false},'')
    assert.equal(submission.disabled,false,model+' unrelated card remained globally locked')
    assert.equal(submission.canChangeMode,true)
  }
})

test('parallel completed results keep their own original run IDs rather than the last global ID', () => {
  const { collectNodeResults } = load(resolve(root, 'src/pages/storyboard-flow/logic/nodeResults.ts'))
  const states = Object.fromEntries(['82','83'].map(id=>[id,{status:'done',outputAssetId:'asset_'+id,output:'',generationId:'gen_'+id}]))
  const result = collectNodeResults(['82','83'].map(id=>({id,role:'video'})),[],[],'old_global',states,new Map([['82','cv_82'],['83','br_83']]))
  assert.equal(result.get('82')[0].runId,'cv_82');assert.equal(result.get('83')[0].runId,'br_83')
})

test('multiplex reads have a deadline and abort with their canvas; admission keeps its own independent signal', async () => {
  const api = load(resolve(root,'src/api/workflow.ts'))
  const old = new AbortController(), other = new AbortController()
  await api.fetchVideoRuns('wf',old.signal)
  await api.runWorkflow('wf','83','single',other.signal)
  const [read,write] = apiCalls.slice(-2)
  assert.ok(read.options.signal);assert.notEqual(read.options.signal,old.signal)
  assert.equal(write.options.signal,other.signal)
  old.abort()
  assert.equal(read.options.signal.aborted,true);assert.equal(write.options.signal.aborted,false)
  assert.equal(JSON.parse(write.options.body).from,'83')
})

test('multiplex API encodes the requested node set, deduplicates identities and never queries an empty scope', async () => {
  const api = load(resolve(root,'src/api/workflow.ts')), before = apiCalls.length
  await api.fetchVideoRuns('wf', undefined, ['82', '83', '82'])
  assert.equal(apiCalls.at(-1).path, '/api/workflows/wf/video-runs?nodes=82%2C83')
  assert.deepEqual(await api.fetchVideoRuns('wf', undefined, []), [])
  assert.equal(apiCalls.length, before + 1)
})
