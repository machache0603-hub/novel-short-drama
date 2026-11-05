import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

test('worker submits once and pauses failed media transfers until explicit retry', async () => {
  const values = {}; let listener, alarm; let job = null; let submits = 0, downloads = 0, hasDocument = false
  const get = async keys => Object.fromEntries((typeof keys === 'string' ? [keys] : keys).map(k => [k, structuredClone(values[k])]))
  globalThis.chrome = {
    storage: { local: { get, set: async v => Object.assign(values, structuredClone(v)), remove: async keys => keys.forEach(k => delete values[k]), setAccessLevel: async () => {} } },
    alarms: { create: async () => {}, onAlarm: { addListener: fn => { alarm = fn } } },
    runtime: { id: 'fixture', getURL: path => `chrome-extension://fixture/${path}`, onStartup: { addListener() {} }, onInstalled: { addListener() {} }, onMessage: { addListener: fn => { listener = fn } }, sendMessage: async message => { if (message.target === 'transfer') downloads++; return { started: true } } },
    permissions: { contains: async () => true },
    offscreen: { hasDocument: async () => hasDocument, createDocument: async () => { hasDocument = true } },
    scripting: { executeScript: async () => {} },
    tabs: { create: async () => ({ id: 1 }), get: async () => ({ id: 1, status: 'complete', url: job?.phase === 'preparing' ? 'https://www.doubao.com/chat/' : 'https://www.doubao.com/chat/session' }), sendMessage: async (_, message) => {
      if (['enter', 'prepare'].includes(message.command)) return { ok: true }
      if (message.command === 'commit') { submits++; return { ok: true, sessionURL: 'https://www.doubao.com/chat/session' } }
      return { ok: true, sessionURL: 'https://www.doubao.com/chat/session', videoURL: 'https://media.example/result.mp4' }
    } },
  }
  globalThis.fetch = async (raw, init) => {
    const path = new URL(raw).pathname; let data
    if (path.endsWith('/pair')) data = { token: 'test-token', deviceId: 'one' }
    else if (path.endsWith('/claim')) { if (job?.phase === 'queued') job.phase = 'preparing'; data = job }
    else if (path.endsWith('/events')) { const event = JSON.parse(init.body); job.phase = event.phase; if (event.sessionUrl) job.sessionUrl = event.sessionUrl; data = null }
    else throw new Error('Unexpected network request')
    return new Response(JSON.stringify({ code: 0, data }), { headers: { 'Content-Type': 'application/json' } })
  }
  await import('../doubao-browser/background.js')
  const message = value => new Promise(resolve => listener(value, { id: 'fixture', url: 'chrome-extension://fixture/popup.html' }, resolve))
  const tick = async () => { alarm({ name: 'video-queue' }); await wait(20) }
  await message({ type: 'pair', origin: 'https://canvas.example', code: 'one', name: 'test' }); await wait(20)
  job = { id: 'br_test', phase: 'queued', references: [], prompt: 'line one\nline two', params: { durationSec: 15, resolution: '720p', aspectRatio: '16:9' } }
  await tick(); await tick(); await tick()
  assert.equal(submits, 1); assert.equal(downloads, 1); assert.equal(values.local.transferring, true)
  await tick(); assert.equal(downloads, 1)
  await message({ type: 'transfer-error', jobId: job.id, errorCode: 'download' })
  await tick(); await tick(); assert.equal(downloads, 1); assert.equal(submits, 1)
  await message({ type: 'continue' }); await wait(20); await tick()
  assert.equal(downloads, 2); assert.equal(submits, 1)
  values.canvasURL = 'https://www.doubao.com/chat/work-canvas'
  job = { ...job, id: 'br_canvas', phase: 'queued', sessionUrl: undefined }
  await tick(); await tick()
  assert.equal(job.phase, 'attention')
  assert.equal(values.local.errorCode, 'canvas_adapter')
  assert.equal(submits, 1, 'a work canvas must not be sent to the surrounding chat editor')
  // A message originating in a provider tab cannot change site credentials.
  assert.equal(listener({ type: 'pair' }, { id: 'fixture', url: 'https://www.doubao.com/chat/session' }, () => assert.fail('untrusted sender')), false)
})
