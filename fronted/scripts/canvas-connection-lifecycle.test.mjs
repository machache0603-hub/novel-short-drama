import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src')
function load(name, request) {
  const module = { exports: {} }
  const js = ts.transpileModule(readFileSync(resolve(root, name), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', js)(name => {
    assert.equal(name, './http')
    return { request }
  }, module, module.exports)
  return module.exports
}
const state = load('pages/storyboard-flow/logic/canvasVideoConnectionState.ts')
const device = { id:'original_device_12345678', name:'1', runtime:'electron', version:'0.1.13', lastSeen:'' }
const job = { id:'cv_original', attempt:1, title:'视频生成', phase:'preparing', submission:'none' }

test('connection blockers use all associated tasks and preserve the true count beyond the displayed list', () => {
  assert.deepEqual(state.canvasConnectionPending(device), { jobs:[], count:0, blocked:false })
  assert.equal(state.canvasConnectionPending({ ...device, busy:true }).blocked, true)
  assert.deepEqual(state.canvasConnectionPending({ ...device, pendingJobs:[job], pendingJobCount:102 }), { jobs:[job], count:102, blocked:true })
  assert.equal(state.canvasConnectionPending({ ...device, pendingJobs:[job], pendingJobCount:0 }).count, 1)
  assert.equal(state.canvasConnectionPending({ ...device, pendingJobs:[job], pendingJobCount:-1 }).count, 1)
})

test('connection labels distinguish paused and offline; pending-task phase labels stay closed', () => {
  assert.equal(state.canvasConnectionLabel(device, false), '离线')
  assert.equal(state.canvasConnectionLabel({ ...device, state:'paused' }, true), '在线 · 已暂停领取')
  assert.equal(state.canvasConnectionLabel({ ...device, state:'paused' }, false), '离线 · 已暂停领取')
  assert.equal(state.canvasConnectionLabel({ ...device, state:'revoked' }, true), '已解除')
  assert.equal(state.canvasConnectionJobPhase('queued'), '等待领取')
  assert.equal(state.canvasConnectionJobPhase('unknown_internal_detail'), '待核对')
})

test('a disconnect acknowledgement only removes its exact confirmed revoked device', () => {
  assert.equal(state.canvasConnectionDisconnectConfirmed(device.id, { deviceId:device.id, state:'revoked' }), true)
  assert.equal(state.canvasConnectionDisconnectConfirmed(device.id, { deviceId:'other', state:'revoked' }), false)
  assert.equal(state.canvasConnectionDisconnectConfirmed(device.id, { deviceId:device.id, state:'paused' }), false)
})

test('ordinary and stopping disconnect requests are separate explicit actions with escaped device identity', async () => {
  const calls = []
  const api = load('api/canvasVideo.ts', async (...args) => { calls.push(args); return { deviceId:device.id, state:'revoked' } })
  await api.disconnectCanvasVideoDevice('device/a', false)
  await api.disconnectCanvasVideoDevice('device/a', true)
  assert.deepEqual(calls, [
    ['/api/workflows/canvas-video/devices/device%2Fa/disconnect', { method:'POST', body:'{"stopTasks":false}' }],
    ['/api/workflows/canvas-video/devices/device%2Fa/disconnect', { method:'POST', body:'{"stopTasks":true}' }],
  ])
})
