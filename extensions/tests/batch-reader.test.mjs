import test from 'node:test'
import assert from 'node:assert/strict'
import { createBatchReader } from '../doubao-browser/batch-reader.js'
import { preparationJobs, runPreparationWindow } from '../doubao-browser/preparation-window.js'

test('30 路准备共用一次快照，缓存过期刷新，旧批次沿用单项查询', async () => {
  let requests = 0, singles = 0, time = 0
  const jobs = Array.from({ length: 30 }, (_, n) => ({ id: String(n), attempt: 1, workflowId: 'wf', deviceId: 'dev', batch: { id: 'batch', submitAll: true } }))
  const reader = createBatchReader(async () => { requests++; await Promise.resolve(); return { jobs } }, async () => { singles++; return {} }, () => time)
  const config = { origin: 'https://test.invalid', token: 'fixture' }
  const result = await Promise.all(jobs.map(j => reader.read(config, jobs[0], j)))
  assert.equal(requests, 1); assert.deepEqual(result.map(j => j.id), jobs.map(j => j.id))
  time = 999; await reader.read(config, jobs[0]); assert.equal(requests, 1)
  time = 1001; await reader.read(config, jobs[0]); assert.equal(requests, 2)
  await reader.read(config, { id: 'legacy' }); assert.equal(singles, 1)
  await assert.rejects(reader.read(config, jobs[0], { id: '0', attempt: 2 }), { code: 60045 })
  await reader.read({ ...config, token: 'changed' }, jobs[0]); assert.equal(requests, 3)
})

test('准备 30 路并行，最终核对 100 项也不受旧三项窗口限制', async () => {
  for (const [count, command] of [[30, 'prepare'], [100, 'verify'], [100, 'submit']]) {
    const jobs = Array.from({ length: count }, (_, n) => ({ id: String(n), attempt: 1, phase: 'preparing', workflowId: 'wf', deviceId: 'dev', canvasCache: { url: 'canvas' }, batch: { id: 'batch', submitAll: true, command } }))
    jobs[0].batch.preparePeers = jobs.map(j => ({ id: j.id, attempt: 1 }))
    assert.equal((await preparationJobs(jobs[0], async j => jobs.find(v => v.id === j.id))).length, count)
    let active = 0, peak = 0
    await runPreparationWindow(jobs, { init: async () => {}, advance: async () => { active++; peak = Math.max(peak, active); await new Promise(resolve => setImmediate(resolve)); active-- } })
    assert.equal(peak, count)
    await assert.rejects(preparationJobs(jobs[0], async j => j.id === '1' ? { ...jobs[1], batch: { ...jobs[1].batch, command: 'wait' } } : jobs.find(v => v.id === j.id)), { code: 60045 })
  }
})
