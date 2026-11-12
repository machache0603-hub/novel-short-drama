import test from 'node:test'
import assert from 'node:assert/strict'
import { advanceCanvasPreparation, startCanvasPreparation, startPinnedCanvasPreparation, resumeCanvasPreparation } from '../doubao-browser/canvas-selection.js'

const home = 'https://www.doubao.com/chat/'
const existing = 'https://www.doubao.com/chat/123456789'
const other = 'https://www.doubao.com/chat/234567890'
const created = 'https://www.doubao.com/chat/345678901'

test('retry pins its original canvas and never discovers or creates a replacement', async () => {
  const job = { id: 'retry-job', retryOf: 'old-job', target: { canvasUrl: existing, nodeId: 'old-node' } }
  for (const result of [{ ok: true, unavailable: true }, { ok: true, unavailable: true, reason: 'session_unreadable' }, { ok: true, notCanvas: true }]) {
    const initial = startPinnedCanvasPreparation(job, null, 'retry-operation')
    const next = await advanceCanvasPreparation(initial, {
      save: async () => {}, now: () => 100,
      listTabs: async () => [{ id: 1, url: existing, status: 'complete' }, { id: 2, url: other, status: 'complete' }],
      call: async (_, command) => { assert.equal(command, 'probe-canvas'); return result },
      createTab: async () => assert.fail('must not create another canvas'),
    })
    assert.equal(next.errorCode, 'uncertain')
    assert.equal(next.pinnedURL, existing)
  }
})
test('retry of an already open loading page starts a timeout and pauses on the original canvas', async () => {
  const job = { id: 'retry-loading', retryOf: 'old', target: { canvasUrl: existing, nodeId: 'old-node' } }
  let state = startPinnedCanvasPreparation(job, null, 'retry-loading'), now = 100
  const io = {
    save: async next => { state = structuredClone(next) }, now: () => now,
    listTabs: async () => [{ id: 1, url: existing, status: 'complete' }],
    call: async (_, command) => { assert.equal(command, 'probe-canvas'); return { ok: true, waiting: true } },
    createTab: async () => assert.fail('must not create a replacement'),
  }
  await advanceCanvasPreparation(state, io)
  assert.equal(state.probeStartedAt, 100)
  now = 180100
  await advanceCanvasPreparation(state, io)
  assert.equal(state.errorCode, 'page_changed')
  assert.equal(state.pinnedURL, existing)
})

test('明确失效仅在调用方确认无任何同批节点和未决意图时清除，原因保留', async () => {
  for (const safe of [false, true]) {
    const initial = { ...startCanvasPreparation('job', null, existing, 'op'), phase: 'checking', pinnedURL: existing, candidates: [existing], checkedURLs: [], historyChecked: true, selectIntent: true, submitIntent: true, completedAt: 50 }
    const next = await advanceCanvasPreparation(initial, {
      now: () => 100, save: async () => {}, listTabs: async () => [{ id: 1, url: existing, status: 'complete' }],
      call: async () => ({ ok: true, unavailable: true, reason: 'session_missing' }), canDiscardCanvas: async () => safe,
    })
    assert.equal(next.reason, 'session_missing')
    assert.equal(next.errorCode, safe ? undefined : 'uncertain')
    assert.deepEqual(next.checkedURLs, safe ? [existing] : [])
    assert.equal(next.historyChecked, !safe)
    assert.equal(next.selectIntent, !safe)
    assert.equal(next.submitIntent, !safe)
    assert.equal(next.pinnedURL, safe ? undefined : existing)
  }
})
function harness({ preferred = '', tabs: initialTabs = [], pages = {}, history = [], failRead = false } = {}) {
  let saved = startCanvasPreparation('job-one', null, preferred, 'operation-one'), sequence = 100, now = 100
  const tabs = new Map(initialTabs.map(tab => [tab.id, { status: 'complete', ...tab }]))
  const counts = { newTabs: 0, createCanvas: 0, openCanvas: 0, sends: 0, probes: [] }
  const io = {
    now: () => now,
    save: async state => { saved = structuredClone(state) },
    listTabs: async () => [...tabs.values()].map(tab => ({ ...tab })),
    getTab: async id => tabs.get(id) ? { ...tabs.get(id) } : null,
    createTab: async url => { counts.newTabs++; const tab = { id: sequence++, url, status: 'complete' }; tabs.set(tab.id, tab); return { ...tab } },
    navigateProbe: async (id, url) => { tabs.get(id).url = url; return { ...tabs.get(id) } },
    call: async (id, command, payload) => {
      const tab = tabs.get(id)
      if (command === 'probe-canvas') {
        if (failRead) throw new Error('temporary connection failure')
        counts.probes.push(payload.sessionURL)
        const kind = pages[payload.sessionURL]
        if (kind === 'login') return { ok: false, code: 'login' }
        if (kind === 'unknown') return { ok: true, waiting: true }
        if (kind === 'redirect') { tab.url = home; return { ok: true, unavailable: true } }
        if (kind === 'closed') return { ok: true, openCanvas: true }
        return { ok: true, ready: kind === 'canvas', sessionURL: tab.url, unavailable: kind === 'deleted', notCanvas: kind === 'ordinary' }
      }
      if (command === 'open-existing-canvas') { counts.openCanvas++; pages[payload.sessionURL] = 'canvas'; return { ok: true } }
      if (command === 'discover-canvases') return { ok: true, ready: true, urls: history }
      if (command === 'prepare-work') return { ok: true, pageURL: tab.url }
      if (command === 'select-canvas') { counts.createCanvas++; tab.url = created; pages[created] = 'canvas'; return { ok: true } }
      if (command === 'observe-canvas') return { ok: true, ready: true, sessionURL: tab.url }
      if (command === 'submit-canvas') counts.sends++
      assert.fail(command)
    },
  }
  const tick = () => advanceCanvasPreparation(structuredClone(saved), io)
  return { counts, tabs, state: () => saved, tick, time: n => { now = n },
    run: async () => { for (let i = 0; i < 30 && saved.phase !== 'ready' && !saved.errorCode; i++) await tick(); return saved },
    next: id => { saved = startCanvasPreparation(id, saved, saved.sessionURL, `operation-${id}`) },
  }
}

test('website task uses an already open canvas without creating another', async () => {
  const h = harness({ tabs: [{ id: 1, url: existing, active: true }], pages: { [existing]: 'canvas' } })
  await h.run()
  assert.equal(h.state().reused, true); assert.equal(h.state().sessionURL, existing)
  assert.equal(h.counts.newTabs, 0); assert.equal(h.counts.createCanvas, 0); assert.equal(h.counts.sends, 0)
})
test('later tasks revalidate and reuse the same canvas instead of creating per task', async () => {
  const h = harness({ tabs: [{ id: 1, url: existing }], pages: { [existing]: 'canvas' } })
  await h.run(); h.next('job-two'); await h.run()
  assert.equal(h.state().jobId, 'job-two'); assert.equal(h.state().sessionURL, existing)
  assert.deepEqual(h.counts.probes, [existing, existing]); assert.equal(h.counts.createCanvas, 0)
})

test('same task reopens a closed canvas after a persisted ready checkpoint without replacing it', async () => {
  const pages = { [existing]: 'canvas' }
  const h = harness({ preferred: existing, tabs: [{ id: 1, url: existing }], pages })
  await h.run()
  const ready = h.state()
  pages[existing] = 'closed'
  await h.tick()
  assert.equal(h.counts.openCanvas, 1, 'ready is rechecked before the next preparation step')
  await h.run()
  assert.equal(h.state().phase, 'ready')
  assert.equal(h.state().jobId, ready.jobId)
  assert.equal(h.state().sessionURL, ready.sessionURL)
  assert.equal(h.counts.createCanvas, 0)
  assert.equal(h.counts.sends, 0)
})

test('a once-ready canvas becoming inaccessible never falls back to creating a new canvas', async () => {
  const pages = { [existing]: 'canvas' }
  const h = harness({ preferred: existing, tabs: [{ id: 1, url: existing }], pages })
  await h.run()
  pages[existing] = 'deleted'
  await h.tick()
  assert.equal(h.state().errorCode, 'uncertain')
  assert.equal(h.counts.createCanvas, 0)
  assert.equal(h.counts.newTabs, 0)
})
test('closed tab reopens the recorded canvas URL; closing a tab is not deleting a canvas', async () => {
  const h = harness({ preferred: existing, pages: { [existing]: 'canvas' } })
  await h.run()
  assert.equal(h.state().reused, true); assert.equal(h.counts.newTabs, 1)
  assert.equal(h.counts.createCanvas, 0); assert.equal(h.tabs.get(h.state().tabId).url, existing)
})
test('first use can find a canvas in current account navigation', async () => {
  const h = harness({ tabs: [{ id: 1, url: home }], history: [other, existing], pages: { [other]: 'ordinary', [existing]: 'canvas' } })
  await h.run()
  assert.equal(h.state().sessionURL, existing); assert.equal(h.state().reused, true)
  assert.equal(h.counts.createCanvas, 0); assert.equal(h.tabs.get(1).url, home, 'user tab is never navigated for discovery')
})
test('only verified absence creates once, then the next website task reuses it', async () => {
  const h = harness({ preferred: existing, pages: { [existing]: 'deleted' } })
  await h.run(); assert.equal(h.state().sessionURL, created); assert.equal(h.state().reused, false)
  assert.equal(h.counts.createCanvas, 1)
  h.next('job-two'); await h.run(); assert.equal(h.state().reused, true); assert.equal(h.counts.createCanvas, 1)
})
test('old account URL is checked again; inaccessible cached URL does not hide another usable canvas', async () => {
  const h = harness({ preferred: existing, tabs: [{ id: 1, url: home }], pages: { [existing]: 'redirect', [other]: 'canvas' }, history: [other] })
  await h.run()
  assert.equal(h.state().sessionURL, other); assert.equal(h.counts.createCanvas, 0)
  assert.deepEqual(h.counts.probes, [existing, other])
})

test('confirmed missing cached conversation is skipped for an existing sidebar canvas without creating or sending', async () => {
  const h = harness({ preferred: existing, pages: { [existing]: 'deleted', [other]: 'canvas' }, history: [existing, other] })
  await h.run()
  assert.equal(h.state().sessionURL, other)
  assert.deepEqual(h.state().checkedURLs, [existing])
  assert.deepEqual(h.counts.probes, [existing, other])
  assert.equal(h.counts.createCanvas, 0)
  assert.equal(h.counts.sends, 0)
})
test('closed side panel is opened once and existing contents are reused', async () => {
  const h = harness({ preferred: existing, tabs: [{ id: 1, url: existing }], pages: { [existing]: 'closed' } })
  await h.run(); assert.equal(h.counts.openCanvas, 1); assert.equal(h.counts.createCanvas, 0); assert.equal(h.state().reused, true)
})
test('login, network failures and unrecognized loading states never trigger new canvases', async () => {
  for (const kind of ['login', 'network', 'unknown']) {
    const h = harness({ preferred: existing, tabs: [{ id: 1, url: existing }], pages: { [existing]: kind }, failRead: kind === 'network' })
    await h.run()
    if (kind !== 'login') {
      assert.equal(h.state().phase, 'checking')
      assert.equal(h.state().errorCode, undefined, 'temporary failures remain running')
      h.time(180100); await h.tick()
    }
    assert.ok(h.state().errorCode, kind); assert.equal(h.counts.createCanvas, 0, kind)
  }
})

test('transient probe failures survive worker reload and recover the same canvas without user input', async () => {
  let now = 100, calls = 0, creates = 0
  let state = startCanvasPreparation('recover', null, existing, 'recover')
  const io = {
    now: () => now, save: async next => { state = structuredClone(next) },
    listTabs: async () => [{ id: 1, url: existing, status: 'complete' }],
    createTab: async () => { creates++; assert.fail('must reuse') },
    call: async () => {
      calls++
      if (calls === 1) throw new Error('connection lost')
      if (calls === 2) return { ok: false, code: 'page_changed' }
      return { ok: true, ready: true, sessionURL: existing }
    },
  }
  for (let i = 0; i < 4; i++) {
    await advanceCanvasPreparation(structuredClone(state), io)
    assert.ok(!state.errorCode)
    now += 10000
  }
  assert.equal(state.phase, 'ready'); assert.equal(calls, 3); assert.equal(creates, 0)
})

test('opening the same canvas can recover a lost acknowledgement without creating a replacement', async () => {
  let now = 100, opens = 0, mounted = false
  let state = startPinnedCanvasPreparation({ id: 'reopen', target: { canvasUrl: existing, nodeId: 'node' } }, null, 'op')
  const io = {
    now: () => now, save: async next => { state = structuredClone(next) },
    listTabs: async () => [{ id: 1, url: existing, status: 'complete' }],
    createTab: async () => assert.fail('must not create'),
    call: async (_, command) => {
      if (command === 'probe-canvas') return { ok: true, ready: mounted, openCanvas: !mounted, sessionURL: existing }
      assert.equal(command, 'open-existing-canvas'); opens++
      if (opens === 1) throw new Error('lost opening reply')
      mounted = true; return { ok: true }
    },
  }
  await advanceCanvasPreparation(state, io)
  assert.ok(!state.errorCode); assert.equal(opens, 1)
  now += 10000
  await advanceCanvasPreparation(structuredClone(state), io)
  now += 10000
  await advanceCanvasPreparation(structuredClone(state), io)
  assert.equal(state.phase, 'ready'); assert.equal(opens, 2); assert.equal(state.pinnedURL, existing)
})
test('unconfirmed in-flight creation is reconciled and reused across jobs, never discarded', () => {
  const saved = { id: 'original', jobId: 'stopped-job', phase: 'waiting', selectIntent: true, tabId: 9 }
  const resumed = startCanvasPreparation('next-job', saved, '', 'new-id')
  assert.equal(resumed.id, 'original'); assert.equal(resumed.tabId, 9); assert.equal(resumed.jobId, 'next-job')
  assert.equal(resumed.phase, 'waiting'); assert.equal(resumed.recoveredCreation, true)
})

test('a new task rechecks the identified old canvas without inheriting its pause or expired timer', async () => {
  const saved = { id: 'original-create', jobId: 'stopped-job', phase: 'selecting', selectIntent: true, submitIntent: true, sessionURL: existing, tabId: null,
    errorCode: 'canvas_uncertain', startedAt: 1, probeStartedAt: 1, probeRetryAt: 99999999, probeRetries: 8, probeTabId: 99, probeCandidateURL: other }
  let state = startCanvasPreparation('new-job', saved, other, 'unused-new-operation')
  assert.equal(state.id, saved.id)
  assert.equal(state.phase, 'checking')
  assert.equal(state.errorCode, '')
  assert.equal(state.pinnedURL, existing)
  assert.equal(state.selectIntent, true)
  assert.equal(state.submitIntent, true)
  let opened = false, calls = []
  const io = { now: () => 3600000, save: async value => { state = structuredClone(value) }, listTabs: async () => [{ id: 5, url: existing, status: 'complete' }],
    createTab: async () => assert.fail('must reuse original canvas tab'),
    call: async (tabId, command, payload) => {
      calls.push(command); assert.equal(tabId, 5); assert.equal(payload.sessionURL, existing)
      if (command === 'probe-canvas') return { ok: true, ready: opened, openCanvas: !opened, sessionURL: existing }
      assert.equal(command, 'open-existing-canvas'); opened = true; return { ok: true }
    } }
  await advanceCanvasPreparation(state, io)
  assert.equal(state.probeStartedAt, 3600000)
  await advanceCanvasPreparation(structuredClone(state), io)
  assert.equal(state.phase, 'ready')
  assert.equal(state.jobId, 'new-job')
  assert.deepEqual(calls, ['probe-canvas', 'open-existing-canvas', 'probe-canvas'])
  assert.equal(saved.errorCode, 'canvas_uncertain', 'original operation object is not mutated')
})

test('an inaccessible identified old canvas cannot fall through to discovery or new creation', async () => {
  for (const result of [{ ok: true, notCanvas: true }, { ok: true, unavailable: true }, { ok: false, code: 'login' }, { ok: false, code: 'verification' }]) {
    const initial = startCanvasPreparation('new-job', { jobId: 'old-job', phase: 'waiting', selectIntent: true, sessionURL: existing, errorCode: 'canvas_uncertain' }, other, 'new-op')
    const next = await advanceCanvasPreparation(initial, { now: () => 100, save: async () => {}, listTabs: async () => [{ id: 1, url: existing, status: 'complete' }],
      call: async (_, command) => { assert.equal(command, 'probe-canvas'); return result } })
    assert.ok(next.errorCode)
    assert.equal(next.pinnedURL, existing)
    assert.equal(next.phase, 'checking')
  }
})

test('no identified session means no reset or guessed adoption, and the same paused task stays paused', () => {
  const saved = { id: 'original', jobId: 'old-job', phase: 'selecting', selectIntent: true, errorCode: 'canvas_uncertain', startedAt: 1 }
  for (const sessionURL of ['', 'https://other.example/chat/123', 'https://www.doubao.com/chat/123?other=1']) {
    const next = startCanvasPreparation('new-job', { ...saved, sessionURL }, existing, 'new-op')
    assert.equal(next.errorCode, 'canvas_uncertain')
    assert.equal(next.phase, 'selecting')
    assert.equal(next.id, saved.id)
  }
  const same = { ...saved, sessionURL: existing }
  assert.equal(startCanvasPreparation('old-job', same, other, 'new-op'), same)
})

test('explicit continue of an inherited pause rechecks only its identified original canvas', () => {
  const saved = { id: 'original', jobId: 'current', phase: 'selecting', selectIntent: true, sessionURL: existing, recoveredCreation: true, errorCode: 'canvas_uncertain', startedAt: 1 }
  const next = resumeCanvasPreparation(saved, 'current', 3600000)
  assert.equal(next.phase, 'checking')
  assert.equal(next.pinnedURL, existing)
  assert.equal(next.errorCode, '')
  assert.equal(next.probeStartedAt, 3600000)
  assert.equal(next.id, saved.id)
  assert.equal(next.selectIntent, true)
})
