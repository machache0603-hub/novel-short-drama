import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceDirectReference } from '../doubao-browser/direct-reference.js'
import { advanceVideoPreparation } from '../doubao-browser/video-pipeline.js'

function fixture() {
  const job = { id: 'one', references: [{ assetId: 'image' }] }
  let saved = { canvasNodeId: 'node', canvasSessionURL: 'https://www.doubao.com/chat/123', videoStep: 'references', referenceIndex: 0 }
  const calls = [], ticket = { id: 'upload-one', url: 'https://tos-hl-x.snssdk.com/upload/v1/service/image', authorization: 'file-only', sha256: 'sha', uri: 'service/image', sessionKey: 'browser-only', ownerHash: 'owner' }
  let phase = 'none'
  const io = {
    save: async value => { saved = structuredClone(value) }, progress: async () => {}, confirmActive: async () => {},
    page: async (command, p) => { calls.push(command); if (command === 'prepare' && p.savedTicket) assert.equal(p.savedTicket.id, ticket.id); return { ok: true, ticket } },
    api: async (path, body, method) => {
      calls.push(method + ' ' + path)
      if (path.endsWith('/metadata')) return { sha256: 'sha', size: 1000, mime: 'image/png', preview: 'small-preview' }
      if (method === 'PUT') { assert.deepEqual(Object.keys(body).sort(), ['authorization', 'id', 'sha256', 'url']); phase = 'uploading' }
      return phase === 'none' ? { phase } : { phase, id: ticket.id, sha256: 'sha' }
    },
    checkReference: async () => { calls.push('check') }, release: async () => { calls.push('release') },
  }
  return { job, io, calls, get local() { return saved }, complete: () => { phase = 'uploaded' }, uncertain: () => { phase = 'uncertain' } }
}

test('素材直传仅读取元数据，上传后绑定原节点并清理授权', async () => {
  const f = fixture()
  await advanceDirectReference(f.job, f.local, f.io)
  assert.equal(f.local.referenceIndex, 0)
  assert.equal(f.local.directReference.ticket.id, 'upload-one')
  f.complete()
  await advanceDirectReference(f.job, f.local, f.io)
  assert.equal(f.calls.filter(s => s.startsWith('PUT ')).length, 1)
  assert.equal(f.calls.filter(s => s.endsWith('/metadata')).length, 1)
  assert.deepEqual(f.calls.slice(-4), ['commit', 'bind', 'check', 'release'])
  assert.equal(f.local.directReference, null)
  assert.equal(f.local.referenceIndex, 1)
})

test('上传回执不确定时只核对原对象，不重新上传或回落本机', async () => {
  const f = fixture()
  await advanceDirectReference(f.job, f.local, f.io)
  f.uncertain()
  const call = f.io.page
  f.io.page = async (...args) => args[0] === 'commit' ? { ok: false, code: 'direct_reference_upload' } : call(...args)
  await assert.rejects(advanceDirectReference(f.job, f.local, f.io), /direct_reference_upload/)
  assert.equal(f.calls.filter(s => s.startsWith('PUT ')).length, 1)
  assert.equal(f.local.referenceIndex, 0)
  assert.equal(f.local.directReference.ticket.id, 'upload-one')
})

test('停止后不会绑定；旧上传意图只检查，未上传的新任务使用直传', async () => {
  const f = fixture()
  f.io.confirmActive = async () => { throw new Error('stopped') }
  await assert.rejects(advanceDirectReference(f.job, f.local, f.io))
  assert.equal(f.calls.includes('bind'), false)
  let direct = 0, reads = 0, checked = 0
  const io = { report: async () => {}, save: async () => {}, confirmActive: async () => {}, directReference: async l => { direct++; return l }, readReference: async () => { reads++ }, call: async command => { assert.equal(command, 'check-reference'); checked++; return { ok: true } } }
  await advanceVideoPreparation(f.job, f.local, io)
  await advanceVideoPreparation(f.job, { ...f.local, uploadIntent: 0 }, io)
  assert.equal(direct, 1); assert.equal(reads, 0); assert.equal(checked, 1)
})
