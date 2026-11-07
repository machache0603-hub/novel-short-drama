import test from 'node:test'
import assert from 'node:assert/strict'
import { sameTransfer, transferFailure } from '../doubao-browser/video-transfer-state.js'
import { startTransfer, inspectTransfer } from '../doubao-browser/video-transfer-client.js'

test('transfer acknowledgements are reconciled without repeating dispatch', async () => {
  let dispatches = 0, receipt, loading = true
  globalThis.chrome = {
    offscreen: { hasDocument: async () => true },
    runtime: { sendMessage: async message => {
      if (loading) { loading = false; throw Error('offscreen module still mounting') }
      if (message.command === 'start') { dispatches++; receipt = { jobId: message.jobId, attempt: message.attempt, transferId: message.transferId, state: 'active' }; throw Error('lost response') }
      return { protocol: 2, transfer: receipt }
    } },
  }
  const request = { jobId: 'one', attempt: 2, transferId: 'receipt' }
  assert.equal((await startTransfer(request)).transferId, 'receipt')
  assert.equal(dispatches, 1)
  assert.equal(sameTransfer(request, { ...request, attempt: 1 }), false)
  chrome.runtime.sendMessage = async () => undefined
  await assert.rejects(inspectTransfer(), /download/)
  await assert.rejects(startTransfer(request), /download/)
  assert.equal(dispatches, 1, 'no start is sent to an unready or old offscreen page')
})

test('heartbeat alone cannot keep a stalled download alive', () => {
  const current = { jobId: 'one', transferId: 'receipt', state: 'active', stage: 'download', startedAt: 1, heartbeatAt: 125000, progressAt: 1 }
  assert.equal(transferFailure(current, 125000), 'download_timeout')
  assert.equal(transferFailure({ ...current, progressAt: 124000 }, 125000), '')
  assert.equal(transferFailure({ ...current, state: 'done' }, 125000), '')
  assert.equal(transferFailure(null), 'download')
  assert.equal(transferFailure({ ...current, stage: 'upload' }, 125000), '')
  assert.equal(transferFailure({ ...current, stage: 'upload', heartbeatAt: 1500000 }, 1500000), 'download_timeout')
})
