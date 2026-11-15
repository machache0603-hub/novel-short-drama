'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createReferenceCache, MIN_MAX_BYTES } = require('../app/reference-cache.cjs');
const { Store, REUSE_MAX_AGE_MS } = require('../app/storage.cjs');
const { retryTransport } = require('../app/persistence-errors.cjs');
const { createClient } = require('../../../packages/canvas-protocol/client.js');
const { uploadReference, createResources } = require('../../../packages/canvas-protocol/reference-transfer.js');

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const ref = (fill, size = 2048) => { const bytes = Buffer.alloc(size, fill); return { bytes, reference: { assetId: 'asset-' + fill, referenceIndex: 0, kind: 'image', name: 'a.png', mime: 'image/png', size, sha256: sha(bytes) } }; };
const roots = [];
test.after(() => Promise.all(roots.map(root => fs.rm(root, { recursive: true, force: true }))));
async function temp() { const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mojian-ref-cache-')); roots.push(root); return root; }
const cacheFile = (root, value) => path.join(root, 'cache', value.sha256.slice(0, 2), value.sha256 + '.bin');
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
async function until(check) { for (let count = 0; count < 400; count++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 5)); } assert.fail('fixture did not settle'); }

test('a miss downloads once and stores; a later hit reads the verified local copy without downloading', async () => {
  const root = await temp(), { bytes, reference } = ref(1);
  const cache = createReferenceCache({ settingsFile: path.join(root, 'settings.json'), defaultDirectory: path.join(root, 'cache') });
  await cache.load();
  let downloads = 0;
  const download = async () => { downloads++; return new Uint8Array(bytes); };
  assert.deepEqual(Buffer.from(await cache.read(reference, download)), bytes);
  assert.deepEqual(await fs.readFile(cacheFile(root, reference)), bytes);
  assert.deepEqual(Buffer.from(await cache.read(reference, download)), bytes);
  assert.equal(downloads, 1);
  const state = await cache.state();
  assert.equal(state.files, 1); assert.equal(state.usedBytes, bytes.length);
});

test('a corrupted or truncated local copy is deleted and downloaded again, never used', async () => {
  const root = await temp(), { bytes, reference } = ref(2);
  const cache = createReferenceCache({ defaultDirectory: path.join(root, 'cache') });
  let downloads = 0;
  const download = async () => { downloads++; return new Uint8Array(bytes); };
  await cache.read(reference, download);
  for (const damaged of [Buffer.alloc(bytes.length, 9), bytes.subarray(0, 100)]) {
    await fs.writeFile(cacheFile(root, reference), damaged);
    assert.deepEqual(Buffer.from(await cache.read(reference, download)), bytes);
  }
  assert.equal(downloads, 3);
  assert.deepEqual(await fs.readFile(cacheFile(root, reference)), bytes);
});

test('a download that does not match the expected SHA256 is rejected and not stored', async () => {
  const root = await temp(), { reference } = ref(3);
  const cache = createReferenceCache({ defaultDirectory: path.join(root, 'cache') });
  await assert.rejects(cache.read(reference, async () => new Uint8Array(reference.size)), { reason: 'reference_invalid' });
  await assert.rejects(fs.stat(cacheFile(root, reference)), { code: 'ENOENT' });
});

test('concurrent tasks needing the same content share one download, and website downloads are globally limited', async () => {
  const root = await temp();
  const cache = createReferenceCache({ defaultDirectory: path.join(root, 'cache'), downloads: 2 });
  let active = 0, peak = 0, calls = 0;
  const items = [4, 5, 6, 7].map(fill => ref(fill));
  const download = item => async () => { calls++; active++; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 30)); active--; return new Uint8Array(item.bytes); };
  const results = await Promise.all(items.flatMap(item => [1, 2, 3].map(() => cache.read(item.reference, download(item)))));
  assert.equal(calls, 4, 'each content downloaded once even with three concurrent tasks');
  assert.equal(peak, 2, 'never more than the configured downloads at once');
  results.forEach((value, index) => assert.deepEqual(Buffer.from(value), items[Math.floor(index / 3)].bytes));
});

test('stopping the first task leaves the shared client download and the other task upload intact', { timeout: 5000 }, async () => {
  const root = await temp(), { bytes, reference } = ref(21);
  const cache = createReferenceCache({ defaultDirectory: path.join(root, 'cache') }), pool = createResources();
  const owner = new AbortController(), follower = new AbortController(), started = deferred();
  let body, sharedSignal, downloads = 0;
  const first = createClient({ baseUrl: 'https://fixture.invalid', fetch: async (_url, options) => {
    downloads++; sharedSignal = options.signal;
    const stream = new ReadableStream({ start(value) { body = value; }, cancel() {} });
    started.resolve();
    return new Response(stream, { headers: { 'content-type': reference.mime, 'content-length': String(reference.size) } });
  } });
  const other = createClient({ baseUrl: 'https://fixture.invalid', fetch: async () => assert.fail('a second download is unnecessary') });
  const pageCalls = [], receipts = [];
  const run = (id, controller, worker, value) => uploadReference({ worker, job: { id, attempt: 1 }, reference: value, requestId: id + ':ref', cache, pool, signal: controller.signal,
    authorize: async reserve => reserve(), record: async receipt => receipts.push({ id, receipt }), page: async action => {
      pageCalls.push({ id, action });
      return { ok: true, ...(action === 'prepare' ? { phase: 'prepared' } : action === 'start' ? { phase: 'uploaded', receipt: { assetId: value.assetId, sha256: value.sha256, referenceIndex: value.referenceIndex, uri: 'tos-cn-fixture/original', width: 640, height: 360, format: 'png' } } : {}) };
    } });
  const original = run('cv_first', owner, first, reference), stoppedOriginal = assert.rejects(original, { reason: 'stopped' });
  await started.promise;
  const nextReference = { ...reference, assetId: 'different-asset-same-bytes', referenceIndex: 1 };
  const next = run('cv_second', follower, other, nextReference);
  await until(() => pool.state.bytes === reference.size * 2);
  // The second upload has entered cache.read synchronously after its ready/byte reservation.
  await new Promise(resolve => setImmediate(resolve));
  owner.abort(); first.abort();
  await stoppedOriginal;
  assert.equal(sharedSignal.aborted, false, 'a remaining task still owns the shared download');
  body.enqueue(bytes); body.close();
  await next;
  assert.equal(downloads, 1);
  assert.deepEqual(pageCalls.filter(value => value.action === 'start').map(value => value.id), ['cv_second']);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].receipt.assetId, nextReference.assetId);
  assert.equal(receipts[0].receipt.referenceIndex, 1);
  assert.equal(receipts[0].receipt.sha256, reference.sha256);
  assert.equal(pool.state.bytes, 0); assert.equal(pool.state.active, 0);
});

test('stopping a follower only detaches its wait and never cancels the remaining download', async () => {
  const root = await temp(), { bytes, reference } = ref(22), ready = deferred(), finish = deferred();
  const cache = createReferenceCache({ defaultDirectory: path.join(root, 'cache') });
  const owner = new AbortController(), follower = new AbortController();
  let sharedSignal;
  const original = cache.read(reference, signal => { sharedSignal = signal; ready.resolve(); return finish.promise; }, { signal: owner.signal });
  await ready.promise;
  const next = cache.read(reference, async () => assert.fail('shared download'), { signal: follower.signal });
  const stoppedNext = assert.rejects(next, { reason: 'stopped' });
  follower.abort(); await stoppedNext;
  assert.equal(sharedSignal.aborted, false);
  finish.resolve(bytes);
  assert.deepEqual(Buffer.from(await original), bytes);
});

test('the last stopped consumer cancels and waits for real transport cleanup before the task settles', async () => {
  const root = await temp(), { reference } = ref(23), ready = deferred(), finish = deferred();
  const cache = createReferenceCache({ defaultDirectory: path.join(root, 'cache') });
  const owner = new AbortController(), follower = new AbortController();
  let sharedSignal, lastSettled = false;
  const original = cache.read(reference, signal => { sharedSignal = signal; ready.resolve(); return finish.promise; }, { signal: owner.signal });
  const stoppedOriginal = assert.rejects(original, { reason: 'stopped' });
  await ready.promise;
  const next = cache.read(reference, async () => assert.fail('shared download'), { signal: follower.signal });
  const stoppedNext = assert.rejects(next, { reason: 'stopped' }).then(() => { lastSettled = true; });
  owner.abort(); await stoppedOriginal;
  follower.abort();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sharedSignal.aborted, true);
  assert.equal(lastSettled, false, 'installer barriers still see the task until physical cleanup');
  finish.reject(Object.assign(Error('transport_timeout'), { reason: 'transport_timeout' }));
  await stoppedNext;
  assert.equal(lastSettled, true);
  assert.equal((await cache.state()).files, 0);
});

test('queued shared work uses a remaining task when its first consumer stops before download starts', async () => {
  const root = await temp(), blocker = ref(24), shared = ref(25), ready = deferred(), finish = deferred();
  const cache = createReferenceCache({ defaultDirectory: path.join(root, 'cache'), downloads: 1 });
  const occupied = cache.read(blocker.reference, () => { ready.resolve(); return finish.promise; });
  await ready.promise;
  const owner = new AbortController(); let firstCalls = 0, remainingCalls = 0;
  const first = cache.read(shared.reference, async () => { firstCalls++; return shared.bytes; }, { signal: owner.signal });
  const stoppedFirst = assert.rejects(first, { reason: 'stopped' });
  const remaining = cache.read(shared.reference, async () => { remainingCalls++; return shared.bytes; });
  owner.abort(); await stoppedFirst;
  finish.resolve(blocker.bytes); await occupied;
  assert.deepEqual(Buffer.from(await remaining), shared.bytes);
  assert.equal(firstCalls, 0); assert.equal(remainingCalls, 1);
});

test('cancelled queued work is removed and cannot erase a replacement download for the same SHA', async () => {
  const root = await temp(), blocker = ref(26), shared = ref(27), ready = deferred(), finish = deferred();
  const cache = createReferenceCache({ defaultDirectory: path.join(root, 'cache'), downloads: 1 });
  const occupied = cache.read(blocker.reference, () => { ready.resolve(); return finish.promise; });
  await ready.promise;
  const owner = new AbortController(); let cancelledCalls = 0, replacementCalls = 0;
  const first = cache.read(shared.reference, async () => { cancelledCalls++; return shared.bytes; }, { signal: owner.signal });
  const stoppedFirst = assert.rejects(first, { reason: 'stopped' });
  owner.abort();
  const replacement = cache.read(shared.reference, async () => { replacementCalls++; return shared.bytes; });
  await stoppedFirst;
  finish.resolve(blocker.bytes); await occupied;
  await replacement;
  await cache.read(shared.reference, async () => assert.fail('replacement is cached'));
  assert.equal(cancelledCalls, 0); assert.equal(replacementCalls, 1);
});

test('cache writes and deletion notify usage changes automatically and coalesce concurrent updates', async () => {
  const root = await temp(), items = [28, 29, 30].map(fill => ref(fill)), updates = [];
  const cache = createReferenceCache({ defaultDirectory: path.join(root, 'cache'), onChange: async () => updates.push(await cache.state()) });
  await Promise.all(items.map(item => cache.read(item.reference, async () => item.bytes)));
  await until(() => updates.length > 0);
  assert.equal(updates.length, 1, 'concurrent files share one delayed usage refresh');
  assert.equal(updates[0].files, items.length);
  assert.equal(updates[0].usedBytes, items.reduce((sum, item) => sum + item.bytes.length, 0));
  await cache.clear();
  await until(() => updates.length > 1);
  assert.equal(updates.at(-1).files, 0); assert.equal(updates.at(-1).usedBytes, 0);
});

test('the size cap evicts the least recently used files first', async () => {
  const root = await temp(), updates = [];
  const cache = createReferenceCache({ settingsFile: path.join(root, 'settings.json'), defaultDirectory: path.join(root, 'cache'), onChange: async () => updates.push(await cache.state()) });
  await cache.load();
  await cache.configure({ maxBytes: MIN_MAX_BYTES });
  const size = 100 * 1024 * 1024;
  const make = fill => { const bytes = Buffer.alloc(size, fill); return { bytes, reference: { assetId: 'big-' + fill, kind: 'image', mime: 'image/png', size, sha256: sha(bytes) } }; };
  const a = make(1), b = make(2), c = make(3);
  await cache.read(a.reference, async () => new Uint8Array(a.bytes));
  await new Promise(resolve => setTimeout(resolve, 20));
  await cache.read(b.reference, async () => new Uint8Array(b.bytes));
  await new Promise(resolve => setTimeout(resolve, 20));
  // a is touched again, so b becomes the least recently used.
  await cache.read(a.reference, async () => assert.fail('cached'));
  await cache.read(c.reference, async () => new Uint8Array(c.bytes));
  await cache.prune();
  const left = (await fs.readdir(path.join(root, 'cache'), { recursive: true })).filter(name => name.endsWith('.bin')).map(name => path.basename(name, '.bin'));
  assert.deepEqual(left.sort(), [a.reference.sha256, c.reference.sha256].sort());
  await until(() => updates.at(-1)?.files === 2 && updates.at(-1)?.usedBytes === size * 2);
});

test('disabled cache passes downloads through; settings persist and reuse stays off by default', async () => {
  const root = await temp(), { bytes, reference } = ref(8);
  const settingsFile = path.join(root, 'settings.json');
  const cache = createReferenceCache({ settingsFile, defaultDirectory: path.join(root, 'cache') });
  await cache.load();
  assert.equal(cache.settings.reuseUploads, false);
  await cache.configure({ enabled: false });
  let downloads = 0;
  await cache.read(reference, async () => { downloads++; return new Uint8Array(bytes); });
  await cache.read(reference, async () => { downloads++; return new Uint8Array(bytes); });
  assert.equal(downloads, 2);
  await assert.rejects(fs.stat(cacheFile(root, reference)), { code: 'ENOENT' });
  const other = path.join(root, 'elsewhere');
  await cache.configure({ enabled: true, reuseUploads: true, directory: other, maxBytes: 5 * 1024 ** 3 });
  const reloaded = createReferenceCache({ settingsFile, defaultDirectory: path.join(root, 'cache') });
  await reloaded.load();
  assert.deepEqual(reloaded.settings, { enabled: true, reuseUploads: true, directory: path.resolve(other), maxBytes: 5 * 1024 ** 3 });
  await reloaded.configure({ directory: '' });
  assert.equal(reloaded.settings.directory, path.join(root, 'cache'));
});

test('clear removes cached files but keeps files currently being read', async () => {
  const root = await temp(), first = ref(10), second = ref(11);
  const cache = createReferenceCache({ defaultDirectory: path.join(root, 'cache') });
  await cache.read(first.reference, async () => new Uint8Array(first.bytes));
  let finish;
  const pending = cache.read(second.reference, () => new Promise(resolve => { finish = () => resolve(new Uint8Array(second.bytes)); }));
  await new Promise(resolve => setTimeout(resolve, 10));
  await cache.clear();
  await assert.rejects(fs.stat(cacheFile(root, first.reference)), { code: 'ENOENT' });
  finish(); await pending;
  assert.deepEqual(await fs.readFile(cacheFile(root, second.reference)), second.bytes);
});

test('session reuse records are written only for registered receipts and read back only by the same session', async () => {
  const root = await temp(), { reference } = ref(12);
  const store = new Store(root, { isEncryptionAvailable: () => false });
  const job = { id: 'cv_one', attempt: 1, sessionId: 'session-a', references: [reference] };
  const receipt = { assetId: reference.assetId, sha256: reference.sha256, referenceIndex: 0, uri: 'tos-cn-i-fixture/one.png', width: 640, height: 360, format: 'png' };
  await store.recordReusableUploads(job, { references: [{ ...receipt, phase: 'uploaded' }] });
  assert.equal(await store.reusableUpload(job, reference), undefined, 'not yet registered');
  const now = 1_800_000_000_000;
  await store.recordReusableUploads(job, { references: [{ ...receipt, phase: 'registered', resourceId: '123' }] }, now);
  const saved = JSON.parse(await fs.readFile(store.reusableUploadFile(reference), 'utf8'));
  assert.equal(saved.receipt.resourceId, undefined); assert.equal(JSON.stringify(saved).includes('123'), false);
  const next = { id: 'cv_two', attempt: 1, sessionId: 'session-a' };
  const reused = await store.reusableUpload(next, { ...reference, assetId: 'renamed-asset', referenceIndex: 3 }, REUSE_MAX_AGE_MS, now + 1000);
  assert.deepEqual(reused, { assetId: 'renamed-asset', sha256: reference.sha256, referenceIndex: 3, width: 640, height: 360, uri: 'tos-cn-i-fixture/one.png', format: 'png' });
  assert.equal(await store.reusableUpload({ ...next, sessionId: 'session-b' }, reference, REUSE_MAX_AGE_MS, now + 1000), undefined, 'another guest session never sees it');
  assert.equal(await store.reusableUpload(next, reference, REUSE_MAX_AGE_MS, now + REUSE_MAX_AGE_MS + 1), undefined, 'expired');
  assert.equal(await store.reusableUpload(next, { ...reference, size: reference.size + 1 }, REUSE_MAX_AGE_MS, now + 1000), undefined, 'different content shape');
  await store.forgetReusableUpload(reference);
  assert.equal(await store.reusableUpload(next, reference, REUSE_MAX_AGE_MS, now + 1000), undefined, 'forgotten after a failed reuse');
  await fs.writeFile(store.reusableUploadFile(reference), '{broken');
  assert.equal(await store.reusableUpload(next, reference, REUSE_MAX_AGE_MS, now + 1000), undefined, 'unreadable record falls back to upload');
});

test('website reports retry transport failures and 5xx with backoff, but not explicit rejections or stops', async () => {
  const waits = [];
  const wait = async ms => { waits.push(ms); };
  let calls = 0;
  assert.equal(await retryTransport(async () => { if (++calls < 3) throw Object.assign(Error('t'), { reason: 'transport_timeout' }); return 'ok'; }, { wait }), 'ok');
  assert.deepEqual(waits, [2000, 5000]);
  calls = 0;
  await assert.rejects(retryTransport(async () => { calls++; throw Object.assign(Error('w'), { reason: 'worker_error', diagnostic: { httpStatus: 503 } }); }, { wait }), { reason: 'worker_error' });
  assert.equal(calls, 4, 'three retries, then the original error');
  for (const failure of [{ reason: 'worker_error', diagnostic: { httpStatus: 409 } }, { reason: 'session_unavailable' }, { reason: 'stopped' }]) {
    calls = 0;
    await assert.rejects(retryTransport(async () => { calls++; throw Object.assign(Error('x'), failure); }, { wait }), { reason: failure.reason });
    assert.equal(calls, 1);
  }
  const controller = new AbortController();
  calls = 0;
  const pending = retryTransport(async () => { calls++; throw Object.assign(Error('t'), { reason: 'transport_timeout' }); }, { signal: controller.signal, delays: [60000] });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(pending, { reason: 'stopped' });
  assert.equal(calls, 1);
});
