import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { createHash, webcrypto } from 'node:crypto'
import { batchPage } from '../doubao-browser/batch-page.js'
import { videoNodePage } from '../doubao-browser/video-node-page.js'
import { batchLocals, holdFresh, holdsSubmit, submitGroup, syncRetry } from '../doubao-browser/batch-control.js'
import { advanceVideoPreparation } from '../doubao-browser/video-pipeline.js'

const canvasURL = 'https://www.doubao.com/chat/123'
const sha = value => createHash('sha256').update(value).digest('hex')
const markerOf = (jobId, attempt = 0) => sha(JSON.stringify([sha('fixture'), 'canvas', jobId, attempt]))

// 假画布：每个视频节点有自己的 controller 与草稿，记录组件方法的调用。
function canvas() {
  let now = Date.now()
  class Clock extends Date { static now() { return now } }
  const itemsById = {}, nodes = [], calls = [], listeners = new Set(), drafts = new Map(), phases = new Map(), submissions = new Map()
  const key = { canvasId: 'canvas', generation: 1 }
  const projection = { key, status: { phase: 'ready' }, viewport: { x: 0, y: 0, zoom: 1 }, document: { itemsById } }
  const binding = { getProjectionState: () => projection, getViewportSize: () => ({ width: 1000, height: 800 }), subscribeProjection: fn => { listeners.add(fn); return () => listeners.delete(fn) } }
  const env = { binding, runtime: { key, getStatus: () => ({ phase: 'ready', active: true }), itemCreation: { create: () => ({ status: 'rejected' }) } } }
  const services = { canvasId: 'canvas', drafts: {
    get: id => drafts.get(id), getPhase: id => phases.get(id) || 'idle', getSubmission: id => submissions.get(id),
    restoreSubmission: id => { const saved = submissions.get(id); if (!saved || saved.editing) return false; drafts.set(id, saved.draft); submissions.set(id, { ...saved, editing: true }); return true },
  } }
  function add(jobId, { status = 'init', code, uri = '', draft = { prompt: '提示词 ' + jobId, actionValues: { model: 'm' }, references: [] }, attempt = 0, marker = markerOf(jobId, attempt), submitFails = false } = {}) {
    const id = 'node-' + jobId
    itemsById[id] = { id, kind: 'video', editor: true, ext: { mojian_video_v1: marker }, asset: { id: 'asset-' + jobId, kind: 'video', status, uri, generationTask: { code, creationTaskId: 'task-1', extras: { canvas_sub_id: 's' } } } }
    if (draft) drafts.set(id, draft)
    const controller = { generator: true, canRetry: true, phase: 'idle', submitInFlight: false,
      retry() { calls.push(['retry', id]) },
      submit(payload, options, mode) { calls.push(['submit', id, mode, payload.prompt]); if (submitFails) return Promise.reject(Error('refused')); itemsById[id].asset.status = 'generating'; return Promise.resolve() } }
    const props = { node: { data: { entityId: id }, canEdit: true }, controller, services }
    const resource = { dataset: { canvasOpenResourceId: `video:${id}` }, __reactFiber$t: { memoizedProps: {}, return: { memoizedProps: props } } }
    nodes.push({ dataset: { id }, querySelector: () => resource })
    return { id, controller, item: itemsById[id] }
  }
  const surface = { getClientRects: () => [1], querySelectorAll: () => nodes, __reactFiber$t: { dependencies: { firstContext: { memoizedValue: env } } } }
  const sandbox = { document: { querySelectorAll: selector => selector.startsWith('[role=') ? [surface] : [] }, location: { href: canvasURL }, __mojianPageRuntimeV1: { get: () => ({ accountOf: () => 'fixture' }) },
    crypto: webcrypto, TextEncoder, setTimeout, setInterval: () => 1, clearInterval: () => {}, queueMicrotask, Promise, Date: Clock, JSON }
  vm.createContext(sandbox)
  const run = vm.runInContext(`(${batchPage.toString()})`, sandbox)
  const entry = jobId => ({ jobId, attempt: 0, nodeId: 'node-' + jobId })
  const wake = () => { for (const fn of listeners) fn({ reason: 'document' }) }
  return { elapse: ms => { now += ms }, run, add, entry, calls, itemsById, drafts, phases, submissions, wake, sandbox, tick: () => new Promise(resolve => setImmediate(resolve)) }
}

test('整批提交在同一时刻调用每个节点自己的提交方法，不依赖共享输入框', async () => {
  const c = canvas()
  for (const id of ['a', 'b', 'c']) c.add(id)
  const entries = ['a', 'b', 'c'].map(c.entry)
  assert.equal((await c.run('submit-check', { canvasURL, entries })).ok, true)
  assert.equal(c.calls.length, 0)
  const sent = await c.run('submit-all', { canvasURL, entries })
  assert.equal(sent.ok, true)
  assert.deepEqual(JSON.parse(JSON.stringify(sent.results)), entries.map(e => ({ nodeId: e.nodeId, accepted: true })))
  assert.deepEqual(c.calls.map(call => call.slice(0, 3)), entries.map(e => ['submit', e.nodeId, 'create']))
  assert.equal(c.calls[1][3], '提示词 b')
})

test('任一节点草稿丢失、已生成或不属于本任务时整批都不发出', async () => {
  const c = canvas()
  c.add('a'); c.add('b', { draft: null }); c.add('c', { status: 'success', uri: 'x' }); c.add('d', { marker: 'other' })
  const result = await c.run('submit-all', { canvasURL, entries: ['a', 'b', 'c', 'd'].map(c.entry) })
  assert.equal(result.ok, false); assert.equal(result.dispatched, false)
  assert.deepEqual(JSON.parse(JSON.stringify(result.blocked)), [{ nodeId: 'node-b', reason: 'draft' }, { nodeId: 'node-c', reason: 'node' }, { nodeId: 'node-d', reason: 'node' }])
  assert.equal(c.calls.length, 0)
})

test('找不到提交组件时明确返回不可用，不退回点击', async () => {
  const c = canvas(), node = c.add('a')
  node.controller.submit = undefined
  const result = await c.run('submit-check', { canvasURL, entries: [c.entry('a')] })
  assert.equal(result.code, 'submit_unavailable'); assert.equal(c.calls.length, 0)
})

test('部分节点被拒绝只标记该节点未受理，其余照常', async () => {
  const c = canvas()
  c.add('a'); c.add('b', { submitFails: true })
  const sent = await c.run('submit-all', { canvasURL, entries: ['a', 'b'].map(c.entry) })
  assert.deepEqual(JSON.parse(JSON.stringify(sent.results)), [{ nodeId: 'node-a', accepted: true }, { nodeId: 'node-b', accepted: false, reason: 'component_rejected' }])
})

test('生成失败立即调用原节点的重新生成，同一次失败不重复触发', async () => {
  const c = canvas()
  const failed = c.add('a', { status: 'fail', code: '3' }), running = c.add('b', { status: 'running' })
  const payload = { canvasURL, batchId: 'batch', left: 1, entries: ['a', 'b'].map(c.entry) }
  let result = await c.run('retry-sync', payload)
  assert.equal(result.nodes['node-a'].retries, 1); assert.equal(result.nodes['node-b'].kind, 'running')
  assert.deepEqual(c.calls, [['retry', 'node-a']])
  // 同一次失败仍显示在画布上：退避等待，不连续触发。
  result = await c.run('retry-sync', payload)
  c.wake(); await c.tick()
  assert.equal(c.calls.length, 1)
  // 新生成 ID 不能清零退避；等候窗口后再重试原节点。
  failed.item.asset.status = 'running'
  c.wake(); await c.tick()
  failed.item.asset.status = 'fail'; failed.item.asset.generationTask.creationTaskId = 'task-2'
  running.item.asset.status = 'fail'; running.item.asset.generationTask.code = '3'
  c.wake(); await c.tick()
  assert.deepEqual(c.calls.slice(1), [['retry', 'node-b']])
  running.item.asset.status = 'running'
  c.elapse(8000); c.wake(); await c.tick()
  assert.deepEqual(c.calls.slice(1), [['retry', 'node-b'], ['retry', 'node-a']])
  result = await c.run('retry-sync', payload)
  assert.equal(result.nodes['node-a'].retries, 2)
})

test('画布出现成片后本批所有节点停止重试；不在名单内的节点从不触碰', async () => {
  const c = canvas()
  const winner = c.add('a', { status: 'running' }), failed = c.add('b', { status: 'running' })
  c.add('outside', { status: 'fail', code: '3' })
  const payload = { canvasURL, batchId: 'batch', left: 1, entries: ['a', 'b'].map(c.entry) }
  await c.run('retry-sync', payload)
  winner.item.asset.status = 'success'; winner.item.asset.uri = 'video'
  failed.item.asset.status = 'fail'; failed.item.asset.generationTask.code = '3'
  c.wake(); await c.tick()
  const result = await c.run('retry-sync', payload)
  assert.equal(result.closed, true); assert.equal(c.calls.length, 0)
  // 成片节点自身即使 canRetry 为真也绝不调用重新生成。
  assert.equal(result.nodes['node-a'].kind, 'success')
})

test('提交中、他人节点和未知失败代码都不重试；清空名单立即停用监视', async () => {
  const c = canvas()
  const busy = c.add('a', { status: 'fail', code: '3' })
  busy.controller.phase = 'submitting'
  c.add('b', { status: 'fail', code: '9' }); c.add('c', { status: 'fail', code: '3', marker: 'other' })
  const payload = { canvasURL, batchId: 'batch', left: 2, entries: ['a', 'b', 'c'].map(c.entry) }
  const result = await c.run('retry-sync', payload)
  assert.equal(c.calls.length, 0)
  assert.equal(result.nodes['node-b'].manual, true); assert.equal(result.nodes['node-c'].kind, 'missing')
  await c.run('retry-sync', { ...payload, entries: [] })
  busy.controller.phase = 'idle'
  c.wake(); await c.tick()
  assert.equal(c.calls.length, 0); assert.equal(c.sandbox.__mojianBatchRetryV1, undefined)
})

test('审核不通过仅在保留原提交稿时按原稿重新提交，否则交回人工', async () => {
  const c = canvas()
  const kept = c.add('a', { status: 'fail', code: '2', draft: null }), lost = c.add('b', { status: 'fail', code: '2', draft: null })
  c.submissions.set(kept.id, { draft: { prompt: '原提示词', actionValues: { model: 'm' }, references: [] }, attachments: [], editing: false })
  const result = await c.run('retry-sync', { canvasURL, batchId: 'batch', left: 1, entries: ['a', 'b'].map(c.entry) })
  assert.deepEqual(c.calls, [['submit', kept.id, 'create', '原提示词']])
  assert.equal(result.nodes[kept.id].retries, 1); assert.equal(result.nodes[lost.id].manual, true)
})

test('重新生成组件缺失时判定不可用，不做任何页面点击', async () => {
  const c = canvas(), node = c.add('a', { status: 'fail', code: '3' })
  node.controller.canRetry = false
  const result = await c.run('retry-sync', { canvasURL, batchId: 'batch', left: 1, entries: [c.entry('a')] })
  assert.equal(result.nodes['node-a'].unavailable, true); assert.equal(c.calls.length, 0)
})

// ---- 后台编排 ----
function worker({ peers = ['a', 'b', 'c'], jobs = {} } = {}) {
  const now = Date.now(), log = []
  const local = id => ({ jobId: id, attempt: 0, tabId: 7, canvasNodeId: 'node-' + id, canvasSessionURL: canvasURL, submitReady: now, submitResume: 0 })
  const store = { local: local('a'), batchCheckpoints: Object.fromEntries(peers.map(id => [`${id}:0`, { batchId: 'batch', local: local(id) }])), retryWatch: null }
  const job = { id: 'a', attempt: 0, references: [], batch: { id: 'batch', command: 'submit', peers, resume: 0 } }
  const io = {
    read: async () => structuredClone(store),
    page: async (tabId, command, payload) => { log.push(['page', command, payload.entries.map(e => e.nodeId)]); return io.pageResult?.(command, payload) || (command === 'submit-all' ? { ok: true, results: payload.entries.map(e => ({ nodeId: e.nodeId, accepted: true })) } : { ok: true, nodes: {} }) },
    readJob: async peer => jobs[peer.id] || { id: peer.id, phase: 'preparing', batch: { command: 'submit' } },
    report: async (peer, phase, extra) => { log.push(['report', peer.id, phase, extra?.retries]); if (io.reportError?.(peer, phase)) throw io.reportError(peer, phase) },
    setWatch: async retryWatch => { store.retryWatch = retryWatch },
    write: async entries => { for (const e of entries) { store.batchCheckpoints[e.key].local = e.local; if (e.local.jobId === 'a') store.local = e.local } },
  }
  return { job, io, store, log }
}

test('同批全部就绪后先保存意图并取得许可，再一次页面调用发出全部节点', async () => {
  const w = worker()
  assert.equal(await submitGroup(w.job, w.io), 'sent')
  const order = w.log.map(entry => entry[0] === 'page' ? entry[1] : `${entry[2]}:${entry[1]}`)
  assert.deepEqual(order, ['submit-check', 'submitting:a', 'submitting:b', 'submitting:c', 'submit-all', 'accepted:a', 'accepted:b', 'accepted:c'])
  assert.deepEqual(w.log.find(entry => entry[1] === 'submit-all')[2], ['node-a', 'node-b', 'node-c'])
  for (const id of ['a', 'b', 'c']) { assert.equal(w.store.batchCheckpoints[`${id}:0`].local.intent, true); assert.equal(w.store.batchCheckpoints[`${id}:0`].local.videoStep, 'submitted') }
})

test('有任务尚未就绪或已不在发送阶段时整批等待，不单独先发', async () => {
  let w = worker()
  w.store.batchCheckpoints['b:0'].local.submitReady = 0
  assert.equal(await submitGroup(w.job, w.io), 'wait'); assert.equal(w.log.length, 0)
  w = worker({ jobs: { c: { id: 'c', phase: 'preparing', batch: { command: 'wait' } } } })
  assert.equal(await submitGroup(w.job, w.io), 'wait')
  assert.equal(w.log.some(entry => entry[1] === 'submit-all' || entry[2] === 'submitting'), false)
})

test('服务端明确拒绝的项撤销意图，回执丢失的项保留意图且都不参与本次发送', async () => {
  const w = worker()
  w.io.reportError = (peer, phase) => phase === 'submitting' && peer.id === 'b' ? Object.assign(Error('gate'), { code: 60045 }) : phase === 'submitting' && peer.id === 'c' ? Error('network') : null
  assert.equal(await submitGroup(w.job, w.io), 'sent')
  assert.deepEqual(w.log.find(entry => entry[1] === 'submit-all')[2], ['node-a'])
  assert.equal(w.store.batchCheckpoints['b:0'].local.intent, false)
  assert.equal(w.store.batchCheckpoints['c:0'].local.intent, true)
  assert.notEqual(w.store.batchCheckpoints['c:0'].local.videoStep, 'submitted')
})

test('草稿丢失的项重新核对，组件不可用时暂停而不点击', async () => {
  let w = worker()
  w.io.pageResult = command => command === 'submit-check' ? { ok: false, code: 'controls_not_ready', blocked: [{ nodeId: 'node-b', reason: 'draft' }] } : null
  assert.equal(await submitGroup(w.job, w.io), 'wait')
  assert.equal(w.store.batchCheckpoints['b:0'].local.submitReady, 0); assert.notEqual(w.store.batchCheckpoints['a:0'].local.submitReady, 0)
  w = worker()
  w.io.pageResult = command => command === 'submit-check' ? { ok: false, code: 'submit_unavailable', blocked: [{ nodeId: 'node-a', reason: 'component' }] } : null
  await assert.rejects(submitGroup(w.job, w.io), /controls_not_ready/)
  assert.equal(w.log.some(entry => entry[2] === 'submitting'), false)
})

test('就绪登记会过期，并在批次继续后失效', () => {
  const job = { batch: { resume: 1, peers: [], command: 'submit' }, references: [] }
  assert.equal(holdsSubmit(job), true)
  assert.equal(holdsSubmit({ ...job, batch: { command: 'submit' } }), false)
  assert.equal(holdsSubmit({ ...job, references: [{}] }), false)
  assert.equal(holdsSubmit({ ...job, references: [{}], referenceMode: 'canvas-v1' }), true)
  assert.equal(holdFresh(job, { submitReady: Date.now(), submitResume: 1 }), true)
  assert.equal(holdFresh(job, { submitReady: Date.now(), submitResume: 0 }), false)
  assert.equal(holdFresh(job, { submitReady: Date.now() - 700000, submitResume: 1 }), false)
})

test('重试次数累计上报，页面刷新后计数归零也只增不减；名单清空时停用监视', async () => {
  const w = worker({ peers: ['a', 'b'] })
  w.job.batch.retryJobs = ['a', 'b']; w.job.batch.retryLeft = 1
  let counts = { 'node-a': 2, 'node-b': 0 }
  w.io.pageResult = () => ({ ok: true, nodes: Object.fromEntries(Object.entries(counts).map(([id, retries]) => [id, { retries }])) })
  const nodes = await syncRetry(w.job, w.io)
  assert.equal(nodes['node-a'].retries, 2)
  assert.deepEqual(w.log.filter(entry => entry[0] === 'report'), [['report', 'a', 'generating', 2]])
  assert.deepEqual(w.store.retryWatch, { tabId: 7, canvasURL, batchId: 'batch' })
  counts = { 'node-a': 1, 'node-b': 0 } // 页面刷新后监视器重新计数
  await syncRetry(w.job, w.io)
  assert.equal(w.store.batchCheckpoints['a:0'].local.autoRetries, 3)
  assert.deepEqual(w.log.filter(entry => entry[0] === 'report').at(-1), ['report', 'a', 'generating', 3])
  w.job.batch.retryJobs = []
  assert.equal(await syncRetry(w.job, w.io), null)
  assert.deepEqual(w.log.at(-1), ['page', 'retry-sync', []]); assert.equal(w.store.retryWatch, null)
})

test('取最新派发的检查点，当前任务用实时进度', () => {
  const job = { id: 'a', attempt: 2, batch: { id: 'batch' } }
  const locals = batchLocals(job, { jobId: 'a', attempt: 2, live: true }, { 'b:0': { batchId: 'batch', local: { jobId: 'b', attempt: 0 } }, 'b:1': { batchId: 'batch', local: { jobId: 'b', attempt: 1 } }, 'x:0': { batchId: 'old', local: { jobId: 'x' } } })
  assert.equal(locals.get('b').key, 'b:1'); assert.equal(locals.get('a').local.live, true); assert.equal(locals.has('x'), false)
})

test('流水线在整批提交时只登记就绪，不保存意图也不点击', async () => {
  const calls = [], saved = []
  const job = { id: 'a', references: [], batch: { id: 'batch', command: 'submit', peers: ['a'] } }
  const io = { save: async local => saved.push(local), call: async command => { calls.push(command); return { ok: true } }, confirmActive: async () => {}, report: async phase => calls.push('report:' + phase),
    holdSubmit: async () => calls.push('hold'), holdReady: local => !!local.submitReady }
  let local = await advanceVideoPreparation(job, { jobId: 'a', canvasNodeId: 'n', canvasSessionURL: canvasURL, targetReported: true, videoStep: 'submit', nameVerified: true }, io)
  assert.ok(local.submitReady); assert.equal(local.intent, undefined)
  assert.equal(calls.includes('commit') || calls.includes('report:submitting'), false); assert.equal(calls.at(-1), 'hold')
  calls.length = 0
  local = await advanceVideoPreparation(job, local, io)
  assert.deepEqual(calls, [])
})

// ---- 网格落点 ----
function creation() {
  let creates = 0
  const itemsById = { old: { id: 'old', kind: 'image', transform: { x: -500, y: 100, width: 1000, height: 900 } } }, requests = []
  const key = { canvasId: 'canvas', generation: 1 }
  const projection = { key, status: { phase: 'ready' }, viewport: { x: 0, y: 0, zoom: 1 }, document: { itemsById } }
  const env = { binding: { getProjectionState: () => projection, getViewportSize: () => ({ width: 1000, height: 800 }) }, runtime: { key, getStatus: () => ({ phase: 'ready', active: true }), itemCreation: { create(request) {
    const id = `node-${++creates}`; requests.push(request)
    const point = request.placement.intent.anchor.point, size = request.size
    itemsById[id] = { ...structuredClone(request.draft), id, transform: { x: point.x - size.width / 2, y: point.y - size.height / 2, ...size } }
    return { status: 'created', ref: { entityId: id } }
  } } } }
  const surface = { getClientRects: () => [1], __reactFiber$t: { dependencies: { firstContext: { memoizedValue: env } } } }
  const sandbox = { document: { querySelectorAll: selector => selector.startsWith('[role=') ? [surface] : [] }, location: { href: canvasURL }, __mojianPageRuntimeV1: { get: () => ({ accountOf: () => 'fixture' }) }, crypto: webcrypto, TextEncoder }
  vm.createContext(sandbox)
  return { run: vm.runInContext(`(${videoNodePage.toString()})`, sandbox), requests, itemsById }
}

test('整批节点按本站行列排成统一间距的网格，放在现有内容下方且互不重叠', async () => {
  const c = creation(), cells = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 2]]
  for (const [i, [row, col]] of cells.entries()) {
    const payload = { job: { id: 'job-' + i, title: String(i), batch: { id: 'batch', layout: true, row, col, shape: 'landscape', refs: true } }, canvasURL }
    const { plan } = await c.run('plan-node', payload)
    assert.equal((await c.run('create-planned-node', { ...payload, plan })).ok, true)
  }
  const points = c.requests.map(r => r.placement.intent.anchor.point)
  // 原点：现有内容左边界、底边下方留出参考图一行。
  assert.deepEqual(JSON.parse(JSON.stringify(points[0])), { x: -500 + 1280, y: 1000 + 960 + 4400 + 720 })
  assert.equal(points[1].x - points[0].x, 2560 + 320); assert.equal(points[2].x - points[1].x, 2880)
  assert.equal(points[3].y - points[0].y, 1440 + 480); assert.equal(points[3].x, points[0].x); assert.equal(points[4].x, points[2].x)
  assert.ok(c.requests.every(r => r.placement.intent.collision.type === 'allow-overlap' && r.placement.intent.anchor.alignment === 'center'))
  // 后续节点读取同批标记里的原点，不因已创建节点改变内容边界而漂移。
  assert.equal(new Set(c.requests.map(r => JSON.parse(r.draft.ext.mojian_cell_v1).oy)).size, 1)
})

test('没有布局信息的旧任务保持原落点方式', async () => {
  const c = creation(), payload = { job: { id: 'job', title: '1', batch: { id: 'batch' } }, canvasURL }
  const { plan } = await c.run('plan-node', payload)
  assert.equal(plan.cell, undefined)
  await c.run('create-planned-node', { ...payload, plan })
  assert.equal(c.requests[0].placement.intent.collision.type, 'avoid-overlap'); assert.equal(c.requests[0].draft.ext.mojian_cell_v1, undefined)
})


test('100 个原节点全部先调用，再等待回执；不会按准备上限 30 拆组', async () => {
  const c = canvas(), pending = [], entries = []
  for (let n = 0; n < 100; n++) {
    const id = String(n), node = c.add(id); entries.push(c.entry(id))
    node.controller.submit = () => new Promise(resolve => {
      pending.push(() => { node.item.asset.status = 'generating'; resolve() })
      if (pending.length === 100) queueMicrotask(() => pending.forEach(done => done()))
    })
  }
  const sent = await c.run('submit-all', { canvasURL, entries })
  assert.equal(pending.length, 100); assert.equal(sent.results.length, 100)
  assert.ok(sent.results.every(r => r.accepted))
})

test('组件正常返回但原节点没有受理证据，不标记受理、不重发', async () => {
  const c = canvas(), node = c.add('a'); let calls = 0
  node.controller.submit = () => { calls++; c.drafts.get(node.id).pendingRequest = 'unknown' }
  const sent = await c.run('submit-all', { canvasURL, entries: [c.entry('a')] })
  assert.equal(sent.results[0].accepted, false); assert.equal(sent.results[0].reason, 'no_receipt'); assert.equal(calls, 1)
})

test('组件拒绝只留下数字错误码，不泄露错误正文', async () => {
  const c = canvas(), node = c.add('a')
  node.controller.submit = () => Promise.reject(Object.assign(Error('secret prompt https://private/'), { code: 1234 }))
  const sent = await c.run('submit-all', { canvasURL, entries: [c.entry('a')] })
  assert.equal(sent.results[0].upstreamCode, '1234'); assert.ok(!JSON.stringify(sent).includes('secret'))
})

test('新批次使用一次原子许可；重入合并且全部 100 项同一次页面提交', async () => {
  const w = worker({ peers: Array.from({ length: 100 }, (_, n) => n ? String(n) : 'a') })
  w.job.batch.submitAll = true; let permits = 0
  w.io.authorize = async request => {
    permits++; assert.equal(request.entries.length, 100)
    assert.ok(Object.values(w.store.batchCheckpoints).every(c => c.local.intent && c.local.submitPermit === request.permit))
    return { dispatch: true }
  }
  assert.deepEqual(await Promise.all([submitGroup(w.job, w.io), submitGroup(w.job, w.io)]), ['sent', 'sent'])
  assert.equal(permits, 1); assert.equal(w.log.filter(e => e[1] === 'submit-all').length, 1)
  assert.equal(w.log.find(e => e[1] === 'submit-all')[2].length, 100)
  assert.equal(w.log.filter(e => e[2] === 'submitting').length, 0)
})

test('原子许可明确拒绝撤销整组意图；断线和重放保留整组意图且不发出', async () => {
  for (const scenario of ['refused', 'lost', 'replayed']) {
    const w = worker(); w.job.batch.submitAll = true
    w.io.authorize = async () => { if (scenario === 'replayed') return { dispatch: false }; throw Object.assign(Error('gate'), { code: scenario === 'refused' ? 60045 : 0 }) }
    assert.equal(await submitGroup(w.job, w.io), scenario === 'refused' ? 'wait' : 'uncertain')
    assert.ok(Object.values(w.store.batchCheckpoints).every(c => c.local.intent === (scenario !== 'refused')))
    assert.ok(!w.log.some(e => e[1] === 'submit-all'))
  }
})

test('新批次逐项停止重试，新失败 ID 与页面刷新均保留退避', async () => {
  const c = canvas(), winner = c.add('a', { status: 'success', uri: 'video' }), node = c.add('b', { status: 'fail', code: '3' })
  const payload = { canvasURL, batchId: 'batch', retryEach: true, left: 1, entries: ['a', 'b'].map(c.entry) }
  let result = await c.run('retry-sync', payload)
  assert.equal(result.closed, false); assert.equal(result.nodes[node.id].retries, 1); assert.equal(result.nodes[winner.id].retries, 0)
  node.item.asset.generationTask.creationTaskId = 'new-failure'
  result = await c.run('retry-sync', payload); assert.equal(result.nodes[node.id].retries, 1)
  const backoff = JSON.parse(JSON.stringify(result.nodes[node.id].backoff))
  c.sandbox.__mojianBatchRetryV1 = undefined
  payload.entries[1].backoff = backoff
  result = await c.run('retry-sync', payload); assert.equal(result.nodes[node.id].retries, 0)
  c.elapse(8000)
  result = await c.run('retry-sync', payload); assert.equal(result.nodes[node.id].retries, 1); assert.equal(result.nodes[node.id].backoff.failures, 2)
  assert.equal(result.nodes[node.id].backoff.nextAt - backoff.nextAt, 15000)
})
