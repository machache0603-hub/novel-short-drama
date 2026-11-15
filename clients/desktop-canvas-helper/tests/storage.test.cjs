'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Store, validateBaseUrl, taskFile, ensureReplaceable, sameAcceptedReceipt } = require('../app/storage.cjs');
const { downloadMedia, saveMedia } = require('../app/media.cjs');

test('local request diagnostics retain only closed operation names and safe numbers', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-request-metrics-')); t.after(() => fs.rm(root, { recursive:true, force:true }));
  const store = new Store(root), job = {id:'cv_metrics',attempt:1};
  const value = {count:2,totalMs:12,maxMs:8,failures:0};
  await store.saveRequestMetrics(job,{getJob:{...value,token:'private'},url:'private',events:value});
  const saved = JSON.parse(await fs.readFile(path.join(root,'request-diagnostics/cv_metrics-1.json'),'utf8'));
  assert.deepEqual(saved,{jobId:job.id,attempt:1,requests:{getJob:value,events:value}});
  assert.doesNotMatch(JSON.stringify(saved),/private|url|token/);
  assert.throws(() => store.saveRequestMetrics(job,{getJob:{...value,totalMs:-1}}));
});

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

test('upload audit keeps the first SDK error through timeout, restart and later generation failure',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'canvas-upload-audit-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const store=new Store(root),job={id:'cv_original',attempt:1,sessionId:'original_session'},first={referenceIndex:0,revision:0,state:'sdk_error',stage:'prepare',code:4000,httpStatus:503,error:'server'};
 await store.recordUploadDiagnostic(job,{stage:'reference_upload',referenceIndex:0,uploadState:'sdk_error',uploadCode:4000,uploadFirst:first,uploadHistory:[first]});
 const diagnostic=await new Store(root).recordUploadDiagnostic(job,{stage:'reference_upload',referenceIndex:0,uploadState:'upload_timeout',uploadRevision:1,uploadHistory:[{referenceIndex:0,revision:1,state:'upload_timeout',error:'timeout'}]});
 assert.equal(diagnostic.uploadFirst.code,4000);assert.equal(diagnostic.uploadHistory.length,2);assert.equal(diagnostic.httpStatus,undefined);
 await store.saveFailure(job,{phase:'failed',reason:'generation_failed',diagnostic:{stage:'generation_poll',assetStatus:3,taskCode:2}});
 const original=JSON.parse(await fs.readFile(path.join(root,'upload-diagnostics/cv_original-1.json'),'utf8'));assert.equal(original.diagnostic.uploadFirst.code,4000);
 await assert.rejects(store.recordUploadDiagnostic({...job,sessionId:'different'},diagnostic),/local_storage_unavailable/);
});
test('reference receipts survive a process restart, reject changed scope and clean only their own job',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'canvas-reference-receipt-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const store=new Store(root),job={id:'cv_original',attempt:1,sessionId:'original-session'},cp={jobId:job.id,attempt:1,workspaceId:'workspace',conversationId:'conversation'};
  const ref={assetId:'asset',referenceIndex:0,kind:'image',name:'original.png',mime:'image/png',size:123,sha256:'a'.repeat(64),width:640,height:360},value={assetId:ref.assetId,referenceIndex:0,sha256:ref.sha256,uri:'tos-cn-fixture/original',width:640,height:360,format:'png',url:'private'};
  await store.saveReferenceReceipt(job,cp,ref,value);const restarted=new Store(root);
  assert.equal((await restarted.referenceReceipt(job,cp,ref)).uri,value.uri);assert.equal((await fs.readFile(store.referenceFile(job,ref),'utf8')).includes('private'),false);
  await assert.rejects(store.saveReferenceReceipt(job,cp,ref,{...value,uri:'tos-cn-fixture/changed'}));
  await assert.rejects(restarted.referenceReceipt({...job,sessionId:'another'},cp,ref));await assert.rejects(restarted.referenceReceipt(job,{...cp,workspaceId:'another'},ref));
  const other={...job,id:'cv_other'},otherCp={...cp,jobId:other.id};await store.saveReferenceReceipt(other,otherCp,ref,value);await store.clearMedia(job);
  assert.equal(await restarted.referenceReceipt(job,cp,ref),undefined);assert.equal((await restarted.referenceReceipt(other,otherCp,ref)).uri,value.uri);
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
