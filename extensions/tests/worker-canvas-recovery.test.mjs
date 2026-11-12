import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

test('实际工作器在参数未加载时只刷新原页一次，恢复原节点且不提交生成', async () => {
  const url = 'https://www.doubao.com/chat/123456789', originalNow = Date.now
  const job = { id: 'recover-original', phase: 'preparing', attempt: 1, deviceId: 'device', target: { nodeId: 'original-node', canvasUrl: url }, references: [], params: { durationSec: 15 }, model: 'seedance-2.0-fast', canvasCache: { url, revision: 1 } }
  const values = { config: { origin: 'https://fixture.example', token: 'fixture' }, currentJob: job,
    local: { jobId: job.id, attempt: 1, tabId: 7, canvasNodeId: 'original-node', canvasSessionURL: url, videoStep: 'parameters', targetReported: true },
    canvasCreation: { jobId: job.id, phase: 'ready', tabId: 7, sessionURL: url, cacheRevision: 1 } }
  let clock = 1000, alarm, reloads = 0, configured = 0, loaded = false
  const events = [], tab = { id: 7, windowId: 2, url, status: 'complete' }
  const get = async keys => Object.fromEntries(keys.map(k => [k, structuredClone(values[k])]))
  globalThis.chrome = {
    storage: { local: { get, set: async patch => Object.assign(values, structuredClone(patch)), setAccessLevel: async () => {} } },
    alarms: { onAlarm: { addListener: fn => { alarm = fn } }, create: async () => {} },
    runtime: { id: 'fixture', getURL: p => `chrome-extension://fixture/${p}`, onStartup: { addListener() {} }, onInstalled: { addListener() {} }, onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true }) },
    offscreen: { hasDocument: async () => false },
    tabs: { get: async () => tab, query: async () => [tab], create: async () => assert.fail('不能创建替代标签或节点'),
      reload: async id => { assert.equal(id, 7); assert.equal(Object.values(values.canvasRecoveries)[0].reloadCount, 1); reloads++; loaded = true },
      sendMessage: async (_, message) => {
        if (message.channel === 'mojian-canvas') return { ok: true, ready: true, sessionURL: url }
        assert.equal(message.command, 'configure'); assert.equal(message.payload.nodeId, 'original-node'); configured++
        return { ok: true }
      } },
    scripting: { executeScript: async ({ func, args }) => {
      if (func?.name === 'canvasReadinessPage') return [{ result: args[0].nodeId && !loaded ? { ok: true, waiting: true, reason: 'video_parameters_not_ready' } : { ok: true, ready: true, sessionURL: url } }]
      if (func?.name === 'canvasSessionPage') return [{ result: { ok: true, valid: true } }]
      if (func?.name === 'canvasRefreshSafetyPage') return [{ result: { safe: true, documentId: 'original-document', canvasId: 'original-canvas' } }]
      return []
    } },
  }
  globalThis.fetch = async (raw, init) => {
    const path = new URL(raw).pathname
    if (path.endsWith('/events')) { const event = JSON.parse(init.body); events.push(event); assert.equal(event.phase, 'preparing'); return new Response(JSON.stringify({ code: 0, data: null })) }
    assert.ok(path.endsWith('/claim') || path.endsWith('/jobs/' + job.id), path)
    return new Response(JSON.stringify({ code: 0, data: job }))
  }
  Date.now = () => clock
  try {
    await import('../doubao-browser/background.js')
    for (let i = 0; i < 12 && !configured; i++) { clock += 20000; alarm({ name: 'video-queue' }); await wait(25) }
    assert.equal(reloads, 1); assert.equal(configured, 1)
    assert.equal(values.local.canvasNodeId, 'original-node'); assert.equal(values.local.canvasSessionURL, url)
    assert.equal(values.local.intent, undefined); assert.equal(job.submissionStarted, undefined)
    assert.ok(events.some(e => e.preparation?.reason === 'video_parameters_not_ready'))
    assert.equal(Object.values(values.canvasRecoveries)[0].reloadCount, 1)
  } finally { Date.now = originalNow }
})
