'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { executeTask } = require('../app/executor.cjs');
const { Store } = require('../app/storage.cjs');

for (const diskFailure of [false, true]) test('first failure is durable before terminal publication and cleanup; disk failure=' + diskFailure, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-failure-host-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const job = { id: 'cv_original', attempt: 1, sessionId: 'original-session', prompt: 'isolated fixture', params: { mode: 'text', durationSec: 5, aspectRatio: '16:9' } };
  const cp = { schemaVersion: 1, jobId: job.id, attempt: 1, stage: 'accepted', phase: 'accepted', submission: 'accepted', workspaceId: 'workspace', conversationId: 'conversation', itemId: 'item', requestId: 'request', taskIds: { canvas_id: 'canvas', canvas_sub_id: 'sub' }, deadlineAt: Date.now() + 60000 };
  const store = new Store(root); await store.saveCheckpoint(job, cp);
  if (diskFailure) store.saveFailure = async () => { throw Error('private disk path'); };
  let state = { ...job, checkpoint: structuredClone(cp), phase: 'generating', submission: 'accepted' }, closed = false, released = false;
  const events = [], remotePaths = [];
  const env = vm.createContext({ window: {}, location: { origin: 'https://www.doubao.com', pathname: '/chat/' }, document: { cookie: '' }, performance: { getEntriesByType: () => [{ name: 'https://www.doubao.com/samantha/environment?aid=fixture&device_id=fixture' }] }, URL, URLSearchParams, AbortController, AbortSignal, crypto: globalThis.crypto, setTimeout, fetch: async resource => {
    const pathname = new URL(resource, 'https://www.doubao.com').pathname; remotePaths.push(pathname);
    assert.equal(pathname, '/creativity/canvas_workspace/doc/get', 'an accepted original job must not submit again');
    return new Response(JSON.stringify({ code: 0, data: { snapshot: { canvas_workspace_id: 'workspace', version: '3', doc: { items: { item: { id: 'item', type: 102, ext: { mojian_canvas_protocol_v1: job.id + ':1' }, asset: { status: 3, gen_task_info: { code: 212, extras: cp.taskIds } } } } } } } }));
  } });
  const target = { isDestroyed: () => closed, close: async () => { closed = true; }, webContents: { executeJavaScript: source => vm.runInContext(source, env) } };
  const api = { getJob: async () => ({ ...structuredClone(state), reclaimable: state.phase === 'failed' }), event: async (_id, _attempt, event) => {
    if (state.phase === 'failed') { assert.deepEqual(event, events[0], 'the server refuses changed terminal updates'); return; }
    if (event.phase === 'failed') {
      assert.equal(diskFailure, false);
      const local = JSON.parse(await fs.readFile(path.join(root, 'diagnostics/cv_original-1.json'), 'utf8'));
      assert.deepEqual(local.diagnostic, event.diagnostic);
      assert.equal(event.reason, 'generation_failed');
      assert.equal(event.diagnostic.taskCode, 212);
    }
    events.push(structuredClone(event)); state = { ...state, ...structuredClone(event) };
  } };
  await executeTask({ job, active: { controller: new AbortController() }, api, sessionId: job.sessionId, registry: { release: async () => { released = true; } }, store, heldTargets: new Map(), createAccount: async () => target, publish() {}, transferGate: action => action() });
  assert.equal(remotePaths.length, 1);
  assert.equal(state.phase, diskFailure ? 'attention' : 'failed');
  assert.equal(state.reason, diskFailure ? 'storage_unknown' : 'generation_failed');
  assert.equal(released, !diskFailure);
  assert.equal(JSON.stringify(events).includes('private'), false);
});
