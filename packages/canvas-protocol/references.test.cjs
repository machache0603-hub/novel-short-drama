'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pageReference, installUploadDiagnostics, validateReference, validateReceipt, receiptRecord, cachedReceipt, validateReceipts, buildPrompt, attachments, buildRegistration, LIMITS } = require('./references.js');
const imageBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, ...Buffer.from('local fixture bytes')]);
const videoBytes = Buffer.from([0, 0, 0, 24, 102, 116, 121, 112, ...Buffer.from('local mp4 fixture')]);
function reference(kind = 'image', index = 0) {
  const bytes = kind === 'image' ? imageBytes : videoBytes;
  return { assetId: 'asset-' + index, referenceIndex: index, kind, mime: kind === 'image' ? 'image/png' : 'video/mp4', name: kind === 'image' ? 'reference.png' : 'reference.mp4', size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), md5: crypto.createHash('md5').update(bytes).digest('hex') };
}
function receipt(ref) {
  return { assetId: ref.assetId, referenceIndex: ref.referenceIndex, sha256: ref.sha256, phase: 'uploaded', width: 1280, height: 720, ...(ref.kind === 'image' ? { uri: 'tos-cn-fixture/reference.png', format: 'png' } : { vid: 'vFixture01', duration: 5, format: 'mp4', codec: 'h264' }) };
}
function harness(settings = {}) {
  let uploads = 0, cancelCount = 0, resumeCount = 0, pauseCount = 0, completion, sdkFile, uploadTimer;
  const cancelledHandles = [];
  const controller = new AbortController();
  const master = { id: 'cv_fixture', attempt: 1, route: '/chat/', controller };
  const instance={tasks:{},taskList:{},cancel:handle=>{cancelCount++;cancelledHandles.push(handle);}};
  const uploader = {
    upload(file, hooks) {
      uploads++; sdkFile = file; completion = hooks;
      instance.tasks['sdk-fixture']={status:1,options:{file},task:{tasks:[]},currentTask:1};instance.taskList['sdk-fixture']=[{index:0},{index:1}];
      if (!settings.pending) queueMicrotask(() => {if(settings.error){instance.tasks['sdk-fixture'].status=3;hooks.error(settings.errorEvent||{extra:{errorCode:settings.errorCode,secret:'must not be returned'}});}else succeed();});
      if (settings.reject) return Promise.reject(Error('private native SDK exception'));
      const handle = Object.prototype.hasOwnProperty.call(settings, 'handle') ? settings.handle : 'sdk-fixture';
      return settings.directReturn ? handle : Promise.resolve(handle);
    },
    getInstance: () => instance
  };
  if (settings.resumable) {
    uploader.pause = key => { assert.equal(key,'sdk-fixture'); pauseCount++;if(instance.tasks[key])instance.tasks[key].status=3; };
    uploader.resume = key => { assert.equal(key,'sdk-fixture'); resumeCount++;if(settings.resumeNoop)return;instance.tasks[key].status=1;if(settings.resumePending)return;queueMicrotask(()=>{if(settings.resumeError){instance.tasks[key].status=3;completion.error({extra:{errorCode:1000004}});}else succeed();}); };
  }
  const factory = function () { return ['serviceContainer', 'resourceStore', 'chat-ioc-manager: cannot bind empty service']; };
  const runtime = () => ({ a: async name => { assert.equal(name, 'attachmentUploadStoreService'); if (settings.serviceUnavailable) throw Error('private runtime exception must not escape'); return { getUploader: async kind => { assert.equal(kind, settings.kind || 'image'); return uploader; } }; } });
  runtime.m = { ...(settings.legacy ? { xvn: factory, xv: function () { return ['data-sidebar-hover-trigger', 'DefaultLayoutService', 'sidebar_hover_disabled', 'getCanOpenTemporarily']; }, Mk: function () { return 'flow-account-user-info-store'; } } : { service: factory }), ...(settings.ambiguous ? { duplicate: factory } : {}) };
  const window = { __mojianCanvasProtocolV1: master };
  window[settings.runtime || '__LOADABLE_LOADED_CHUNKS__'] = { push: value => value[2](runtime) };
  const env = { window, location: { origin: 'https://www.doubao.com', pathname: '/chat/' }, crypto: crypto.webcrypto, File, Uint8Array, Uint32Array, Object, Reflect, Number, String, Math, Promise, Error, URL: { createObjectURL: () => 'blob:fixture', revokeObjectURL() {} },
    document: { createElement: () => ({ videoWidth: 1280, videoHeight: 720, duration: 5, removeAttribute() {}, load() {}, set src(_value) { queueMicrotask(() => this.onloadedmetadata?.()); } }) },
    createImageBitmap: async () => ({ width: 1280, height: 720, close() {} }), atob,
    setTimeout: (callback, milliseconds) => settings.manualTimeout && milliseconds === 180000 ? (uploadTimer = { callback }) : setTimeout(callback, milliseconds),
    clearTimeout: timer => { if (timer !== uploadTimer) clearTimeout(timer); }, queueMicrotask };
  const context = vm.createContext(env);
  vm.runInContext('('+installUploadDiagnostics.toString()+')(true)',context);
  vm.runInContext('globalThis.invoke = ' + pageReference.toString(), context);
  const ref = reference(settings.kind || 'image');
  if (settings.bytes) Object.assign(ref, { size: settings.bytes.length, sha256: crypto.createHash('sha256').update(settings.bytes).digest('hex'), md5: crypto.createHash('md5').update(settings.bytes).digest('hex') });
  if(settings.mime)ref.mime=settings.mime;
  if(settings.name)ref.name=settings.name;
  const input = { id: master.id, attempt: master.attempt, requestId: 'reference-fixture', reference: ref };
  const call = (action, extra = {}) => vm.runInContext('invoke', context)(action, { ...input, ...extra });
  const feed = async (extra = {}) => { assert.equal((await call('begin', extra)).phase, 'receiving'); const bytes = settings.bytes || (settings.kind === 'video' ? videoBytes : imageBytes); return call('append', { offset: 0, data: bytes.toString('base64') }); };
  const succeed = () => completion.complete({ uploadResult: settings.kind === 'video' ? { Vid: 'vFixture01', VideoMeta: { Width: 1280, Height: 720, Duration: 5, Format: 'mp4', Codec: 'h264' } } : { ImageUri: settings.badUri?'https://signed.example/secret':'tos-cn-fixture/reference.png', ImageWidth: settings.badDimensions?512:1280, ImageHeight: 720 } });
  return { call, feed, ref, input, master, context, controller, instance, cancelledHandles, succeed, expire: () => uploadTimer.callback(), reactivate:()=>{master.controller=new AbortController();},get uploads() { return uploads; }, get resumes(){return resumeCount;},get pauses(){return pauseCount;}, get cancelled() { return cancelCount; }, get completion() { return completion; }, get file() { return sdkFile; } };
}

test('SDK 4000 evidence survives a genuine original-task continuation that later times out',async()=>{
 const h=harness({error:true,errorEvent:{stage:'preUpload',res:{status:503,body:'private'},extra:{errorCode:4000,message:'secret'}},resumable:true,resumePending:true,manualTimeout:true});
 await h.feed();await h.call('prepare');const first=await h.call('start');assert.equal(first.diagnostic.uploadCode,4000);assert.equal(first.diagnostic.uploadStage,'prepare');assert.equal(first.diagnostic.httpStatus,503);assert.equal(first.diagnostic.uploadError,'server');
 const pending=h.call('recover',{recoveryRevision:1});await new Promise(resolve=>setImmediate(resolve));h.expire();const result=await pending;
 assert.equal(result.diagnostic.uploadState,'upload_timeout');assert.equal(result.diagnostic.uploadFirst.code,4000);assert.equal(result.diagnostic.uploadFirst.httpStatus,503);assert.equal(result.diagnostic.uploadFirst.revision,0);assert.equal(result.diagnostic.uploadHistory.at(-1).revision,1);assert.ok(result.diagnostic.uploadHistory.some(x=>x.state==='resume_started'));
 assert.equal(h.uploads,1);assert.equal(h.resumes,1);assert.equal(JSON.stringify(result).includes('secret'),false);assert.equal(JSON.stringify(result).includes('private'),false);
});

test('missing, cancelled and replaced SDK tasks return immediately without resuming or reuploading',{timeout:2500},async()=>{
 for(const[state,mutate]of [['resume_missing',h=>delete h.instance.tasks['sdk-fixture']],['resume_blocked',h=>h.instance.tasks['sdk-fixture'].isBreak=true],['resume_identity',h=>h.instance.tasks['sdk-fixture']={...h.instance.tasks['sdk-fixture']} ]]){
  const h=harness({error:true,errorCode:4000,resumable:true});await h.feed();await h.call('prepare');await h.call('start');mutate(h);
  const result=await h.call('recover',{recoveryRevision:1});assert.equal(result.diagnostic.uploadState,state);assert.equal(result.diagnostic.uploadFirst.code,4000);assert.equal(h.resumes,0);assert.equal(h.uploads,1);
  await h.call('recover',{recoveryRevision:1});assert.equal(h.resumes,0);
  h.succeed();assert.equal((await h.call('recover',{recoveryRevision:1})).phase,'uploaded','a late original receipt takes precedence over an absent SDK task');
 }
});

test('an SDK resume no-op is not mistaken for a running upload or waited on for three minutes',{timeout:2500},async()=>{
 const h=harness({error:true,errorCode:4000,resumable:true,resumeNoop:true});await h.feed();await h.call('prepare');await h.call('start');
 const result=await h.call('recover',{recoveryRevision:1});assert.equal(result.diagnostic.uploadState,'resume_noop');assert.equal(result.diagnostic.uploadFirst.code,4000);assert.equal(h.resumes,1);assert.equal(h.uploads,1);
 await h.call('recover',{recoveryRevision:1});assert.equal(h.resumes,1);
});

test('an SDK task already running is observed without a duplicate resume',{timeout:2500},async()=>{
 const h=harness({error:true,errorCode:4000,resumable:true});await h.feed();await h.call('prepare');await h.call('start');h.instance.tasks['sdk-fixture'].status=1;
 const result=await h.call('recover',{recoveryRevision:1});assert.equal(result.diagnostic.uploadState,'resume_active');assert.equal(h.resumes,0);assert.equal(h.uploads,1);
});

test('Reference contract enforces actual documented formats and budgets', () => {
  assert.equal(validateReference(reference()).size, imageBytes.length);
  for (const change of [{ kind: 'audio', mime: 'audio/mp3' }, { size: LIMITS.imageBytes + 1 }, { name: '../secret.png' }, { sha256: 'invalid' }]) assert.throws(() => validateReference({ ...reference(), ...change }), /reference_invalid/);
  assert.throws(() => validateReceipts([], [reference()]), /reference_invalid/);
  assert.throws(() => validateReceipts(Array.from({ length: 11 }, (_, index) => receipt(reference('image', index))), Array.from({ length: 11 }, (_, index) => reference('image', index))), /reference_invalid/);
});

test('Prompt attachment mapping preserves mixed reference positions and discards URLs', () => {
  const refs = [reference('video', 0), reference('image', 1)], values = refs.map(ref => ({ ...receipt(ref), url: 'https://secret.invalid/signed', extra: 'ignored' }));
  assert.equal(buildPrompt('Keep {{ref 2}}; follow {{ref 1}}', refs), 'Keep {{ref:2}}; follow {{ref:1}}');
  assert.throws(() => buildPrompt('{{ref 3}}', refs), /reference_invalid/);
  const result = attachments('Keep {{ref 2}}', refs, values);
  assert.deepEqual(result, [{ attachment_type: 2, video: { vid: 'vFixture01' }, prompt_placeholder: '{{ref:1}}' }, { attachment_type: 1, image: { uri: 'tos-cn-fixture/reference.png', width: 1280, height: 720 }, prompt_placeholder: '{{ref:2}}' }]);
  assert.equal(JSON.stringify(validateReceipts(values, refs)).includes('secret'), false);
  assert.throws(() => validateReceipt({ ...values[1], uri: 'https://secret.invalid/signed' }, refs[1]), /reference_invalid/);
  for (const change of [{ vid: 'vUnexpectedVideo' }, { duration: 1 }, { codec: 'h264' }, { phase: 'registered' }, { resourceId: 'invalid-before-register' }]) assert.throws(() => validateReceipt({ ...values[1], ...change }, refs[1]), /reference_invalid/);
});

test('Registration uses verified image/video identifiers with exact resource metadata', () => {
  for (const kind of ['image', 'video']) {
    const ref = reference(kind), result = buildRegistration(ref, receipt(ref), { id: 'cv_fixture', attempt: 1 });
    assert.equal(result.tenant_id, '5'); assert.equal(result.scene_id, '148');
    assert.equal(result.resource_list[0].resource_type, kind === 'image' ? 2 : 4);
    assert.equal(result.resource_list[0].uri, kind === 'image' ? 'tos-cn-fixture/reference.png' : 'vod://doubao_user_video/vFixture01');
    if (kind === 'image') assert.equal(result.resource_list[0].meta.image_meta.data.md5, ref.md5);
    else assert.equal(result.resource_list[0].meta.video_meta.custom_video_meta.duration_ms, 5000);
  }
});

test('Serialized MAIN uploader prepares verified bytes without SDK writes and starts once', async () => {
  const h = harness(); assert.equal((await h.call('ready', { kind: 'image' })).phase, 'ready');
  await h.feed(); assert.equal((await h.call('prepare')).phase, 'prepared'); assert.equal(h.uploads, 0);
  assert.equal((await h.call('prepare')).phase, 'prepared');
  const done = await h.call('start'); assert.equal(done.phase, 'uploaded'); assert.equal(h.uploads, 1);
  assert.equal(done.receipt.uri, 'tos-cn-fixture/reference.png'); assert.equal(JSON.stringify(done).includes('secret'), false);
  assert.equal((await h.call('start')).phase, 'uploaded'); assert.equal(h.uploads, 1);
  await h.call('dispose'); await h.call('begin'); await h.call('start'); assert.equal(h.uploads, 1);
});

test('JPEG bytes with a .png name use authoritative MIME through SDK upload and registration',async()=>{
  const bytes=fs.readFileSync(path.join(__dirname,'tests/fixtures/reference.jpg'));
  const h=harness({bytes,mime:'image/jpeg',name:'营地·种植区.png'});
  await h.feed();assert.equal((await h.call('prepare')).phase,'prepared');
  const result=await h.call('start');assert.equal(result.phase,'uploaded');assert.equal(result.receipt.format,'jpeg');
  assert.equal(h.file.type,'image/jpeg');assert.equal(h.file.name,'营地·种植区.png');
  assert.equal(validateReceipt(result.receipt,h.ref).format,'jpeg');
  const registration=buildRegistration(h.ref,result.receipt,{id:'cv_fixture',attempt:1});
  assert.equal(registration.resource_list[0].meta.image_meta.image_info.format,'jpeg');
  assert.throws(()=>validateReceipt({...result.receipt,format:'png'},h.ref),/reference_invalid/);
  assert.equal(h.uploads,1);
});

test('Opaque numeric/object/void SDK handles never decide acceptance before a delayed verified callback', async () => {
  const handles = [0, 37, { privateOpaqueHandle: 'must remain inside the page' }, undefined, null, 'h'.repeat(512)];
  for (const kind of ['image', 'video']) for (const handle of handles) {
    const h = harness({ kind, handle, pending: true }); await h.feed(); await h.call('prepare');
    const pending = h.call('start'); await Promise.resolve(); await Promise.resolve();
    const waiting = await h.call('inspect'); assert.equal(waiting.phase, 'uploading'); assert.equal(waiting.receipt, undefined); assert.equal(h.cancelled, 0);
    assert.equal((await h.call('start')).phase, 'uploading'); assert.equal(h.uploads, 1);
    h.succeed(); const done = await pending; assert.equal(done.phase, 'uploaded'); assert.equal(done.ok, true); assert.equal(h.uploads, 1);
    assert.equal(JSON.stringify(done).includes('privateOpaqueHandle'), false);
    await h.call('dispose'); assert.equal(h.cancelled, 0); assert.equal((await h.call('start')).phase, 'uploaded'); assert.equal(h.uploads, 1);
  }
});

test('Missing cancellation handles never dispatch cancel-all, including void synchronous SDK returns', async () => {
  for (const handle of [undefined, null]) for (const directReturn of [false, true]) {
    const h = harness({ handle, directReturn, pending: true }); await h.feed(); await h.call('prepare');
    const pending = h.call('start'); await Promise.resolve(); await Promise.resolve();
    assert.equal((await h.call('dispose')).phase, 'unknown'); assert.equal((await pending).phase, 'unknown');
    assert.equal(h.cancelled, 0); assert.equal((await h.call('start')).phase, 'unknown'); assert.equal(h.uploads, 1);
  }
});

test('Only the original opaque handle is cancelled and a timeout never accepts a late callback or restarts', async () => {
  for (const handle of [0, { opaque: 'private local handle' }, undefined, null]) {
    const h = harness({ handle, pending: true, manualTimeout: true }); await h.feed(); await h.call('prepare');
    const pending = h.call('start'); await Promise.resolve(); await Promise.resolve(); h.expire();
    const unknown = await pending; assert.equal(unknown.phase, 'unknown'); assert.equal(unknown.reason, 'reference_upload_unknown'); assert.equal(unknown.dispatched, true);
    assert.equal(h.cancelled, handle == null ? 0 : 1); if (handle != null) assert.equal(h.cancelledHandles[0], handle);
    h.succeed(); assert.equal((await h.call('inspect')).phase, 'unknown'); assert.equal((await h.call('start')).phase, 'unknown'); assert.equal(h.uploads, 1);
  }
});

test('Native SDK rejection or error retains an unknown one-shot intent without exposing raw exceptions', async () => {
  for (const settings of [{ reject: true, pending: true }, { error: true }]) {
    const h = harness(settings); await h.feed(); await h.call('prepare'); const result = await h.call('start');
    assert.equal(result.phase, 'unknown'); assert.equal(result.reason, 'reference_upload_unknown'); assert.equal(result.dispatched, true); assert.equal(JSON.stringify(result).includes('private'), false);
    assert.equal((await h.call('start')).phase, 'unknown'); assert.equal(h.uploads, 1);
  }
});

test('a real manual nonce resumes only the original SDK handle without another upload',async()=>{
  const h=harness({error:true,errorCode:1000004,resumable:true});await h.feed();await h.call('prepare');
  const first=await h.call('start');assert.equal(first.phase,'unknown');assert.equal(first.diagnostic.uploadState,'sdk_error');assert.equal(first.diagnostic.uploadCode,1000004);assert.equal(first.diagnostic.referenceIndex,0);
  assert.equal(h.cancelled,0);assert.equal((await h.call('recover',{recoveryRevision:0})).phase,'unknown');assert.equal(h.resumes,0);
  h.controller.abort();h.reactivate();
  const result=await h.call('recover',{recoveryRevision:1});assert.equal(result.phase,'uploaded');assert.equal(h.resumes,1);assert.equal(h.uploads,1);assert.equal(h.cancelled,0);
  assert.equal((await h.call('recover',{recoveryRevision:1})).phase,'uploaded');assert.equal(h.resumes,1);
});
test('a repeated manual nonce and a forged reference cannot start another SDK continuation',async()=>{
  const h=harness({error:true,resumable:true,resumeError:true});await h.feed();await h.call('prepare');await h.call('start');
  assert.equal((await h.call('recover',{recoveryRevision:1})).phase,'unknown');assert.equal(h.resumes,1);
  await h.call('recover',{recoveryRevision:1});await h.call('recover',{recoveryRevision:-1});assert.equal(h.resumes,1);
  const rejected=await h.call('recover',{recoveryRevision:2,reference:{...h.ref,sha256:'0'.repeat(64)}});assert.equal(rejected.reason,'reference_invalid');assert.equal(h.resumes,1);
  await h.call('recover',{recoveryRevision:2});assert.equal(h.resumes,2);assert.equal(h.uploads,1);
  const later=harness({error:true,resumable:true});await later.feed({recoveryRevision:7});await later.call('prepare');await later.call('start');
  await later.call('recover',{recoveryRevision:7});assert.equal(later.resumes,0,'permission for an earlier reference is already consumed');
  assert.equal((await later.call('recover',{recoveryRevision:8})).phase,'uploaded');assert.equal(later.resumes,1);assert.equal(later.uploads,1);
});
test('timeout pauses one original handle and a valid late success is recoverable without a write',async()=>{
  const h=harness({pending:true,resumable:true,manualTimeout:true});await h.feed();await h.call('prepare');const pending=h.call('start');await Promise.resolve();await Promise.resolve();h.expire();
  const unknown=await pending;assert.equal(unknown.diagnostic.uploadState,'upload_timeout');assert.equal(h.pauses,1);assert.equal(h.cancelled,0);
  h.controller.abort();h.succeed();h.reactivate();
  const recovered=await h.call('recover');assert.equal(recovered.phase,'uploaded');assert.equal(h.uploads,1);assert.equal(h.resumes,0);
});
test('timeout can explicitly continue the original paused upload; disposing it forbids continuation',async()=>{
  for(const dispose of [false,true]){
    const h=harness({pending:true,resumable:true,manualTimeout:true});await h.feed();await h.call('prepare');const pending=h.call('start');await Promise.resolve();await Promise.resolve();h.expire();await pending;
    if(dispose)await h.call('dispose');
    const result=await h.call('recover',{recoveryRevision:1});assert.equal(result.phase,dispose?'unknown':'uploaded');assert.equal(h.resumes,dispose?0:1);assert.equal(h.uploads,1);
  }
});
test('malformed resource and wrong dimensions retain separate closed diagnostics',async()=>{
  for(const [settings,kind]of [[{badUri:true},'receipt_shape'],[{badDimensions:true},'receipt_dimensions']]){
    const h=harness({...settings,resumable:true});await h.feed();await h.call('prepare');const result=await h.call('start');assert.equal(result.diagnostic.uploadState,kind);
    await h.call('recover',{recoveryRevision:1});assert.equal(h.resumes,0);assert.equal(JSON.stringify(result).includes('signed.example'),false);
  }
});
test('receipt journal binds the original job, attempt, session, workspace and source bytes',()=>{
  const job={id:'cv_original',attempt:1,sessionId:'session-original'},cp={jobId:job.id,attempt:1,workspaceId:'workspace-original',conversationId:'conversation-original'},ref=reference();
  const record=receiptRecord(job,cp,ref,{...receipt(ref),token:'private',url:'https://signed.example/private'});
  assert.equal(JSON.stringify(record).includes('private'),false);assert.equal(cachedReceipt(record,job,cp,ref).uri,receipt(ref).uri);
  for(const change of [{id:'cv_other'},{attempt:2},{sessionId:'another'}])assert.throws(()=>cachedReceipt(record,{...job,...change},cp,ref));
  for(const change of [{workspaceId:'other'},{conversationId:'other'}])assert.throws(()=>cachedReceipt(record,job,{...cp,...change},ref));
  assert.throws(()=>cachedReceipt(record,job,cp,{...ref,sha256:'0'.repeat(64)}));
});

test('MP4 metadata is decoded and validated before SDK acceptance', async () => {
  const h = harness({ kind: 'video', runtime: 'rspackChunkfixture' }); await h.feed(); assert.equal((await h.call('prepare')).phase, 'prepared');
  const done = await h.call('start'); assert.equal(done.phase, 'uploaded'); assert.equal(done.receipt.duration, 5); assert.equal(done.receipt.vid, 'vFixture01'); assert.equal(h.uploads, 1);
});

test('Legacy xvn service discovery excludes the old xv sidebar module without hardcoded imports', async () => {
  const h = harness({ legacy: true, runtime: 'webpackChunklegacy' }); await h.feed();
  assert.equal((await h.call('prepare')).phase, 'prepared'); assert.equal(h.uploads, 0);
  assert.equal((await h.call('start')).phase, 'uploaded'); assert.equal(h.uploads, 1);
});

test('Temporarily unavailable native service preserves verified file for a safe prepare retry', async () => {
  const settings = { serviceUnavailable: true }, h = harness(settings); await h.feed();
  const unavailable = await h.call('prepare'); assert.equal(unavailable.reason, 'reference_upload_unavailable'); assert.equal(JSON.stringify(unavailable).includes('private'), false);
  assert.equal((await h.call('inspect')).phase, 'validated'); assert.equal(h.uploads, 0);
  settings.serviceUnavailable = false; assert.equal((await h.call('begin')).phase, 'validated');
  assert.equal((await h.call('prepare')).phase, 'prepared'); assert.equal(h.uploads, 0);
  assert.equal((await h.call('start')).phase, 'uploaded'); assert.equal(h.uploads, 1);
});

test('SHA256 不符和不连续分块不得上传，MD5 字段仍限制格式', async () => {
  for (const change of [{sha256:'0'.repeat(64)}]) {
    const h = harness(); await h.feed({ reference: { ...h.ref, ...change } });
    assert.equal((await h.call('prepare')).reason, 'reference_invalid'); await h.call('start'); assert.equal(h.uploads, 0);
  }
  const malformed=harness();assert.equal((await malformed.call('begin',{reference:{...malformed.ref,md5:'invalid'}})).reason,'reference_invalid');assert.equal(malformed.uploads,0);
  const h = harness(); await h.call('begin'); assert.equal((await h.call('append', { offset: 1, data: imageBytes.toString('base64') })).reason, 'reference_invalid'); assert.equal(h.uploads, 0);
});

test('2MiB 分块跨边界校验完整 SHA256，MD5 沿用服务端快照', async () => {
  const bytes = Buffer.concat([imageBytes, Buffer.alloc(2 * 1024 * 1024 + 63, 0x5a)]), h = harness({ bytes });
  await h.call('begin'); assert.equal((await h.call('start')).phase, 'receiving'); assert.equal(h.uploads, 0);
  for (let offset = 0; offset < bytes.length; offset += LIMITS.chunkBytes) assert.equal((await h.call('append', { offset, data: bytes.subarray(offset, offset + LIMITS.chunkBytes).toString('base64') })).phase, 'receiving');
  assert.equal((await h.call('prepare')).phase, 'prepared'); assert.equal(h.uploads, 0);
  assert.equal((await h.call('start')).phase, 'uploaded'); assert.equal(h.file.size, bytes.length);
  assert.equal((await h.call('begin', { reference: { ...h.ref, sha256: '0'.repeat(64) } })).reason, 'reference_invalid'); assert.equal(h.uploads, 1);
});

test('SHA256 已证明字节相同，不再在页面重复计算 MD5',async()=>{
  const h=harness(),ref={...h.ref,md5:'0'.repeat(32)};
  await h.feed({reference:ref});assert.equal((await h.call('prepare')).phase,'prepared');
  assert.equal((await h.call('start')).phase,'uploaded');
  const registered=buildRegistration(ref,receipt(ref),{id:'cv_fixture',attempt:1});
  assert.equal(registered.resource_list[0].meta.image_meta.data.md5,ref.md5);
  assert.equal(h.uploads,1);
});

test('Lost page state is unknown and pending/disposed requests cannot restart', async () => {
  const h = harness({ pending: true }); await h.feed(); await h.call('prepare'); const pending = h.call('start');
  await Promise.resolve(); assert.equal((await h.call('inspect')).phase, 'uploading'); assert.equal((await h.call('start')).phase, 'uploading');
  assert.equal((await h.call('dispose')).phase, 'unknown'); await pending; await h.call('begin'); await h.call('start'); assert.equal(h.uploads, 1);
  h.master.referenceUploads = Object.create(null); assert.equal((await h.call('inspect')).phase, 'unknown');
});

test('Master cancellation and navigation protect callback scope and keep unknown outcome', async () => {
  const h = harness({ pending: true }); await h.feed(); await h.call('prepare'); const pending = h.call('start');
  await Promise.resolve(); h.controller.abort(); assert.equal((await pending).phase, 'unknown'); assert.equal((await h.call('start')).reason, 'page_changed'); assert.equal(h.uploads, 1);
  const other = harness(); await other.feed(); await other.call('prepare'); other.context.location.pathname = '/chat/other'; assert.equal((await other.call('start')).reason, 'page_changed'); assert.equal(other.uploads, 0);
});

test('Ambiguous runtime and malformed SDK receipts fail closed without exposing errors', async () => {
  const ambiguous = harness({ ambiguous: true }); await ambiguous.feed(); assert.equal((await ambiguous.call('prepare')).reason, 'reference_upload_unavailable'); assert.equal(ambiguous.uploads, 0);
  for (const settings of [{ badUri: true }, { badDimensions: true }, { error: true }]) {
    const h = harness(settings); await h.feed(); await h.call('prepare'); const result = await h.call('start');
    assert.equal(result.ok, false); assert.equal(result.dispatched, true); assert.equal(result.receipt, undefined); assert.equal(JSON.stringify(result).includes('secret'), false); await h.call('start'); assert.equal(h.uploads, 1);
  }
});
