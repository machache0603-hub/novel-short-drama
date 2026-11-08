import test from 'node:test'
import assert from 'node:assert/strict'
import { advanceVideoPreparation } from '../doubao-browser/video-pipeline.js'

function fixture() {
  const job = { id: 'br_one', references: [{ assetId: 'a' }, { assetId: 'b' }] }
  let saved = { jobId: job.id, canvasSessionURL: 'https://www.doubao.com/chat/123' }
  const events = [], calls = []
  const io = {
    save: async local => { saved = structuredClone(local) },
    confirmActive: async () => {},
    readReference: async ref => ({ base64: ref.assetId, mime: 'image/png' }),
    report: async (phase, data) => events.push({ phase, ...data }),
    call: async (command, payload) => {
      calls.push({ command, payload, saved: structuredClone(saved) })
      return { ok: true, nodeId: 'owned-node', accepted: true }
    },
  }
  return { job, io, calls, events, get local() { return saved } }
}

test('native draft is reconciled before durable submit intent, never after an unknown click', async () => {
  const f = fixture()
  f.job.referenceMode = 'canvas-v1'
  f.io.call = async (command, payload) => {
    f.calls.push({ command, payload, saved: structuredClone(f.local) })
    if (command === 'commit') throw Error('lost reply')
    return { ok: true }
  }
  await f.io.save({ ...f.local, canvasNodeId: 'owned-node', targetReported: true, referenceIndex: 2, videoStep: 'submit' })
  await assert.rejects(advanceVideoPreparation(f.job, f.local, f.io))
  assert.deepEqual(f.calls.map(c => c.command), ['prepare-prompt', 'verify', 'commit'])
  assert.ok(!f.calls[0].saved.intent)
  assert.equal(f.calls[2].saved.intent, true)
  await advanceVideoPreparation(f.job, f.local, f.io)
  assert.equal(f.calls.length, 3)
})

test('pins one video node and orders references, durable intent and one submit', async () => {
  const f = fixture()
  for (let i = 0; i < 10; i++) await advanceVideoPreparation(f.job, f.local, f.io)
  assert.deepEqual(f.calls.map(c => c.command), ['check-canvas', 'create-node', 'configure', 'upload-reference', 'upload-reference', 'prepare-prompt', 'verify', 'commit'])
  assert.equal(f.calls[1].saved.nodeCreateIntent, true)
  assert.equal(f.calls.at(-1).saved.intent, true)
  assert.deepEqual(f.calls.filter(c => c.command === 'upload-reference').map(c => c.payload.index), [0, 1])
  assert.ok(f.calls.slice(2).every(c => c.payload.nodeId === 'owned-node'))
  assert.deepEqual(f.events.map(e => e.phase), ['preparing', 'submitting', 'accepted'])
  assert.equal(f.local.sessionURL, f.local.canvasSessionURL)
})

test('lost upload acknowledgment only checks the existing reference; never uploads twice', async () => {
  const f = fixture()
  await advanceVideoPreparation(f.job, f.local, f.io)
  await advanceVideoPreparation(f.job, f.local, f.io)
  const original = f.io.call
  f.io.call = async (command, payload) => {
    const result = await original(command, payload)
    if (command === 'upload-reference') throw new Error('response lost')
    return result
  }
  await assert.rejects(advanceVideoPreparation(f.job, f.local, f.io))
  assert.equal(f.local.uploadIntent, 0)
  f.io.call = original
  await advanceVideoPreparation(f.job, f.local, f.io)
  assert.equal(f.calls.filter(c => c.command === 'upload-reference').length, 1)
  assert.equal(f.calls.at(-1).command, 'check-reference')
  assert.equal(f.local.referenceIndex, 1)
})

test('lost node or submit response cannot duplicate nodes or generation', async () => {
  for (const failed of ['create-node', 'commit']) {
    const f = fixture(), original = f.io.call
    f.io.call = async (command, payload) => { const result = await original(command, payload); if (command === failed) throw new Error('lost'); return result }
    let rejected = false
    for (let i = 0; i < 10; i++) {
      try { await advanceVideoPreparation(f.job, f.local, f.io) } catch { rejected = true; break }
    }
    assert.equal(rejected, true)
    f.io.call = original
    for (let i = 0; i < 5; i++) await advanceVideoPreparation(f.job, f.local, f.io)
    assert.equal(f.calls.filter(c => c.command === failed).length, 1)
    if (failed === 'create-node') assert.ok(f.calls.some(c => c.command === 'recover-node'))
    else assert.equal(f.local.intent, true)
  }
})

test('an editor readiness failure keeps the already checkpointed node across restart', async () => {
  const f = fixture(), original = f.io.call
  await advanceVideoPreparation(f.job, f.local, f.io)
  assert.equal(f.local.canvasNodeId, 'owned-node')
  f.io.call = async (command, payload) => {
    await original(command, payload)
    return { ok: false, code: 'page_changed', step: 'select-video-node' }
  }
  await assert.rejects(advanceVideoPreparation(f.job, structuredClone(f.local), f.io), error => error.step === 'select-video-node')
  assert.equal(f.local.canvasNodeId, 'owned-node')
  assert.equal(f.local.videoStep, 'parameters')
  assert.equal(f.local.intent, undefined)
  f.io.call = original
  await advanceVideoPreparation(f.job, structuredClone(f.local), f.io)
  assert.equal(f.local.videoStep, 'references')
  assert.equal(f.calls.filter(c => c.command === 'create-node').length, 1)
  assert.equal(f.events.filter(e => e.phase !== 'preparing').length, 0)
})

test('stopped task and failed parameter verification never submit', async () => {
  const f = fixture()
  f.io.confirmActive = async () => { throw new Error('stopped') }
  await assert.rejects(advanceVideoPreparation(f.job, f.local, f.io), /stopped/)
  assert.equal(f.calls.length, 0)
  f.io.confirmActive = async () => {}
  await advanceVideoPreparation(f.job, f.local, f.io)
  f.io.call = async () => ({ ok: false, code: 'parameters' })
  await assert.rejects(advanceVideoPreparation(f.job, f.local, f.io), /parameters/)
  assert.equal(f.local.intent, undefined)
  assert.equal(f.events.filter(e => e.phase !== 'preparing').length, 0)
})

test('pending download does not set upload intent; failed read keeps the original node', async () => {
  const f = fixture()
  await advanceVideoPreparation(f.job, f.local, f.io); await advanceVideoPreparation(f.job, f.local, f.io)
  f.io.readReference = async () => null
  await advanceVideoPreparation(f.job, f.local, f.io)
  assert.equal(f.local.uploadIntent, undefined)
  f.io.readReference = async () => { throw Error('reference_timeout') }
  await assert.rejects(advanceVideoPreparation(f.job, f.local, f.io), e => e.message === 'reference_timeout' && e.step === 'read-reference' && e.referenceNumber === 1)
  assert.equal(f.local.canvasNodeId, 'owned-node')
  assert.equal(f.calls.filter(c => c.command === 'upload-reference').length, 0)
  assert.equal(f.events.filter(e => e.phase !== 'preparing').length, 0)
})

test('only explicit pre-dispatch failure allows retrying an upload', async () => {
  const f = fixture(), original = f.io.call
  await advanceVideoPreparation(f.job, f.local, f.io); await advanceVideoPreparation(f.job, f.local, f.io)
  f.io.call = async (command, payload) => command === 'upload-reference' ? { ok: false, code: 'editor_not_ready', uploadDispatched: false } : original(command, payload)
  await assert.rejects(advanceVideoPreparation(f.job, f.local, f.io), /editor_not_ready/)
  assert.equal(f.local.uploadIntent, null)
  f.io.call = original
  await advanceVideoPreparation(f.job, f.local, f.io)
  assert.equal(f.local.referenceIndex, 1)
  assert.equal(f.calls.filter(c => c.command === 'create-node').length, 1)
  assert.equal(f.events.filter(e => e.phase !== 'preparing').length, 0)
})

test('explicit moderation retry restores the pinned node and submits once, including lost commit replies', async () => {
  const f = fixture(), original = f.io.call
  f.job.retryOf = 'br_rejected'
  f.job.target = { nodeId: 'rejected-node', canvasUrl: f.local.canvasSessionURL }
  f.job.retryGenerationKey = 'a'.repeat(64)
  let restores = 0, verifies = 0
  f.io.restoreRetryNode = async p => { restores++; assert.equal(p.nodeId, 'rejected-node'); return { ok: true } }
  f.io.verifyRetryNode = async p => { verifies++; assert.equal(p.nodeId, 'rejected-node'); return { ok: true } }
  f.io.call = async (command, p) => { const r = await original(command, p); if (command === 'commit') throw Error('lost reply'); return r }
  let failed = false
  for (let i = 0; i < 12; i++) {
    try { await advanceVideoPreparation(f.job, f.local, f.io) } catch { failed = true; break }
  }
  assert.equal(failed, true); assert.equal(restores, 1); assert.ok(verifies > 1)
  assert.ok(f.calls.every(c => c.payload.nodeId === 'rejected-node'))
  assert.equal(f.calls.filter(c => c.command === 'create-node').length, 0)
  assert.equal(f.calls.filter(c => c.command === 'commit').length, 1)
  for (let i = 0; i < 4; i++) await advanceVideoPreparation(f.job, structuredClone(f.local), f.io)
  assert.equal(f.calls.filter(c => c.command === 'commit').length, 1)
  assert.equal(f.events.filter(e => e.phase === 'submitting').length, 1)
})

test('missing or changed rejected node never creates a replacement or sends', async () => {
  const f = fixture()
  f.job.retryOf = 'br_rejected'
  f.job.retryGenerationKey = 'a'.repeat(64)
  f.job.target = { nodeId: 'deleted-node', canvasUrl: f.local.canvasSessionURL }
  f.io.restoreRetryNode = async () => ({ ok: false, code: 'uncertain' })
  await advanceVideoPreparation(f.job, f.local, f.io)
  await assert.rejects(advanceVideoPreparation(f.job, f.local, f.io), /uncertain/)
  assert.equal(f.calls.length, 0)
  assert.equal(f.events.some(e => e.phase === 'submitting'), false)
})

test('server node receipt prevents duplicate creation after local storage loss', async () => {
  const f = fixture()
  f.job.target = { nodeId: 'existing-node', canvasUrl: f.local.canvasSessionURL }
  await advanceVideoPreparation(f.job, f.local, f.io)
  assert.equal(f.local.canvasNodeId, 'existing-node')
  assert.equal(f.calls.length, 0)
})
