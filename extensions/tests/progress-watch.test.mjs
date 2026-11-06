import test from 'node:test'
import assert from 'node:assert/strict'
import { canWatchProgress, validProgressSignal } from '../doubao-browser/progress-watch.js'

test('progress wakeups require this extension, top-level tab, canvas, job, node and private watch key', () => {
  const job = { id: 'br_one', phase: 'generating' }
  const local = { jobId: job.id, tabId: 4, canvasNodeId: 'owned', canvasSessionURL: 'https://www.doubao.com/chat/123', progressWatchKey: 'private-key' }
  const message = { jobId: job.id, nodeId: 'owned', watchKey: 'private-key' }
  const sender = { id: 'extension', frameId: 0, tab: { id: 4 }, url: local.canvasSessionURL }
  const valid = (m = message, s = sender, j = job, l = local) => validProgressSignal(m, s, j, l, 'extension')
  assert.equal(valid(), true)
  for (const patch of [{ id: 'other' }, { frameId: 2 }, { tab: { id: 7 } }, { url: 'https://www.doubao.com/chat/456' }, { url: 'https://evil.example/chat/123' }]) assert.equal(valid(message, { ...sender, ...patch }), false)
  for (const patch of [{ jobId: 'br_other' }, { nodeId: 'other' }, { watchKey: 'wrong' }]) assert.equal(valid({ ...message, ...patch }), false)
  for (const phase of ['preparing', 'attention', 'stopped', 'failed', 'done', 'saving', 'downloading']) assert.equal(valid(message, sender, { ...job, phase }), false)
  assert.equal(valid(message, sender, job, { ...local, errorCode: 'page_changed' }), false)
  assert.equal(canWatchProgress(null, local), false)
  assert.equal(canWatchProgress(job, { ...local, jobId: 'br_other' }), false)
})
