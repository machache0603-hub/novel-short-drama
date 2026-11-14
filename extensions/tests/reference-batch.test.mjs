import test from 'node:test'
import assert from 'node:assert/strict'
import { advanceBatchReferences } from '../doubao-browser/reference-batch.js'

function fixture() {
  const job = { id: 'job', batch: { id: 'batch' }, referenceMode: 'canvas-v1', references: [0, 1, 2].map(i => ({ assetId: String(i), sha256: 'hash-' + i })) }
  let local = { jobId: job.id, canvasNodeId: 'node', canvasSessionURL: 'https://www.doubao.com/chat/123', referenceIndex: 0, nativeReferences: [] }, active = 0, max = 0
  const phases = {}, uploads = [], bindings = [], images = new Map()
  const io = { confirmActive: async () => {}, progress: async () => {}, save: async v => { await Promise.resolve(); local = structuredClone(v) },
    api: async (path, _body, method) => {
      const id = path.split('/references/')[1].split('/')[0]
      if (path.endsWith('/metadata')) return { sha256: 'hash-' + id }
      if (method === 'PUT') { uploads.push(id); phases[id] = 'uploading'; max = Math.max(max, ++active) }
      return { phase: phases[id] || 'none', id: 'ticket-' + id, sha256: 'hash-' + id }
    },
    page: async (command, p) => ({ ok: true, ticket: { id: 'ticket-' + p.index, sha256: p.meta.sha256 }, resource: { uri: 'image-' + p.index } }),
    native: async (command, p) => {
      if (command === 'find-image') return { ok: true, binding: images.get(p.index) }
      if (command === 'plan-image') return { ok: true, plan: { index: p.index } }
      if (command === 'bind-image') { const b = { assetId: String(p.index), sha256: 'hash-' + p.index, itemId: 'image-' + p.index }; images.set(p.index, b); bindings.push(p.index); return { ok: true, binding: b } }
    },
    checkReference: async index => { assert.equal(local.nativeReferences.length, index + 1) }, release: async () => {},
  }
  return { job, io, get local() { return structuredClone(local) }, get max() { return max }, uploads, bindings, complete: i => { phases[i] = 'uploaded'; active-- } }
}

test('全部参考图乱序上传，引用按顺序绑定，刷新保留每个上传回执', async () => {
  const f = fixture()
  await advanceBatchReferences(f.job, f.local, f.io)
  assert.deepEqual(f.uploads, ['0', '1', '2']); assert.deepEqual(f.bindings, [])
  assert.equal(Object.keys(f.local.referenceTransfers).length, 3)
  f.complete(1)
  await advanceBatchReferences(f.job, JSON.parse(JSON.stringify(f.local)), f.io)
  assert.deepEqual(f.bindings, [])
  f.complete(0)
  await advanceBatchReferences(f.job, f.local, f.io)
  assert.deepEqual(f.bindings, [0, 1])
  await advanceBatchReferences(f.job, f.local, f.io)
  assert.deepEqual(f.bindings, [0, 1]); assert.deepEqual(f.uploads, ['0', '1', '2'])
  f.complete(2)
  await advanceBatchReferences(f.job, f.local, f.io)
  assert.deepEqual(f.bindings, [0, 1, 2]); assert.equal(f.local.referenceIndex, 3)
  assert.equal(f.max, 3); assert.deepEqual(f.local.referenceTransfers, {})
})

test('一个上传失败不丢另一个槽的意图，恢复不重复上传', async () => {
  const f = fixture(), api = f.io.api
  let lost = true
  f.io.api = async (...args) => {
    const result = await api(...args)
    if (args[2] === 'PUT' && args[0].includes('/0/') && lost) { lost = false; throw Error('lost response') }
    return result
  }
  await assert.rejects(advanceBatchReferences(f.job, f.local, f.io))
  assert.equal(Object.keys(f.local.referenceTransfers).length, 3)
  await advanceBatchReferences(f.job, f.local, f.io)
  assert.deepEqual(f.uploads, ['0', '1', '2'])
})

test('普通单项也并发传送全部同名不同图，绑定保持原序号',async()=>{
  const f=fixture();delete f.job.batch
  for(const ref of f.job.references)ref.name='同名.png'
  await advanceBatchReferences(f.job,f.local,f.io)
  assert.deepEqual(f.uploads,['0','1','2']);assert.equal(f.max,3)
  f.complete(2);f.complete(0);f.complete(1)
  await advanceBatchReferences(f.job,f.local,f.io)
  assert.deepEqual(f.bindings,[0,1,2]);assert.deepEqual(f.local.nativeReferences.map(value=>value.sha256),['hash-0','hash-1','hash-2'])
})
