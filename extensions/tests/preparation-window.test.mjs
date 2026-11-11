import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { preparationJobs, preparationScopes, runPreparationWindow } from '../doubao-browser/preparation-window.js'
import { advanceVideoPreparation } from '../doubao-browser/video-pipeline.js'

const url = 'https://www.doubao.com/chat/12345'
const makeJobs = () => Array.from({ length: 3 }, (_, i) => ({ id: `j${i}`, attempt: 1, phase: 'preparing', deviceId: 'device', workflowId: 'wf', batch: { id: 'batch', command: 'prepare', order: i }, canvasCache: { url }, references: [{ assetId: 'shared', sha256: 'a'.repeat(64) }] }))
function fixture(jobs = makeJobs()) {
  const config = { token: 'fixture', origin: 'https://canvas.example' }
  const state = { config, currentJob: jobs[0], local: { jobId: jobs[0].id, attempt: 1, canvasSessionURL: url, canvasNodeId: 'remote-0' } }
  const storage = { get: async keys => { await wait(1); return Object.fromEntries(keys.map(k => [k, structuredClone(state[k])])) }, set: async values => { await wait(1); Object.assign(state, structuredClone(values)) } }
  const scopes = preparationScopes(storage, config, jobs)
  return { state, storage, scopes, jobs, config }
}

test('peer checkpoints merge concurrent writes without replacing the current task or another peer', async () => {
  const { state, scopes, jobs } = fixture()
  await Promise.all(jobs.map(j => scopes.scope(j).init()))
  await Promise.all(jobs.map(async j => {
    const s = scopes.scope(j), { local } = await s.read()
    await s.save({ ...local, canvasNodeId: `remote-${j.id}`, intent: true })
    await s.set({ canvasCreation: { jobId: j.id, phase: 'ready' } })
  }))
  assert.equal(state.local.jobId, 'j0'); assert.equal(state.local.canvasNodeId, 'remote-j0')
  for (const job of jobs) {
    const saved = state.batchCheckpoints[`${job.id}:1`]
    assert.equal(saved.local.canvasNodeId, `remote-${job.id}`); assert.equal(saved.local.intent, true)
    assert.equal(saved.canvasCreation.jobId, job.id); assert.equal(saved.job.id, job.id)
  }
  const restored = preparationScopes({ get: async keys => Object.fromEntries(keys.map(k => [k, structuredClone(state[k])])), set: async v => Object.assign(state, v) }, state.config, jobs)
  assert.equal((await restored.scope(jobs[2]).read()).local.intent, true)
})

test('changed pairing, newer resume, wrong attempt and full checkpoint store reject stale writes', async () => {
  for (const change of [
    f => { f.state.config = { ...f.config, token: 'new' } },
    f => { f.state.batchCheckpoints['j1:1'].local.batchResume = 2 },
    f => { f.state.batchCheckpoints['j1:1'].local.attempt = 3 },
  ]) {
    const f = fixture(); await f.scopes.scope(f.jobs[1]).init(); change(f)
    await assert.rejects(f.scopes.scope(f.jobs[1]).init(), { code: 60045 })
  }
  const f = fixture(); f.state.batchCheckpoints = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [`old${i}`, {}]))
  await assert.rejects(f.scopes.scope(f.jobs[1]).init(), /preparation_storage/)
})

test('three preparations overlap while shared page selection stays exclusive', async () => {
  const jobs = makeJobs(), initialized = [], running = new Set(), pages = [], observed = []
  let peak = 0, pageActive = 0
  await runPreparationWindow(jobs, {
    init: async j => initialized.push(j.id),
    advance: async (j, c) => {
      assert.equal(initialized.length, 3); running.add(j.id); peak = Math.max(peak, running.size)
      await wait(5)
      await c.page(async () => { pageActive++; assert.equal(pageActive, 1); pages.push(j.id); await wait(5); pageActive-- })
      observed.push(j.id); running.delete(j.id)
    },
  })
  assert.equal(peak, 3); assert.equal(pages.length, 3); assert.equal(observed.length, 3)
})

test('common page failure stops queued operations; local failure leaves independent preparation running', async () => {
  for (const code of ['page_connection', 'parameters']) {
    const calls = []
    await assert.rejects(runPreparationWindow(makeJobs(), {
      init: async () => {},
      advance: (job, c) => c.page(async () => { calls.push(job.id); if (job.id === 'j0') throw Error(code) }),
    }), new RegExp(code))
    assert.equal(calls.length, code === 'parameters' ? 3 : 1)
  }
})

test('prepare peers preserve attempt identity and reject cross-canvas, resume or submitted jobs', async () => {
  const jobs = makeJobs(); jobs[0].batch.preparePeers = jobs.map(j => ({ id: j.id, attempt: 1 }))
  const calls = []
  assert.equal((await preparationJobs(jobs[0], async j => { calls.push(j); return jobs.find(p => p.id === j.id) })).length, 3)
  assert.ok(calls.every(j => j.attempt === 1))
  for (const patch of [{ deviceId: 'other' }, { workflowId: 'other' }, { attempt: 2 }, { submissionStarted: true }, { canvasCache: { url: url + '9' } }, { batch: { ...jobs[1].batch, resume: 1 } }]) {
    await assert.rejects(preparationJobs(jobs[0], async j => j.id === 'j1' ? { ...jobs[1], ...patch } : jobs.find(p => p.id === j.id)), { code: 60045 })
  }
  assert.deepEqual(await preparationJobs({ ...jobs[0], batch: { ...jobs[0].batch, preparePeers: [{ id: 'j0', attempt: 1 }, { id: 'j0', attempt: 1 }] } }, () => assert.fail('invalid peers read')), [])
})

test('same asset and hash get one durable owner across concurrent writes and worker restart', async () => {
  const f = fixture(), { scopes, jobs, state } = f
  for (const j of jobs) await scopes.scope(j).init()
  const owners = await Promise.all(jobs.map(j => scopes.claimReference(j, { canvasSessionURL: url }, 0)))
  assert.deepEqual(owners.map(j => j?.id), [undefined, 'j0', 'j0'])
  // An in-flight save built before the arbitration cannot erase its claim.
  await scopes.scope(jobs[0]).save({ jobId: 'j0', attempt: 1, canvasSessionURL: url })
  assert.equal(Object.keys(state.local.referenceClaims).length, 1)
  const restarted = preparationScopes(f.storage, f.config, [jobs[1]])
  assert.equal((await restarted.claimReference(jobs[1], { canvasSessionURL: url }, 0)).id, 'j0')
  jobs[2].references[0].sha256 = 'b'.repeat(64); await scopes.scope(jobs[2]).init()
  assert.equal(await scopes.claimReference(jobs[2], { canvasSessionURL: url }, 0), null, 'different bytes cannot share an upload')
})

test('opposite reference orders have immediately runnable owners and adopt existing upload tickets', async () => {
  const f = fixture(), { jobs, scopes, state } = f
  const a = { assetId: 'a', sha256: 'a'.repeat(64) }, b = { assetId: 'b', sha256: 'b'.repeat(64) }
  jobs[0].references = [a, b]; jobs[1].references = [b, a]; jobs[2].references = [b]
  for (const j of jobs) await scopes.scope(j).init()
  assert.equal((await scopes.claimReference(jobs[0], { canvasSessionURL: url }, 1)).id, 'j1')
  assert.equal(await scopes.claimReference(jobs[1], { canvasSessionURL: url }, 0), null)
  assert.equal((await scopes.claimReference(jobs[1], { canvasSessionURL: url }, 1)).id, 'j0')
  assert.equal(await scopes.claimReference(jobs[0], { canvasSessionURL: url }, 0), null)
  const old = fixture(); for (const j of old.jobs) await old.scopes.scope(j).init()
  old.state.batchCheckpoints['j2:1'].local.directReference = { assetId: 'shared', meta: { sha256: a.sha256 }, ticket: { id: 'original-upload' } }
  assert.equal((await old.scopes.claimReference(old.jobs[0], { canvasSessionURL: url }, 0)).id, 'j2', 'unknown upload is observed rather than duplicated')
  state.batchCheckpoints['j2:1'].local.referenceClaims = { ...state.batchCheckpoints['j1:1'].local.referenceClaims }
  await assert.rejects(scopes.claimReference(jobs[0], { canvasSessionURL: url }, 1), /uncertain/)
})

test('a cancellation between pipeline steps keeps the barrier error and creates no replacement', async () => {
  const job = { id: 'j', batch: { id: 'batch', command: 'prepare' }, references: [] }
  let saves = 0
  await assert.rejects(advanceVideoPreparation(job, { jobId: 'j', canvasSessionURL: url }, {
    save: async () => saves++, confirmActive: async () => {}, call: async () => { throw Object.assign(Error('batch_wait'), { code: 60045 }) },
  }), { code: 60045 })
  assert.equal(saves, 0)
})
