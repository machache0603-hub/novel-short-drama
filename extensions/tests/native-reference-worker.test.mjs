import test from 'node:test'
import assert from 'node:assert/strict'

test('native verification accepts only the pinned top-level extension sender and trusted checkpoint', async () => {
  const url = 'https://www.doubao.com/chat/123'
  const job = { id: 'job', attempt: 2, referenceMode: 'canvas-v1', phase: 'preparing', promptParts: [{ assetId: 'asset' }] }
  const local = { jobId: job.id, attempt: 2, tabId: 7, canvasSessionURL: url, canvasNodeId: 'video', nativeReferences: [{ itemId: 'image' }] }
  const values = { currentJob: job, local }, calls = []
  let listener
  globalThis.chrome = {
    storage: { local: { setAccessLevel: async () => {}, get: async keys => Object.fromEntries(keys.map(k => [k, structuredClone(values[k])])) } },
    alarms: { onAlarm: { addListener() {} } },
    runtime: { id: 'extension', getURL: path => `chrome-extension://extension/${path}`, onStartup: { addListener() {} }, onInstalled: { addListener() {} }, onMessage: { addListener: fn => { listener = fn } } },
    tabs: { get: async id => ({ id, url }) },
    scripting: { executeScript: async args => { calls.push(args); return [{ result: { ok: true } }] } },
  }
  await import('../doubao-browser/background.js')
  const sender = { id: 'extension', tab: { id: 7 }, frameId: 0, url }
  const message = { type: 'verify-native-references', jobId: job.id, nodeId: 'video', canvasURL: url, job: { promptParts: [{ text: 'untrusted' }] }, bindings: [{ itemId: 'foreign' }] }
  const send = (m = message, s = sender) => new Promise(resolve => { if (listener(m, s, resolve) === false) resolve(false) })
  assert.equal((await send()).ok, true)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].func.name, 'installPageRuntime')
  for (const call of calls) { assert.equal(call.world, 'MAIN'); assert.equal(call.target.tabId, 7) }
  assert.equal(calls[1].func.name, 'nativeReferencePage')
  assert.equal(calls[1].args[0], 'verify-prompt')
  assert.deepEqual(calls[1].args[1].job, job)
  assert.deepEqual(calls[1].args[1].bindings, local.nativeReferences)
  for (const patch of [{ id: 'other' }, { tab: { id: 8 } }, { frameId: 1 }, { url: 'https://www.doubao.com/chat/456' }, { tab: undefined }]) {
    assert.notEqual((await send(message, { ...sender, ...patch }))?.ok, true)
  }
  for (const patch of [{ jobId: 'other' }, { nodeId: 'other' }, { canvasURL: 'https://www.doubao.com/chat/456' }]) assert.equal((await send({ ...message, ...patch })).ok, false)
  job.attempt = 3
  assert.equal((await send()).ok, false)
  job.attempt = 2
  job.phase = 'generating'
  assert.equal((await send()).ok, false)
  assert.equal(calls.length, 2, 'untrusted requests never reach the page, including runtime preparation')
})
