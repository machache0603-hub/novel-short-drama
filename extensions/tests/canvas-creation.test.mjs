import test from 'node:test'
import assert from 'node:assert/strict'
import { advanceCanvasCreation, resumeCanvasCreation } from '../doubao-browser/canvas-creation.js'

function harness({ loseSelect = false, loseSubmit = false, startsOnSelection = false } = {}) {
  let saved = { id: 'op-one', phase: 'opening' }, now = 100, tab = null, selected = false, submitted = false, ready = false
  const counts = { tabs: 0, select: 0, submit: 0 }
  const session = 'https://www.doubao.com/chat/98765432101234567'
  const io = {
    now: () => now, save: async state => { saved = structuredClone(state) }, getTab: async () => tab,
    createTab: async url => { counts.tabs++; tab = { id: counts.tabs, url, status: 'complete' }; return tab },
    call: async (_, command) => {
      if (command === 'prepare-work') return { ok: true, pageURL: tab.url }
      if (command === 'select-canvas') { assert.equal(saved.selectIntent, true); counts.select++; selected = true; if (startsOnSelection) { submitted = true; tab.url = session }; if (loseSelect) throw new Error('lost acknowledgement'); return { ok: true } }
      if (command === 'prepare-canvas-submit') return { ok: true, draft: 'fixture creation draft' }
      if (command === 'submit-canvas') { assert.equal(saved.submitIntent, true); counts.submit++; submitted = true; tab.url = session; if (loseSubmit) throw new Error('lost acknowledgement'); return { ok: true } }
      if (command === 'observe-canvas') return submitted ? { ok: true, sessionURL: session, ready } : { ok: true, needsSubmit: selected, needsSelection: !selected }
      assert.fail(command)
    },
  }
  return { counts, session, state: () => saved, tick: async () => { now += 10000; return advanceCanvasCreation(structuredClone(saved), io) }, ready: () => { ready = true }, close: () => { tab = null }, time: n => { now = n }, resume: () => { saved.errorCode = ''; saved.recovery = null; saved.startedAt = now } }
}
test('automatically creates a canvas, waits for readiness and records the generated conversation ID', async () => {
  const h = harness()
  for (let i = 0; i < 9; i++) await h.tick()
  assert.equal(h.state().phase, 'waiting')
  assert.equal(h.state().sessionURL, h.session)
  assert.deepEqual(h.counts, { tabs: 1, select: 1, submit: 1 })
  h.ready(); await h.tick()
  assert.equal(h.state().phase, 'ready')
  await h.tick(); assert.equal(h.counts.submit, 1)
})
test('lost click acknowledgements and repeated worker restarts do not create a second canvas', async () => {
  const h = harness({ loseSelect: true, loseSubmit: true })
  for (let i = 0; i < 12; i++) await h.tick()
  assert.equal(h.state().phase, 'waiting')
  assert.deepEqual(h.counts, { tabs: 1, select: 1, submit: 1 })
  h.time(16 * 60 * 1000); await h.tick()
  assert.equal(h.state().errorCode, 'canvas_timeout')
  h.resume(); h.close(); await h.tick(); await h.tick()
  assert.equal(h.state().sessionURL, h.session)
  h.ready(); await h.tick()
  assert.equal(h.state().phase, 'ready')
  assert.deepEqual(h.counts, { tabs: 2, select: 1, submit: 1 })
})
test('closed tab with an unconfirmed creation intent never opens a new work task', async () => {
  const h = harness({ loseSelect: true })
  await h.tick(); await h.tick(); await h.tick(); h.close(); await h.tick()
  assert.equal(h.state().errorCode, 'canvas_uncertain')
  assert.deepEqual(h.counts, { tabs: 1, select: 1, submit: 0 })
})

test('新建画布的原生核验失败时保留原因和创建意图，不重建替代画布', async () => {
  for (const result of [{ ok: true, waiting: true, reason: 'canvas_runtime_not_ready' }, { ok: true, unavailable: true, reason: 'session_missing' }]) {
    let state = { phase: 'waiting', selectIntent: true, submitIntent: true, tabId: 1, startedAt: 100, sessionURL: 'https://www.doubao.com/chat/123' }
    const commands = []
    await advanceCanvasCreation(state, { now: () => 200, save: async next => { state = structuredClone(next) }, getTab: async () => ({ url: state.sessionURL, status: 'complete' }),
      call: async (_, command) => { commands.push(command); return result } })
    assert.equal(state.phase, 'waiting'); assert.equal(state.reason, result.reason)
    assert.equal(state.selectIntent, true); assert.equal(state.submitIntent, true)
    assert.equal(state.errorCode, result.unavailable ? 'canvas_uncertain' : undefined)
    assert.deepEqual(commands, ['observe-canvas'])
  }
})
test('a skill that starts creation immediately does not receive an additional send click', async () => {
  const h = harness({ startsOnSelection: true, loseSelect: true })
  for (let i = 0; i < 6; i++) await h.tick()
  h.ready(); await h.tick()
  assert.equal(h.state().phase, 'ready')
  assert.deepEqual(h.counts, { tabs: 1, select: 1, submit: 0 })
})

test('creation hydration and temporary deselection are observed without another creation click', async () => {
  let state = { id: 'hydrating', phase: 'selecting', selectIntent: true, tabId: 1, initialURL: 'https://www.doubao.com/chat/', startedAt: 100 }
  let now = 200, observation = { ok: true, needsSelection: true }
  const commands = []
  const io = { now: () => now, save: async next => { state = structuredClone(next) }, getTab: async () => ({ id: 1, url: state.initialURL, status: 'complete' }),
    call: async (_, command) => { commands.push(command); return observation } }
  await advanceCanvasCreation(state, io)
  assert.equal(state.errorCode, undefined)
  assert.equal(state.phase, 'selecting')
  observation = { ok: true, waiting: true }
  for (let i = 0; i < 4; i++) { now += 10000; await advanceCanvasCreation(state, io) }
  assert.equal(state.errorCode, undefined)
  observation = { ok: true, sessionURL: 'https://www.doubao.com/chat/111222333', ready: true }
  now += 10000; await advanceCanvasCreation(state, io)
  assert.equal(state.phase, 'ready')
  assert.equal(state.recovery, null)
  assert.ok(commands.every(command => command === 'observe-canvas'))
})

test('incomplete creation is bounded, while an actual conflicting message pauses immediately', async () => {
  for (const result of [{ ok: true, waiting: true }, { ok: false, code: 'canvas_uncertain' }]) {
    let state = { phase: 'selecting', selectIntent: true, tabId: 1, startedAt: 100 }
    let now = 200
    const io = { now: () => now, save: async next => { state = structuredClone(next) }, getTab: async () => ({ url: 'https://www.doubao.com/chat/', status: 'complete' }), call: async () => result }
    await advanceCanvasCreation(state, io)
    if (result.waiting) {
      assert.equal(state.errorCode, undefined)
      now += 180000; await advanceCanvasCreation(state, io)
      assert.equal(state.errorCode, 'page_changed')
      assert.equal(state.errorStep, 'check-canvas')
    } else assert.equal(state.errorCode, 'canvas_uncertain')
    assert.equal(state.selectIntent, true)
  }
})

test('explicit continuation of a legacy pause renews observation without losing its original canvas', async () => {
  const old = { id: 'original-op', jobId: 'job', tabId: 4, phase: 'selecting', selectIntent: true, submitIntent: true, sessionURL: 'https://www.doubao.com/chat/111222333', startedAt: 100, errorCode: 'canvas_uncertain' }
  let state = resumeCanvasCreation(old, 'job', 2000000)
  assert.equal(state.startedAt, 2000000)
  const commands = []
  await advanceCanvasCreation(state, { now: () => 2000001, save: async next => { state = next }, getTab: async () => ({ url: old.sessionURL, status: 'complete' }),
    call: async (_, command) => { commands.push(command); return { ok: true, sessionURL: old.sessionURL, ready: true } } })
  assert.equal(state.phase, 'ready')
  assert.equal(state.id, old.id)
  assert.equal(state.submitIntent, true)
  assert.deepEqual(commands, ['observe-canvas'])
})
