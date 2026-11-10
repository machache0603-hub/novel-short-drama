import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { webcrypto } from 'node:crypto'
import { videoNodePage } from '../doubao-browser/video-node-page.js'
import { advanceVideoPreparation } from '../doubao-browser/video-pipeline.js'

function fixture() {
  let account = 'fixture', ready = true, lost = false, creates = 0
  const requests = new Map(), itemsById = {}, key = { canvasId: 'canvas', generation: 1 }
  const projection = { key, status: { phase: 'ready' }, viewport: { x: 0, y: 0, zoom: 1 }, document: { itemsById } }
  const binding = () => ({ getProjectionState: () => projection, getViewportSize: () => ({ width: 1000, height: 800 }) })
  const env = { binding: binding(), runtime: { key, getStatus: () => ({ phase: ready ? 'ready' : 'loading', active: true }), itemCreation: { create(request) {
    let id = requests.get(request.requestId)
    if (!id) { id = `node-${++creates}`; requests.set(request.requestId, id); itemsById[id] = { ...structuredClone(request.draft), id } }
    if (lost) { lost = false; throw Error('lost reply') }
    return { status: 'created', ref: { entityId: id } }
  } } } }
  const surface = { getClientRects: () => [1], __reactFiber$test: { dependencies: { firstContext: { memoizedValue: env } } } }
  const sandbox = { document: { querySelectorAll: selector => selector.startsWith('[role=') ? [surface] : [] }, location: { href: 'https://www.doubao.com/chat/123' }, __mojianPageRuntimeV1: { get: () => ({ accountOf: () => account }) }, crypto: webcrypto, TextEncoder }
  vm.createContext(sandbox)
  const run = vm.runInContext(`(${videoNodePage.toString()})`, sandbox)
  const payload = i => ({ job: { id: 'job-' + i, title: String(70 + i), batch: { id: 'batch' } }, canvasURL: sandbox.location.href })
  return { run, payload, itemsById, env, get creates() { return creates }, loading: () => { ready = false }, loaded: () => { ready = true }, lose: () => { lost = true }, refresh: () => { env.binding = binding() }, switchAccount: () => { account = 'other' } }
}

test('100 个独立视频草稿保持名称和持久标记，重复恢复不新增或生成', async () => {
  const f = fixture(), ids = new Set()
  for (let i = 0; i < 100; i++) {
    const p = f.payload(i), planned = await f.run('plan-node', p)
    assert.equal(planned.ok, true)
    const made = await f.run('create-planned-node', { ...p, plan: planned.plan })
    assert.equal(made.ok, true); ids.add(made.nodeId)
    assert.equal(f.itemsById[made.nodeId].title, String(70 + i))
    assert.equal(f.itemsById[made.nodeId].asset.status, 'init')
    f.refresh()
    assert.equal((await f.run('recover-planned-node', { ...p, plan: planned.plan })).nodeId, made.nodeId)
  }
  assert.equal(ids.size, 100); assert.equal(f.creates, 100)
})

test('创建回执丢失从持久标记恢复；刷新后缺失标记不会重建', async () => {
  const f = fixture(), p = f.payload(0), { plan } = await f.run('plan-node', p)
  f.lose()
  const failed = await f.run('create-planned-node', { ...p, plan })
  assert.equal(failed.nodeCreationDispatched, true)
  f.refresh()
  assert.equal((await f.run('recover-planned-node', { ...p, plan })).nodeId, 'node-1')
  delete f.itemsById['node-1']
  assert.equal((await f.run('recover-planned-node', { ...p, plan })).code, 'node_creation_unconfirmed')
  assert.equal(f.creates, 1)
})

test('创建前就绪失败明确未执行；账号和节点身份变化禁止接管', async () => {
  const f = fixture(), p = f.payload(0), { plan } = await f.run('plan-node', p)
  f.loading()
  const result = await f.run('create-planned-node', { ...p, plan })
  assert.equal(result.nodeCreationDispatched, false); assert.equal(result.code, 'controls_not_ready'); assert.equal(f.creates, 0)
  f.loaded()
  await f.run('create-planned-node', { ...p, plan })
  f.itemsById['node-1'].asset.status = 'success'
  assert.equal((await f.run('recover-planned-node', { ...p, plan })).code, 'node_creation_unconfirmed')
  f.switchAccount()
  assert.equal((await f.run('recover-planned-node', { ...p, plan })).code, 'node_creation_unconfirmed')
  assert.equal(f.creates, 1)
})

test('编排只清除明确未创建的意图；通信丢失保留计划且只恢复', async () => {
  for (const lost of [false, true]) {
    let local = { jobId: 'job', canvasSessionURL: 'https://www.doubao.com/chat/123' }, attempts = 0
    const calls = [], job = { id: 'job', references: [] }
    const io = { plannedNodes: true, confirmActive: async () => {}, save: async v => { local = structuredClone(v) }, call: async command => {
      calls.push(command)
      if (command === 'plan-node') return { ok: true, plan: { marker: 'one' } }
      if (command === 'create-planned-node' && attempts++ === 0) {
        if (lost) throw Error('connection dropped')
        return { ok: false, code: 'controls_not_ready', nodeCreationDispatched: false }
      }
      return { ok: true, nodeId: 'one' }
    } }
    await assert.rejects(advanceVideoPreparation(job, structuredClone(local), io))
    assert.equal(local.nodeCreateIntent, lost)
    await advanceVideoPreparation(job, structuredClone(local), io)
    assert.equal(local.canvasNodeId, 'one')
    assert.equal(calls.filter(c => c === 'create-planned-node').length, lost ? 1 : 2)
    assert.equal(calls.includes('recover-planned-node'), lost)
    assert.equal(calls.includes('commit'), false)
  }
})
