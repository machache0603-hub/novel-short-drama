'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Store, validateBaseUrl, taskFile, ensureReplaceable, sameAcceptedReceipt } = require('../app/storage.cjs');
const { downloadMedia, saveMedia } = require('../app/media.cjs');

test('connection is origin scoped and rejects remote cleartext and credentials', () => {
  assert.equal(validateBaseUrl('https://canvas.example'), 'https://canvas.example');
  assert.equal(validateBaseUrl('http://localhost:8080'), 'http://localhost:8080');
  for (const value of ['http://canvas.example','https://user:pass@canvas.example','https://canvas.example/path','https://canvas.example/?token=secret']) assert.throws(() => validateBaseUrl(value));
});
test('private connection encryption and checkpoint identity are retained', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-client-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const safe = { isEncryptionAvailable: () => true, encryptString: value => Buffer.from('wrapped:' + value), decryptString: value => value.toString().slice(8) };
  const store = new Store(root, safe); await store.saveConfig({ token: 'cv.test', baseUrl: 'https://canvas.example' });
  assert.equal((await store.config()).token, 'cv.test');
  assert.ok(!(await fs.readFile(path.join(root, 'connection.json'), 'utf8')).includes('"token"'));
  const job = { id: 'cv_task', attempt: 1 }; await store.saveCheckpoint(job, { phase: 'submitting', requestId: 'original' });
  assert.equal((await store.checkpoint(job)).requestId, 'original');
  assert.throws(() => taskFile(root, { id: '../outside', attempt: 1 }));
});
test('media redirect cannot escape allowlist and size remains bounded', async () => {
  const protocol = { safeMediaUrl: value => value.startsWith('https://media.example/') ? value : '', validateMediaBytes: bytes => ({ mime: 'video/mp4', extension: 'mp4', size: bytes.length }) };
  await assert.rejects(downloadMedia(async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }), 'https://media.example/a', protocol), /media_origin_rejected/);
  await assert.rejects(downloadMedia(async () => new Response('x', { headers: { 'content-length': 201 * 1024 * 1024 } }), 'https://media.example/a', protocol), /media_download_failed/);
});

test('failure diagnostics survive restart independently of the original checkpoint', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-failure-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new Store(root), job = { id: 'cv_task', attempt: 1 }, checkpoint = { schemaVersion: 1, phase: 'failed', requestId: 'original' };
  await store.saveCheckpoint(job, checkpoint);
  await store.saveFailure(job, { phase: 'failed', reason: 'generation_failed', diagnostic: { stage: 'generation_poll', assetStatus: 3, taskCode: 112, token: 'private' }, message: 'private' });
  const record = JSON.parse(await fs.readFile(path.join(root, 'diagnostics/cv_task-1.json'), 'utf8'));
  assert.equal(record.diagnostic.taskCode, 112);
  assert.equal(JSON.stringify(record).includes('private'), false);
  assert.deepEqual(await new Store(root).checkpoint(job), checkpoint);
});
test('result local save is idempotent and never overwrites different content', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-media-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'result.mp4'); await saveMedia(file, Buffer.from('same')); await saveMedia(file, Buffer.from('same'));
  await assert.rejects(saveMedia(file, Buffer.from('different')), /media_content_conflict/);
});
test('re-pair cannot discard an unfinished or unreadable original connection', async () => {
  const connection = { pendingJob: { id: 'cv_original', attempt: 1 } };
  for (const phase of ['attention','review','generating','downloading']) await assert.rejects(ensureReplaceable(connection, async () => ({ phase })), /pending_task_requires_attention/);
  await assert.rejects(ensureReplaceable(connection, async () => { throw Error('network_unknown'); }), /network_unknown/);
  await assert.rejects(ensureReplaceable(connection, async () => null), /pending_task_requires_attention/);
  for (const phase of ['done','failed','stopped']) await ensureReplaceable(connection, async () => ({ ...connection.pendingJob,phase }));
});
test('cached upload needs exact accepted job, attempt and remote receipt', () => {
  const job = { id: 'cv_original', attempt: 1 }, local = { schemaVersion: 1, jobId: job.id, attempt: 1, submission: 'accepted', stage: 'received', workspaceId: 'workspace', itemId: 'node', requestId: 'request', taskIds: { canvas_id: 'canvas', canvas_sub_id: 'sub' } };
  assert.equal(sameAcceptedReceipt(job, local, structuredClone(local)), true);
  for (const replacement of [{ requestId: 'other' }, { submission: 'unknown' }, { taskIds: { canvas_id: 'canvas', canvas_sub_id: 'manual-new-generation' } }]) assert.equal(sameAcceptedReceipt(job, local, { ...local, ...replacement }), false);
  assert.equal(sameAcceptedReceipt({ ...job, attempt: 2 }, local, local), false);
});
