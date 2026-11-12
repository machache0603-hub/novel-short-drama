import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvasRecovery, pendingCanvasEffect } from '../doubao-browser/canvas-recovery.js'

const url = 'https://www.doubao.com/chat/123'
function fixture() {
  let time = 100, reloads = 0, inspections = 0, reads = 0
  const job = { id: 'job', attempt: 1, phase: 'preparing', deviceId: 'device', pool: true, canvasCache: { url }, target: { canvasUrl: url, nodeId: 'node' } }
  const local = { jobId: job.id, attempt: 1, tabId: 7, canvasSessionURL: url, canvasNodeId: 'node', nodeCreateIntent: true, targetReported: true, videoStep: 'parameters' }
  const state = { config: { origin: 'https://fixture.example', token: 'fixture' }, currentJob: job, local, canvasCreation: { jobId: job.id, phase: 'ready', sessionURL: url } }
  const storage = { get: async keys => Object.fromEntries(keys.map(k => [k, structuredClone(state[k])])), set: async values => Object.assign(state, structuredClone(values)) }
  const io = { now: () => time, getTab: async () => ({ id: 7, url, status: 'complete' }), readJob: async j => { reads++; return structuredClone(j) }, inspect: async () => { inspections++; return { safe: true } }, reload: async () => { reloads++ } }
  let worker = createCanvasRecovery(storage, io)
  const note = () => worker.note(job, local, { code: 'node_component_unavailable', step: 'configure' })
  return { job, local, state, io, storage, note, get worker() { return worker }, restart: () => { worker = createCanvasRecovery(storage, io) }, time: value => { time = value }, get reloads() { return reloads }, get inspections() { return inspections }, get reads() { return reads },
    ready: async () => { await note(); time += 15000; await note() } }
}

test('正常路径不查询任务、不检查刷新、不增加等待', async () => {
  const f = fixture(); await f.worker.process()
  assert.equal(f.reads, 0); assert.equal(f.inspections, 0); assert.equal(f.reloads, 0)
  assert.equal(f.state.canvasRecoveries, undefined)
})
test('并发故障只刷新原页面一次，意图先持久保存，检查点保留', async () => {
  const f = fixture(), original = structuredClone(f.local)
  await f.ready()
  f.io.reload = async id => { assert.equal(id, 7); assert.equal(Object.values(f.state.canvasRecoveries)[0].reloadCount, 1); f.io.reload = async () => assert.fail('duplicate reload') }
  await Promise.all(Array.from({ length: 100 }, () => f.worker.process()))
  assert.equal(Object.values(f.state.canvasRecoveries)[0].status, 'checking')
  assert.deepEqual(f.state.local, original)
  await f.note(); await f.worker.process()
  f.restart(); await f.note(); await f.worker.process()
  assert.equal(Object.values(f.state.canvasRecoveries)[0].reloadCount, 1)
})
test('刷新回执丢失和工作器重启不会补发刷新', async () => {
  const f = fixture(); await f.ready()
  let attempted = 0; f.io.reload = async () => { attempted++; throw Error('lost reply') }
  await f.worker.process(); f.restart(); await f.note(); await f.worker.process()
  assert.equal(attempted, 1); assert.equal(Object.values(f.state.canvasRecoveries)[0].status, 'reloading')
})
test('尚未到阈值或已超过三分钟预算均不刷新', async () => {
  for (const time of [1000, 180100]) {
    const f = fixture(); await f.note(); f.time(time); await f.note(); await f.worker.process(); assert.equal(f.reloads, 0)
  }
})
test('所有原始写 Promise 必须收束，外层超时不能释放刷新屏障', async () => {
  const f = fixture(); await f.ready()
  let finish
  const write = f.worker.track(7, 'write', () => new Promise(resolve => { finish = resolve }))
  await Promise.resolve(); await f.worker.process(); assert.equal(f.reloads, 0)
  finish('confirmed'); await write; await f.worker.process(); assert.equal(f.reloads, 1)
})
test('只读探针可被刷新淘汰，迟到回执不能跨恢复代次生效', async () => {
  const f = fixture(); await f.ready()
  let finish
  const read = f.worker.track(7, 'read', () => new Promise(resolve => { finish = resolve }))
  const rejected = assert.rejects(read, { code: 60045 })
  await Promise.resolve(); await f.worker.process(); assert.equal(f.reloads, 1)
  finish({ ready: true }); await rejected
})
test('同页任一任务存在未确认创建、上传、提交或回传均阻止刷新', async () => {
  const mutations = [
    { local: { canvasNodeId: '', nodeCreateIntent: true } },
    { local: { nodeCreateIntent: true, targetReported: false } },
    { local: { nodeCreateIntent: false, canvasNodeId: 'wrong-node' } },
    { job: { target: { nodeId: 'node', canvasUrl: url + '9' } } },
    { local: { intent: true } }, { job: { submissionStarted: true } }, { job: { sessionUrl: url } },
    { local: { uploadIntent: 0, referenceIndex: 0 } },
    { local: { referenceTransfers: { 0: { ticket: { id: 'ticket' } } } } },
    { local: { directReference: { ready: true, nativePlan: { id: 'plan' }, assetId: 'image' } } },
    { local: { transferring: true } }, { local: { transfer: { state: 'active' } } },
  ]
  for (const patch of mutations) {
    const f = fixture(); await f.ready()
    f.state.batchCheckpoints = { peer: { job: { ...f.job, ...patch.job, id: 'peer' }, local: { ...f.local, ...patch.local, jobId: 'peer' } } }
    await f.worker.process(); assert.equal(f.reloads, 0, JSON.stringify(patch))
    assert.equal((await f.note()).reason, 'refresh_blocked')
  }
})
test('已确认节点创建和已完成上传不会永久阻止恢复', () => {
  const f = fixture()
  assert.equal(pendingCanvasEffect({ job: f.job, local: f.local }), false)
  assert.equal(pendingCanvasEffect({ job: f.job, local: { ...f.local, directReference: { ready: true, ticket: { id: 'original' } } } }), false)
})
test('只有会话地址的未知画布创建不能被当成已经完成', () => {
  const job = { id: 'creating', phase: 'preparing' }, local = { jobId: job.id }
  assert.equal(pendingCanvasEffect({ job, local, canvasCreation: { phase: 'checking', selectIntent: true, sessionURL: url } }), true)
  assert.equal(pendingCanvasEffect({ job, local, canvasCreation: { phase: 'checking', selectIntent: true, completedAt: 100, sessionURL: url } }), false)
})
test('页面安全探针拒绝人工草稿、找不到原节点或运行中内容时保留现场', async () => {
  const f = fixture(); await f.ready(); f.io.inspect = async () => ({ safe: false })
  await f.worker.process(); assert.equal(f.reloads, 0)
  assert.equal((await f.note()).reason, 'refresh_blocked')
})
test('取消、暂停、换号、换页或最后许可核对失败均不刷新', async () => {
  for (const phase of ['attention', 'stopped', 'submitting']) {
    const f = fixture(); await f.ready(); f.io.readJob = async j => ({ ...j, phase })
    await f.worker.process(); assert.equal(f.reloads, 0, phase)
  }
  for (const kind of ['url', 'cancelLate', 'attempt', 'device']) {
    const f = fixture(); await f.ready(); let reads = 0
    if (kind === 'url') f.io.getTab = async () => ({ url: url + '9', status: 'complete' })
    f.io.readJob = async j => { reads++; return { ...j, ...(kind === 'cancelLate' && reads > 1 ? { phase: 'stopped' } : {}), ...(kind === 'attempt' ? { attempt: 2 } : {}), ...(kind === 'device' ? { deviceId: 'other' } : {}) } }
    await f.worker.process(); assert.equal(f.reloads, 0, kind)
  }
})
test('无节点任务使用候选原地址恢复，不把网站故障认成视频已提交', async () => {
  const f = fixture(); f.job.target = undefined
  Object.assign(f.local, { canvasSessionURL: undefined, canvasNodeId: undefined, nodeCreateIntent: undefined })
  f.state.canvasCreation = { phase: 'checking', candidates: [url], preferredURL: url }
  await f.worker.note(f.job, f.local, { code: 'page_changed', reason: 'canvas_runtime_not_ready' }, f.state.canvasCreation)
  f.time(15100)
  await f.worker.note(f.job, f.local, { code: 'page_changed', reason: 'canvas_runtime_not_ready' }, f.state.canvasCreation)
  await f.worker.process(); assert.equal(f.reloads, 1); assert.equal(f.local.intent, undefined)
})
