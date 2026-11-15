'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { runJob, pageRequest, safeMediaUrl, validateMediaBytes, safeDiagnostic, safeFailure, ProtocolError } = require('./core.js');
const { createClient, normalizeBase } = require('./client.js');
const clone = value => JSON.parse(JSON.stringify(value));

test('offscreen 只加载媒体核心时，安全诊断仍兼容没有参考图模块的上下文',()=>{
  const context=vm.createContext({});
  vm.runInContext(require('node:fs').readFileSync(require('node:path').join(__dirname,'core.js'),'utf8'),context);
  assert.equal(context.CanvasProtocol.safeDiagnostic(undefined),undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(context.CanvasProtocol.safeDiagnostic({httpStatus:503,secret:'private'}))),{httpStatus:503});
});
function harness(settings = {}) {
  const calls = [], saves = [], events = [], server = { node: null };
  const job = { id: 'cv_offline-job', attempt: 1, title: '隔离任务', model: 'seedance-2.0-fast', prompt: 'offline fixture only', params: { mode: 'text', durationSec: 5, aspectRatio: '16:9' } };
  let checkpoint = {}, ticks = 1000, guards = 0;
  const request = async (path, body) => {
    calls.push({ path, body: clone(body) });
    if (path.endsWith('doc/create')) {
      if (settings.createLost) throw Error('response lost');
      return { conversation_id: 'conversation-1', snapshot: { canvas_workspace_id: 'workspace-1' } };
    }
    if (path.endsWith('doc/get')) return { snapshot: { canvas_workspace_id: settings.wrongWorkspace ? 'other-workspace' : 'workspace-1', version: '3', doc: { items: server.node ? { [server.node.id]: clone(server.node) } : {} } }, idgen_session: 'Abc1234567' };
    if (path.endsWith('doc/actions')) {
      server.node = clone(body.req.actions[0].target_item);
      if (settings.nodeLost) throw Error('response lost');
      return { is_success: true, results: [{ result_code: 0, result_item: server.node }] };
    }
    if (path === '/alice/resource/register') {
      if (settings.registerLost) throw Error('response lost');
      return Object.fromEntries(body.resource_list.map(ref => [ref.uri, { resource_id: 'registered-resource' }]));
    }
    if (path.endsWith('tool/exec')) {
      assert.equal(checkpoint.stage, 'exec_intent', 'intent precedes the remote write');
      assert.equal(checkpoint.requestId, body.req.execute_request.request_id);
      const taskIds = { canvas_id: 'canvas-1', canvas_sub_id: 'sub-1' };
      server.node.asset = { status: 2, gen_task_info: { extras: taskIds }, video_info: { video_model: JSON.stringify({ video_list: { main: { main_url: Buffer.from('https://media.doubaocdn.com/result.mp4?lr=unwatermarked').toString('base64') } } }) } };
      if (settings.nodeFailure) { server.node.asset.status = 3; server.node.asset.gen_task_info.code = settings.nodeFailure.code; server.node.asset.code = settings.nodeFailure.assetCode; }
      if (settings.execLost) throw Error('response lost');
      if (settings.execRejected) throw Object.assign(new Error('fixed code only'), { rejected: true, diagnostic: { httpStatus: 200, businessCode: 712017001, message: 'private response' } });
      return { canvas_workspace_id: 'workspace-1', binding_item: clone(server.node), task_snapshot: { request_id: settings.wrongRequest ? 'other-request' : body.req.execute_request.request_id } };
    }
    throw Error('unexpected fixture endpoint');
  };
  const run = async (cp = checkpoint, additions = {}) => runJob({ job, checkpoint: cp, request, authorizeWrite: async () => true, now: () => ticks, randomId: () => '12345678-1234-1234-1234-123456789abc', persist: async (value, failure) => { checkpoint = clone(value); saves.push(checkpoint); events.push({ phase: value.phase, ...(failure || {}) }); }, guard: async () => { guards++; if (settings.stopAt && guards >= settings.stopAt) throw Object.assign(new Error('stopped'), { reason: 'stopped' }); }, sleep: async () => { ticks += 3000; }, ...additions });
  return { job, server, calls, saves, events, run, request, get cp() { return checkpoint; } };
}

test('the first failed event carries the diagnostic before the server closes a job', async () => {
  for (const settings of [{ execRejected: true }, { nodeFailure: { code: '3', assetCode: 212 } }, { nodeFailure: {} }]) {
    const h = harness(settings);
    await assert.rejects(h.run(), { reason: 'generation_failed', phase: 'failed' });
    const failures = h.events.filter(event => event.phase === 'failed');
    assert.equal(failures.length, 1);
    assert.equal(failures[0].reason, 'generation_failed');
    assert.equal(failures[0].diagnostic.stage, settings.execRejected ? 'generation_submit' : 'generation_poll');
    if (settings.execRejected) assert.deepEqual(failures[0].diagnostic, { httpStatus: 200, businessCode: 712017001, stage: 'generation_submit' });
    else assert.equal(failures[0].diagnostic.assetStatus, 3);
    if (settings.nodeFailure?.code) assert.equal(failures[0].diagnostic.taskCode, 3);
    assert.equal(JSON.stringify(failures).includes('private'), false);
    assert.equal(h.calls.filter(call => call.path.endsWith('tool/exec')).length, 1);
    assert.equal(h.saves.some(cp => 'diagnostic' in cp || 'reason' in cp), false, 'schema 1 checkpoints remain unchanged');
  }
});

test('an unrecognized node code pauses without declaring a failed generation', async () => {
  const h = harness({ nodeFailure: { code: 'future-private-status' } });
  await assert.rejects(h.run(), { reason: 'protocol_unavailable', phase: 'attention' });
  assert.equal(h.events.some(event => event.phase === 'failed'), false);
  assert.equal(JSON.stringify(h.events).includes('future-private-status'), false);
});

test('local failure records bind job identity and omit messages, credentials and unknown fields', () => {
  const value = safeFailure({ id: 'cv_original', attempt: 2 }, { phase: 'failed', reason: 'generation_failed', diagnostic: { stage: 'generation_poll', assetStatus: 3, taskCode: 0, assetCode: 912, cookie: 'secret' }, prompt: 'private', response: 'private' });
  assert.deepEqual(value, { jobId: 'cv_original', attempt: 2, phase: 'failed', reason: 'generation_failed', diagnostic: { stage: 'generation_poll', assetStatus: 3, taskCode: 0, assetCode: 912 } });
  assert.deepEqual(safeDiagnostic({ stage: 'https://private', assetStatus: 10, taskCode: NaN, assetCode: Infinity }), undefined);
  assert.deepEqual(safeDiagnostic({stage:'reference_upload',referenceIndex:0,uploadState:'sdk_error',uploadCode:1000004,body:'secret'}),{stage:'reference_upload',referenceIndex:0,uploadState:'sdk_error',uploadCode:1000004});
  assert.deepEqual(safeDiagnostic({stage:'generation_poll',referenceIndex:0,uploadState:'sdk_error',uploadCode:1000004}),{stage:'generation_poll'});
  assert.deepEqual(safeDiagnostic({stage:'reference_upload',referenceIndex:11,uploadState:'raw secret',uploadCode:9007199254740992}),{stage:'reference_upload'});
  assert.throws(() => safeFailure({ id: '../escape', attempt: 1 }, value));
  assert.throws(() => safeFailure({ id: 'cv_original', attempt: 1 }, { ...value, reason: 'secret' }));
});
test('both runtimes share a single preparation, submission and bound result lifecycle', async () => {
  for (const runtime of ['electron', 'chrome']) {
    const h = harness(); h.job.runtime = runtime;
    const result = await h.run();
    assert.equal(result.mediaUrl, 'https://media.doubaocdn.com/result.mp4?lr=unwatermarked');
    assert.equal(h.calls.filter(c => c.path.endsWith('tool/exec')).length, 1);
    assert.equal(h.calls.find(c => c.path.endsWith('tool/exec')).body.req.execute_request.operation.use_model, 'seedance_v2.0');
    assert.equal(h.cp.submission, 'accepted');
    assert.equal(h.cp.stage, 'received');
    assert.equal(h.saves[0].stage, 'create_intent');
  }
});

test('MAIN continuation preserves the same page SDK state and refuses a different task or route',async()=>{
  const location={origin:'https://www.doubao.com',pathname:'/chat/'},window={};
  const context=vm.createContext({location,window,AbortController,URLSearchParams});
  const call=(action,input={})=>vm.runInContext('('+pageRequest.toString()+')('+JSON.stringify(action)+','+JSON.stringify({id:'cv_original',attempt:1,...input})+')',context);
  await call('init');const original=window.__mojianCanvasProtocolV1;
  original.referenceUploads={original:{opaqueTask:'only in page'}};
  await call('cancel');assert.equal(original.controller.signal.aborted,true);
  await call('init');assert.equal(window.__mojianCanvasProtocolV1,original);assert.equal(original.controller.signal.aborted,false);assert.ok(original.referenceUploads.original);
  await assert.rejects(call('init',{id:'cv_other'}),{reason:'protocol_unavailable'});
  await call('cancel');location.pathname='/chat/other-conversation';await assert.rejects(call('init'),{reason:'session_unavailable'});
  assert.equal(window.__mojianCanvasProtocolV1,original);
});
test('native progress is optional, finite, monotonic and cannot finish a video', async () => {
  const h = harness(), values = [undefined, NaN, -1, 101, 0, 37.5, 12, 100], events = [];
  await h.run({}, {
    request: async (path, body) => {
      if (path.endsWith('doc/get') && h.server.node?.asset?.gen_task_info) h.server.node.asset.status = values.length ? 1 : 2;
      return h.request(path, body);
    },
    observeProgress: async () => values.shift(),
    onGenerationProgress: async (value, cp) => { assert.equal(cp.phase, 'generating'); assert.equal(cp.itemId, h.server.node.id); assert.equal(h.server.node.asset.status, 1); events.push(value); },
  });
  assert.deepEqual(events, [0, 37.5, 100]);
  assert.equal(h.calls.filter(c => c.path.endsWith('tool/exec')).length, 1);
  assert.equal(h.cp.stage, 'received');
});
const reference = (index = 0, kind = 'image') => ({ assetId: 'asset-' + index, referenceIndex: index, kind, name: kind === 'image' ? 'reference.png' : 'reference.mp4', mime: kind === 'image' ? 'image/png' : 'video/mp4', size: 300, sha256: String(index + 1).repeat(64), md5: 'a'.repeat(32), ...(kind === 'image' ? { width: 640, height: 360 } : {}) });
const uploaded = ref => ({ assetId: ref.assetId, referenceIndex: ref.referenceIndex, sha256: ref.sha256, width: 640, height: 360, ...(ref.kind === 'image' ? { uri: 'tos-cn-i-fixture/reference-' + ref.assetId, format: 'png' } : { vid: 'vfixture-reference', duration: 3, format: 'mp4', codec: 'h264' }) });

test('同名不同图的 10 图加 1 视频并发完成，意图前缀、回执和 ref 引用仍按序号',{timeout:3000},async()=>{
  const h=harness();h.job.params.mode='omni';
  h.job.references=Array.from({length:11},(_,index)=>({...reference(index,index===4?'video':'image'),sha256:require('node:crypto').createHash('sha256').update(String(index)).digest('hex')}));
  h.job.prompt=h.job.references.map((_,i)=>'{{ref:'+(i+1)+'}}').join(' ');
  const started=[],finished=[],grants=[];let unlock;const allStarted=new Promise(resolve=>{unlock=resolve;});
  const {createSerialQueue}=require('./reference-transfer.js');
  await h.run({}, {parallelReferences:true,serialize:createSerialQueue(),authorizeWrite:async(cp,stage)=>{grants.push(stage||cp.stage);assert.ok(!cp.references||cp.references.every((ref,i)=>ref.referenceIndex===i));return true;},
    uploadReference:async(ref,key,authorize,dispatched)=>{
      await new Promise(r=>setTimeout(r,(10-ref.referenceIndex)*2));await authorize();
      started.push(ref.referenceIndex);dispatched();if(started.length===11)unlock();await allStarted;
      await new Promise(r=>setTimeout(r,(10-ref.referenceIndex)*2));finished.push(ref.referenceIndex);return uploaded(ref);
    }});
  assert.deepEqual(started,Array.from({length:11},(_,i)=>i));assert.notDeepEqual(finished,started);
  assert.deepEqual(h.cp.references.map(ref=>ref.assetId),h.job.references.map(ref=>ref.assetId));
  const operation=h.calls.find(call=>call.path.endsWith('tool/exec')).body.req.execute_request.operation;
  assert.deepEqual(operation.attachments.map((value,i)=>i===4?value.video.vid:value.image.uri),h.job.references.map(ref=>ref.kind==='video'?'vfixture-reference':'tos-cn-i-fixture/reference-'+ref.assetId));
  assert.deepEqual(operation.attachments.map(value=>value.prompt_placeholder),h.job.references.map((_,i)=>'{{ref:'+(i+1)+'}}'));
  assert.deepEqual(grants.filter(value=>value.startsWith('reference:')),h.job.references.map(ref=>'reference:'+ref.assetId));
});

test('一张先失败后停止新派发，所有已派发的成功回执先保存再暂停',{timeout:3000},async()=>{
  const h=harness();h.job.params.mode='omni';h.job.references=[reference(0),reference(1),reference(2)];
  const {createSerialQueue,createResources}=require('./reference-transfer.js'),pool=createResources({uploadLimit:2}),started=[];
  await assert.rejects(h.run({}, {parallelReferences:true,serialize:createSerialQueue(),uploadReference:async(ref,key,authorize,dispatched)=>{
    const release=await authorize(signal=>pool.takeUpload(key,signal));started.push(ref.referenceIndex);dispatched();
    if(ref.referenceIndex===1){await new Promise(r=>setTimeout(r,5));throw Object.assign(Error('sdk'),{diagnostic:{stage:'reference_upload',uploadState:'sdk_error',uploadCode:4000}});}
    await new Promise(r=>setTimeout(r,30));release();return uploaded(ref);
  }}),{reason:'reference_upload_unknown',phase:'review'});
  assert.deepEqual(started,[0,1]);assert.equal(h.cp.references.length,2);
  assert.equal(h.cp.references[0].phase,'uploaded');assert.equal(h.cp.references[1].phase,'intent');
  assert.equal(h.events.at(-1).diagnostic.referenceIndex,1);assert.equal(h.events.at(-1).diagnostic.uploadCode,4000);
  assert.equal(h.calls.some(call=>call.path.endsWith('doc/actions')),false);
});

test('重启后多个原 intent 独立恢复，既有身份和一次上传许可不变',{timeout:3000},async()=>{
  const h=harness();h.job.params.mode='omni';h.job.references=[reference(0),reference(1)];h.job.referenceRecovery=7;
  const cp={schemaVersion:1,jobId:h.job.id,attempt:1,stage:'workspace_ready',phase:'preparing',submission:'none',deadlineAt:1000000,workspaceId:'workspace-1',conversationId:'conversation-1',references:h.job.references.map(ref=>({assetId:ref.assetId,sha256:ref.sha256,referenceIndex:ref.referenceIndex,phase:'intent'}))};
  const recovered=[],grants=[];
  await h.run(cp,{parallelReferences:true,serialize:require('./reference-transfer.js').createSerialQueue(),uploadReference:()=>assert.fail('不得重传原图'),recoverReference:async(ref,key,original)=>{assert.equal(original.workspaceId,cp.workspaceId);await new Promise(r=>setTimeout(r,ref.referenceIndex?1:8));recovered.push(ref.referenceIndex);return uploaded(ref);},authorizeWrite:async(_cp,stage)=>{grants.push(stage);return true;}});
  assert.deepEqual(recovered,[1,0]);assert.equal(grants.some(value=>value?.startsWith('reference:')),false);
  assert.equal(h.cp.references.every(ref=>ref.phase==='registered'),true);assert.equal(h.calls.some(call=>call.path.endsWith('doc/create')),false);
});
test('mixed references retain their original order and feed exact Fast 15s registration and attachments', async () => {
  const h = harness(); h.job.params.mode = 'omni'; h.job.params.durationSec = 15;
  h.job.references = [reference(0, 'video'), reference(1)]; h.job.prompt = 'Use {{ref 2}} and {{ref 1}}';
  const grants = [], uploads = [];
  await h.run({}, { authorizeWrite: async (cp, stage) => { grants.push(stage || cp.stage); return true; }, uploadReference: async (ref, key, authorize) => { uploads.push(key); await authorize(); assert.equal(h.cp.references.at(-1).phase, 'intent'); return uploaded(ref); } });
  assert.equal(uploads.length, 2);
  assert.deepEqual(grants, ['create_intent', 'reference:asset-0', 'register:asset-0', 'reference:asset-1', 'register:asset-1', 'node_intent', 'exec_intent']);
  const operation = h.calls.find(c => c.path.endsWith('tool/exec')).body.req.execute_request.operation;
  assert.equal(operation.prompt, 'Use {{ref:2}} and {{ref:1}}');
  assert.deepEqual(operation.video_param, { duration: 15, ratio: '16:9' });
  assert.deepEqual(operation.attachments, [{ attachment_type: 2, video: { vid: 'vfixture-reference' }, prompt_placeholder: '{{ref:1}}' }, { attachment_type: 1, image: { uri: 'tos-cn-i-fixture/reference-asset-1', width: 640, height: 360 }, prompt_placeholder: '{{ref:2}}' }]);
  assert.ok(h.cp.references.every(r => r.phase === 'registered' && r.resourceId));
  const before = h.calls.length;
  await h.run(clone(h.cp), { uploadReference: async () => assert.fail('accepted recovery must never upload') });
  assert.ok(h.calls.slice(before).every(c => c.path.endsWith('doc/get')));
});
test('unknown upload and registration never issue another upload or generate a node', async () => {
  for (const phase of ['upload', 'register']) {
    const h = harness({ registerLost: phase === 'register' }); h.job.params.mode = 'omni'; h.job.references = [reference()];
    let count = 0;
    const additions = { uploadReference: async (ref, key, authorize) => { await authorize(); count++; if (phase === 'upload') throw Error('lost SDK result'); return uploaded(ref); } };
    const reason = phase === 'upload' ? 'reference_upload_unknown' : 'reference_register_unknown';
    await assert.rejects(h.run({}, additions), { reason, phase: 'review' });
    assert.equal(h.calls.filter(c => c.path.endsWith('doc/actions')).length, 0);
    await assert.rejects(h.run(clone(h.cp), additions), { reason });
    assert.equal(count, 1);
  }
});
test('an original upload intent recovers one verified receipt without another upload grant',async()=>{
  const h=harness();h.job.params.mode='omni';h.job.references=[reference()];let uploads=0,recoveries=0;const grants=[];
  await assert.rejects(h.run({}, {uploadReference:async(ref,key,authorize)=>{await authorize();uploads++;throw Object.assign(Error('private SDK body'),{diagnostic:{uploadState:'sdk_error',uploadCode:1000004,stage:'reference_upload'}});}}),{reason:'reference_upload_unknown'});
  assert.equal(h.cp.references[0].phase,'intent');assert.equal(h.events.at(-1).diagnostic.uploadCode,1000004);
  const before=structuredClone(h.cp);h.job.referenceRecovery=1;
  await h.run(h.cp,{authorizeWrite:async(cp,stage)=>{grants.push(stage||cp.stage);return true;},uploadReference:async()=>assert.fail('must not add another SDK upload'),recoverReference:async(ref,key,cp)=>{
    recoveries++;assert.equal(key,h.job.id+':1:ref:0');assert.equal(cp.workspaceId,before.workspaceId);assert.equal(cp.conversationId,before.conversationId);assert.equal(cp.references[0].sha256,before.references[0].sha256);return uploaded(ref);
  }});
  assert.equal(uploads,1);assert.equal(recoveries,1);assert.deepEqual(grants,['register:asset-0','node_intent','exec_intent']);
  assert.equal(h.calls.filter(c=>c.path.endsWith('doc/create')).length,1);assert.equal(h.calls.filter(c=>c.path.endsWith('tool/exec')).length,1);assert.equal(h.cp.references[0].phase,'registered');
});
test('missing or corrupt original receipt never reuploads and retains a specific safe diagnostic',async()=>{
  for(const mode of ['missing','storage']){
    const h=harness();h.job.params.mode='omni';h.job.references=[reference()];
    await assert.rejects(h.run({}, {uploadReference:async(ref,key,authorize)=>{await authorize();throw Error('lost');}}));
    const count=h.calls.length;
    await assert.rejects(h.run(h.cp,{uploadReference:async()=>assert.fail('second upload'),recoverReference:async()=>{if(mode==='storage')throw Object.assign(Error('private path'),{reason:'storage_unknown'});}}),{reason:mode==='storage'?'storage_unknown':'reference_upload_unknown'});
    assert.equal(h.calls.slice(count).some(c=>!c.path.endsWith('doc/get')),false);assert.equal(h.cp.references[0].phase,'intent');assert.equal(h.events.at(-1).diagnostic.uploadState,mode==='storage'?'journal_write_failed':'receipt_unavailable');
    assert.equal(JSON.stringify(h.events).includes('private'),false);
  }
});
test('pre-upload readiness failures preserve a retryable original workspace without consuming upload permission', async () => {
  const h = harness(); h.job.params.mode = 'omni'; h.job.references = [reference()];
  await assert.rejects(h.run({}, { uploadReference: async () => { throw Object.assign(Error('not ready'), { reason: 'reference_upload_unavailable' }); } }), { reason: 'reference_upload_unavailable', phase: 'attention' });
  assert.equal(h.cp.references.length, 0);
  await h.run(clone(h.cp), { uploadReference: async (ref, key, authorize) => { await authorize(); return uploaded(ref); } });
  assert.equal(h.calls.filter(c => c.path.endsWith('doc/create')).length, 1);
});
test('lost workspace receipt survives restart without another create request', async () => {
  const h = harness({ createLost: true });
  await assert.rejects(h.run(), { reason: 'create_unknown' });
  const count = h.calls.length;
  await assert.rejects(h.run(clone(h.cp)), { reason: 'create_unknown' });
  assert.equal(h.calls.length, count);
});
test('a replayed or lost write permit never dispatches a second mutation', async () => {
  const h = harness();
  await assert.rejects(h.run({}, { authorizeWrite: async () => false }), { reason: 'create_unknown' });
  assert.equal(h.calls.length, 0);
  await assert.rejects(h.run(clone(h.cp)), { reason: 'create_unknown' });
  assert.equal(h.calls.length, 0);
  const lost = harness();
  await assert.rejects(lost.run({}, { authorizeWrite: async () => { throw Error('permit reply lost'); } }), { reason: 'create_unknown' });
  assert.equal(lost.calls.length, 0);
});
test('lost node receipt resolves the exact marked node and never repeats creation', async () => {
  const h = harness({ nodeLost: true });
  await assert.rejects(h.run(), { reason: 'node_unknown' });
  const result = await h.run(clone(h.cp));
  assert.ok(result.mediaUrl);
  assert.equal(h.calls.filter(c => c.path.endsWith('doc/actions')).length, 1);
  assert.equal(h.calls.filter(c => c.path.endsWith('doc/create')).length, 1);
});
test('unknown submission cannot accept a result solely because its node matches', async () => {
  const h = harness({ execLost: true });
  await assert.rejects(h.run(), { reason: 'submission_unknown' });
  await assert.rejects(h.run(clone(h.cp)), { reason: 'submission_unknown' });
  assert.equal(h.calls.filter(c => c.path.endsWith('tool/exec')).length, 1);
  assert.equal(h.cp.submission, 'unknown');
});
test('unknown submission can resolve only an exact echoed request identity', async () => {
  const h = harness({ execLost: true });
  await assert.rejects(h.run(), { reason: 'submission_unknown' });
  h.server.node.asset.gen_task_info.request_id = h.cp.requestId;
  const result = await h.run(clone(h.cp));
  assert.ok(result.mediaUrl);
  assert.equal(h.calls.filter(c => c.path.endsWith('tool/exec')).length, 1);
});
test('accepted recovery reads only and rejects a later generation on the same node', async () => {
  const h = harness(); await h.run(); h.calls.length = 0;
  await h.run(clone(h.cp));
  assert.equal(h.calls.every(c => c.path.endsWith('doc/get')), true);
  h.server.node.asset.gen_task_info.extras.canvas_sub_id = 'manual-other-generation';
  await assert.rejects(h.run(clone(h.cp)), { reason: 'identity_mismatch' });
});
test('recovery preserves the received checkpoint when result visibility temporarily lags', async () => {
  const h = harness(); await h.run();
  const checkpoint = clone(h.cp), before = h.saves.length;
  h.server.node.asset.status = 1;
  let clock = 1000;
  await assert.rejects(h.run(checkpoint, { now: () => clock, sleep: async () => { clock = checkpoint.deadlineAt + 1; } }), { reason: 'transport_timeout' });
  assert.ok(h.saves.slice(before).every(value => value.stage === 'received'));
});
test('wrong workspace or request receipt never becomes success', async () => {
  await assert.rejects(harness({ wrongWorkspace: true }).run(), { reason: 'identity_mismatch' });
  await assert.rejects(harness({ wrongRequest: true }).run(), { reason: 'submission_unknown' });
});
test('a rejected submission is terminal and its intent is not reissued', async () => {
  const h = harness({ execRejected: true });
  await assert.rejects(h.run(), { reason: 'generation_failed', phase: 'failed' });
  assert.equal(h.cp.submission, 'rejected');
  await assert.rejects(h.run(clone(h.cp)), { reason: 'submission_unknown' });
  assert.equal(h.calls.filter(c => c.path.endsWith('tool/exec')).length, 1);
});
test('invalid ownership and unsupported media fail before any remote call', async () => {
  const h = harness();
  await assert.rejects(h.run({ schemaVersion: 1, jobId: 'another-user-job', attempt: 1 }), { reason: 'checkpoint_invalid' });
  h.job.references = [{ assetId: 'private-image' }];
  await assert.rejects(h.run(), { reason: 'reference_invalid' });
  assert.equal(h.calls.length, 0);
});
test('failed local/server persistence blocks all remote writes', async () => {
  const h = harness();
  await assert.rejects(h.run({}, { persist: async () => { throw Error('disk full'); } }), { reason: 'storage_unknown' });
  assert.equal(h.calls.length, 0);
});
test('page readiness fails before saving any write intent', async () => {
  const h = harness();
  await assert.rejects(h.run({}, { beforeWrite: async () => { throw Object.assign(Error('protocol_unavailable'), { reason: 'protocol_unavailable' }); } }), { reason: 'protocol_unavailable' });
  assert.equal(h.calls.length, 0);
  assert.equal(h.cp.stage, 'new');
  assert.equal(h.cp.phase, 'attention');
});
test('a stop before dispatch prevents all writes', async () => {
  const h = harness({ stopAt: 1 });
  await assert.rejects(h.run(), { reason: 'stopped' }); assert.equal(h.calls.length, 0);
});
test('expired checkpoint never receives a fresh generation budget', async () => {
  const h = harness();
  await assert.rejects(h.run({ deadlineAt: 500 }), { reason: 'transport_timeout' });
  assert.equal(h.cp.deadlineAt, 500); assert.equal(h.calls.length, 0);
});
test('media host and signature validation reject arbitrary URLs and HTML', () => {
  assert.equal(safeMediaUrl('https://doubaocdn.com.evil.test/video.mp4'), '');
  assert.equal(safeMediaUrl('https://user:secret@media.doubaocdn.com/video.mp4'), '');
  assert.equal(safeMediaUrl('http://media.doubaocdn.com/video.mp4'), '');
  assert.equal(safeMediaUrl('https://127.0.0.1/video.mp4'), '');
  assert.throws(() => validateMediaBytes(Buffer.from('<html>not video</html>')), ProtocolError);
  assert.equal(validateMediaBytes(Buffer.from('0000ftypisom00000000')).mime, 'video/mp4');
});
test('diagnostics preserve only bounded numeric HTTP and business codes', () => {
  assert.deepEqual(safeDiagnostic({ httpStatus: 200, businessCode: 712017001, message: 'private response text', cookie: 'private' }), { httpStatus: 200, businessCode: 712017001 });
  assert.equal(safeDiagnostic({ httpStatus: 999, businessCode: 'not-numeric', message: 'private' }), undefined);
  assert.deepEqual(safeDiagnostic({ httpStatus: 403, businessCode: 0 }), { httpStatus: 403, businessCode: 0 });
  assert.equal(safeDiagnostic({ businessCode: Number.MAX_SAFE_INTEGER + 1 }), undefined);
});
test('MAIN envelope keeps business rejection numbers without response text', async () => {
  const env = { window: {}, location: { origin: 'https://www.doubao.com', pathname: '/chat/' }, document: { cookie: '' }, performance: { getEntriesByType: () => [{ name: 'https://www.doubao.com/alice/user/get_web_anon_id?aid=fixture&device_id=fixture' }] }, URL, URLSearchParams, AbortController, AbortSignal, crypto: globalThis.crypto, setTimeout, fetch: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 712017001, msg: 'private upstream content', token: 'private', data: {} }) }) };
  const call = vm.runInNewContext('(' + pageRequest.toString() + ')', env);
  const identity = { id: 'cv_guest', attempt: 1, envelope: true };
  await call('init', identity);
  const result = await call('request', { ...identity, path: '/creativity/canvas_workspace/doc/get', body: {} });
  assert.equal(result.ok, false); assert.equal(result.rejected, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.diagnostic)), { httpStatus: 200, businessCode: 712017001 });
  assert.equal(JSON.stringify(result).includes('private'), false);
});
test('worker client scopes credentials, attempts and errors to its configured origin', async () => {
  const calls = [];
  const client = createClient({ baseUrl: 'https://canvas.example.test', token: 'cv.fixture', fetch: async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => ({ code: 0, data: null }) }; } });
  await client.event('cv_test', 3, { phase: 'review', reason: 'submission_unknown' });
  assert.equal(calls[0].url, 'https://canvas.example.test/api/canvas-video/jobs/cv_test/events');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer cv.fixture');
  assert.equal(calls[0].init.headers['X-Canvas-Job-Attempt'], '3');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.redirect, 'error');
  assert.throws(() => normalizeBase('http://untrusted.example.test'), /protocol_unavailable/);
  assert.throws(() => normalizeBase('https://safe.test/other'), /protocol_unavailable/);
});
test('MAIN page transport has a fixed endpoint allowlist and no site credential', async () => {
  const requests = [];
  const env = { window: {}, location: { origin: 'https://www.doubao.com', pathname: '/chat/' }, document: { cookie: 'passport_csrf_token=fixture' }, performance: { getEntriesByType: () => [{ name: 'https://www.doubao.com/samantha/test?aid=fixture&device_id=fixture' }] }, URL, URLSearchParams, AbortController, AbortSignal, crypto: globalThis.crypto, setTimeout, fetch: async (url, init) => { requests.push({ url, init }); return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { snapshot: {} } }) }; } };
  const call = vm.runInNewContext('(' + pageRequest.toString() + ')', env);
  const identity = { id: 'cv_fixture', attempt: 1 }; await call('init', identity);
  assert.equal((await call('ready', identity)).ok, true);
  assert.equal(requests.length, 0);
  await assert.rejects(call('request', { ...identity, path: 'https://other.test/steal', body: {} }), /protocol_unavailable/);
  await call('request', { ...identity, path: '/creativity/canvas_workspace/doc/get', body: { req: {} } });
  assert.equal(requests[0].init.credentials, 'include'); assert.equal(requests[0].init.headers.Authorization, undefined);
  assert.equal(requests[0].init.headers['x-tt-passport-csrf-token'], 'fixture');
  await call('cancel', identity);
  await assert.rejects(call('request', { ...identity, path: '/creativity/canvas_workspace/doc/get', body: {} }), /session_unavailable/);
});

test('同会话复用回执走完整流程：仍持久意图和许可，在新工作区重新登记后提交，不调用上传',{timeout:3000},async()=>{
  const h=harness();h.job.params.mode='omni';h.job.references=[reference(0),reference(1)];h.job.prompt='{{ref:1}} {{ref:2}}';
  const {uploadReference,createResources,createSerialQueue}=require('./reference-transfer.js');
  const grants=[],recorded=[];let pageCalls=0,downloads=0;
  await h.run({}, {parallelReferences:true,serialize:createSerialQueue(),authorizeWrite:async(cp,stage)=>{grants.push(stage||cp.stage);return true;},
    uploadReference:(ref,key,authorize,dispatched)=>uploadReference({worker:{reference:async()=>{downloads++;}},job:h.job,reference:ref,requestId:key,authorize,dispatched,pool:createResources(),
      page:async()=>{pageCalls++;return{ok:false,reason:'reference_upload_unavailable'};},
      reuse:async value=>({uri:'tos-cn-i-fixture/reused-'+value.assetId,width:640,height:360,format:'png'}),record:async value=>{recorded.push(value);}})});
  assert.equal(pageCalls,0);assert.equal(downloads,0);assert.equal(recorded.length,2);
  assert.deepEqual(grants.filter(value=>/^(reference|register):/.test(value)),['reference:asset-0','reference:asset-1','register:asset-0','register:asset-1']);
  const registrations=h.calls.filter(call=>call.path==='/alice/resource/register').map(call=>call.body.resource_list[0]);
  assert.deepEqual(registrations.map(value=>value.uri),['tos-cn-i-fixture/reused-asset-0','tos-cn-i-fixture/reused-asset-1']);
  assert.ok(registrations.every(value=>value.meta.image_meta.data.identifier.startsWith('mojian-canvas:'+h.job.id+':')),'登记标识属于新任务');
  assert.ok(h.cp.references.every(value=>value.phase==='registered'&&value.resourceId));
  const operation=h.calls.find(call=>call.path.endsWith('tool/exec')).body.req.execute_request.operation;
  assert.deepEqual(operation.attachments.map(value=>value.image.uri),['tos-cn-i-fixture/reused-asset-0','tos-cn-i-fixture/reused-asset-1']);
});
