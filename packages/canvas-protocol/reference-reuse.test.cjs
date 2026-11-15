'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createClient } = require('./client.js');
const { uploadReference, createResources } = require('./reference-transfer.js');

const bytes = Buffer.alloc(4096, 3);
const reference = { assetId: 'owned-image', referenceIndex: 0, kind: 'image', name: 'image.png', mime: 'image/png', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
const reused = { uri: 'tos-cn-fixture/reused.png', width: 640, height: 360, format: 'png' };
const page = (events = []) => async action => {
  events.push(action);
  return { ok: true, ...(action === 'start' ? { phase: 'uploaded', receipt: { uri: 'tos-cn-fixture/new.png', width: 640, height: 360, format: 'png' } } : action === 'prepare' ? { phase: 'prepared' } : {}) };
};

test('reference download keeps going while bytes still arrive and stops only after an idle gap', async () => {
  const slowBody = (gapMs, stallAfter) => new ReadableStream({
    async start(controller) {
      for (let index = 0; index < 8; index++) {
        if (index === stallAfter) return; // never closes: simulates a stalled connection
        await new Promise(resolve => setTimeout(resolve, gapMs));
        controller.enqueue(bytes.subarray(index * 512, (index + 1) * 512));
      }
      controller.close();
    },
  });
  const make = stallAfter => createClient({ baseUrl: 'https://canvas.example', token: 'cv.fixture', referenceIdleMs: 80, referenceTotalMs: 5000,
    fetch: async (_url, options) => {
      const body = slowBody(40, stallAfter);
      return new Response(body, { headers: { 'content-type': reference.mime, 'content-length': String(bytes.length) } });
    } });
  // 8 chunks × 40ms = 320ms total, far longer than the 80ms idle window, still succeeds.
  assert.deepEqual(Buffer.from(await make(-1).reference('cv_job', 1, reference)), bytes);
  const began = Date.now();
  await assert.rejects(make(3).reference('cv_job', 1, reference), { reason: 'transport_timeout' });
  assert.ok(Date.now() - began < 2000, 'a stall is detected by the idle window, not the total cap');
});

test('a total cap still bounds a download that trickles forever', async () => {
  const client = createClient({ baseUrl: 'https://canvas.example', token: 'cv.fixture', referenceIdleMs: 1000, referenceTotalMs: 150,
    fetch: async (_url, options) => {
      let timer;
      const body = new ReadableStream({ start(controller) { timer = setInterval(() => controller.enqueue(new Uint8Array(1)), 20); }, cancel() { clearInterval(timer); } });
      return new Response(body, { headers: { 'content-type': reference.mime, 'content-length': String(bytes.length) } });
    } });
  await assert.rejects(client.reference('cv_job', 1, reference), { reason: 'transport_timeout' });
});

test('legacy reference calls still stop when their own client is aborted', async () => {
  let began;
  const ready = new Promise(resolve => { began = resolve; });
  const client = createClient({ baseUrl: 'https://canvas.example', fetch: async () => {
    began();
    return new Response(new ReadableStream({ start() {}, cancel() {} }), { headers: { 'content-type': reference.mime, 'content-length': String(bytes.length) } });
  } });
  const pending = client.reference('cv_job', 1, reference);
  const rejected = assert.rejects(pending, { reason: 'transport_timeout' });
  await ready; client.abort(); await rejected;
});

test('a shared download stopped before its reader exists still waits for reader cancellation cleanup', { timeout: 5000 }, async () => {
  let arrived, deliver, cancelling, finish;
  const ready = new Promise(resolve => { arrived = resolve; }), responseReady = new Promise(resolve => { deliver = resolve; });
  const cancelStarted = new Promise(resolve => { cancelling = resolve; }), cleanup = new Promise(resolve => { finish = resolve; });
  const controller = new AbortController();
  let cancellations = 0, settled = false;
  const client = createClient({ baseUrl: 'https://canvas.example', fetch: async () => {
    arrived(); await responseReady;
    return new Response(new ReadableStream({ start() {}, async cancel() { cancellations++; cancelling(); await cleanup; } }), { headers: { 'content-type': reference.mime, 'content-length': String(bytes.length) } });
  } });
  const pending = client.reference('cv_job', 1, reference, controller.signal);
  const rejected = assert.rejects(pending, { reason: 'transport_timeout' }).then(() => { settled = true; });
  await ready; controller.abort(); deliver();
  await cancelStarted;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false, 'the task must not become idle while the transport is still closing');
  finish(); await rejected;
  assert.equal(cancellations, 1);
});

test('a cache hook supplies the bytes instead of the website download', async () => {
  let downloads = 0, cacheReads = 0;
  const events = [];
  const receipt = await uploadReference({ worker: { reference: async () => { downloads++; return new Uint8Array(bytes); } }, job: { id: 'cv_fixture', attempt: 1 }, reference, requestId: 'r0', authorize: async () => {}, page: page(events), pool: createResources(),
    cache: { read: async (ref, download) => { cacheReads++; assert.equal(ref.sha256, reference.sha256); assert.equal(typeof download, 'function'); return new Uint8Array(bytes); } } });
  assert.equal(cacheReads, 1); assert.equal(downloads, 0);
  assert.equal(receipt.uri, 'tos-cn-fixture/new.png');
  assert.equal(events.filter(event => event === 'start').length, 1);
});

test('a same-session reuse record skips download, page transfer and SDK upload but still journals and authorizes', async () => {
  const events = [], recorded = [];
  let downloads = 0, authorized = 0, dispatched = 0;
  const pool = createResources({ uploadLimit: 1 });
  const receipt = await uploadReference({ worker: { reference: async () => { downloads++; return new Uint8Array(bytes); } }, job: { id: 'cv_fixture', attempt: 1 }, reference, requestId: 'r0',
    authorize: async reserve => { authorized++; return reserve(); }, dispatched: () => { dispatched++; }, page: page(events), pool,
    reuse: async ref => { assert.equal(ref.assetId, reference.assetId); return { ...reused, resourceId: 'stale-resource', phase: 'registered' }; },
    record: async value => { recorded.push(value); } });
  assert.deepEqual(events, [], 'no page action, no SDK upload');
  assert.equal(downloads, 0); assert.equal(authorized, 1); assert.equal(dispatched, 1);
  assert.equal(receipt.uri, reused.uri);
  assert.equal(receipt.resourceId, undefined, 'the old registration is never copied; the new workspace registers again');
  assert.equal(receipt.phase, undefined);
  assert.deepEqual(recorded, [receipt]);
  // The upload slot is returned at once: another upload can proceed.
  const release = await pool.takeUpload('next', AbortSignal.timeout(500)); release();
});

test('an unreadable or invalid reuse record falls back to a normal upload', async () => {
  for (const reuse of [async () => { throw Error('disk'); }, async () => ({ uri: '', width: 0 }), async () => ({ ...reused, format: 'jpeg' })]) {
    const events = [];
    let downloads = 0;
    const receipt = await uploadReference({ worker: { reference: async () => { downloads++; return new Uint8Array(bytes); } }, job: { id: 'cv_fixture', attempt: 1 }, reference, requestId: 'r0', authorize: async () => {}, page: page(events), pool: createResources(), reuse });
    assert.equal(downloads, 1); assert.equal(receipt.uri, 'tos-cn-fixture/new.png');
    assert.equal(events.filter(event => event === 'start').length, 1);
  }
});
