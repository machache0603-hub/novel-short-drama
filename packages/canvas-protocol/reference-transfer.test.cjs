'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('./client.js');
const { uploadReference, recoverReference, CHUNK } = require('./reference-transfer.js');
const bytes = Buffer.alloc(CHUNK + 23, 7);
const reference = { assetId: 'owned-image', referenceIndex: 0, kind: 'image', name: 'image.png', mime: 'image/png', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
test('reference downloads are job/attempt scoped, bounded and SHA256 checked without redirects or cookies', async () => {
  const calls = [];
  const client = createClient({ baseUrl: 'https://canvas.example', token: 'cv.private-fixture', version: '0.1.3', referencesVersion: 1, fetch: async (url, options) => {
    calls.push({ url, options });
    return new Response(bytes, { headers: { 'content-type': reference.mime, 'content-length': String(bytes.length) } });
  } });
  assert.deepEqual(Buffer.from(await client.reference('cv_job', 3, reference)), bytes);
  assert.equal(calls[0].url, 'https://canvas.example/api/canvas-video/jobs/cv_job/references/owned-image');
  assert.equal(calls[0].options.headers['X-Canvas-Job-Attempt'], '3');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.redirect, 'error');
  await assert.rejects(client.reference('cv_job', 3, { ...reference, sha256: '0'.repeat(64) }), { reason: 'reference_invalid' });
});

test('JPEG response and .png reference name keep MIME and original bytes across the binary bridge',async()=>{
  const jpeg=fs.readFileSync(path.join(__dirname,'tests/fixtures/reference.jpg'));
  const ref={...reference,name:'人物 林昭.png',mime:'image/jpeg',size:jpeg.length,sha256:createHash('sha256').update(jpeg).digest('hex')};
  let responseMime='image/jpeg';
  const client=createClient({baseUrl:'https://canvas.example',token:'cv.isolated',version:'0.1.4',referencesVersion:1,fetch:async()=>new Response(jpeg,{headers:{'content-type':responseMime}})});
  const parts=[];
  const result=await uploadReference({worker:client,job:{id:'cv_fixture',attempt:1},reference:ref,requestId:'jpeg-fixture',authorize:async()=>{},page:async(action,input)=>{
    assert.equal(input.reference.mime,'image/jpeg');assert.equal(input.reference.name,'人物 林昭.png');
    if(action==='append')parts.push(Buffer.from(input.data,'base64'));
    return {ok:true,phase:action==='prepare'?'prepared':'uploaded',...(action==='start'?{receipt:{format:'jpeg'}}:{})};
  }});
  assert.deepEqual(Buffer.concat(parts),jpeg);assert.equal(result.format,'jpeg');
  responseMime='image/png';await assert.rejects(client.reference('cv_fixture',1,ref),{reason:'reference_invalid'});
});
test('worker handshake advertises the running client capability and version', async () => {
  let headers;
  const client = createClient({ baseUrl: 'https://canvas.example', token: 'cv.fixture', version: '0.1.3', referencesVersion: 1, fetch: async (url, options) => { headers = options.headers; return Response.json({ code: 0, data: null }); } });
  await client.claim();
  assert.equal(headers['X-Canvas-References-Version'], '1');
  assert.equal(headers['X-Canvas-Client-Version'], '0.1.3');
});
test('binary bridge never serializes more than one chunk and SDK start follows durable authorization', async () => {
  const events = [], parts = [];
  const result = await uploadReference({ worker: { reference: async () => new Uint8Array(bytes) }, job: { id: 'cv_fixture', attempt: 1, referenceRecovery:7 }, reference, requestId: 'cv_fixture:1:ref:0', authorize: async () => { events.push('authorized'); }, page: async (action, input) => {
    events.push(action);
    if(action==='begin')assert.equal(input.recoveryRevision,7,'new files retain the current manual permission watermark');
    assert.equal(input.token, undefined);
    if (action === 'append') { const part = Buffer.from(input.data, 'base64'); assert.ok(part.length <= CHUNK); assert.equal(input.offset, parts.reduce((n, p) => n + p.length, 0)); parts.push(part); }
    return { ok: true, ...(action === 'start' ? { phase: 'uploaded', receipt: { uri: 'tos-cn-fixture/image' } } : action === 'prepare' ? { phase: 'prepared' } : {}) };
  } });
  assert.deepEqual(Buffer.concat(parts), bytes);
  assert.ok(events.indexOf('prepare') < events.indexOf('authorized'));
  assert.ok(events.indexOf('authorized') < events.indexOf('start'));
  assert.equal(events.filter(e => e === 'start').length, 1);
  assert.equal(result.uri, 'tos-cn-fixture/image');
});
test('failed authorization or reference preparation never calls native upload', async () => {
  for (const target of ['prepare', 'authorize']) {
    let starts = 0;
    await assert.rejects(uploadReference({ worker: { reference: async () => new Uint8Array(bytes) }, job: { id: 'cv_fixture', attempt: 1 }, reference, requestId: 'cv_fixture:1:ref:0', authorize: async () => { if (target === 'authorize') throw Error('denied'); }, page: async action => { if (action === 'start') starts++; return { ok: action !== target, reason: 'reference_invalid' }; } }));
    assert.equal(starts, 0);
  }
});
test('lost or disposed prepared-page state cannot consume a write grant', async () => {
  for (const phase of ['unknown', 'disposed', 'uploading']) {
    let authorized = 0;
    await assert.rejects(uploadReference({ worker: { reference: async () => new Uint8Array(bytes) }, job: { id: 'cv_fixture', attempt: 1 }, reference, requestId: 'cv_fixture:1:ref:0', authorize: async () => { authorized++; }, page: async () => ({ ok: true, phase }) }), { reason: 'reference_upload_unavailable' });
    assert.equal(authorized, 0);
  }
});
test('verified success is journalled before a disconnected status guard loses the acknowledgement',async()=>{
  const events=[],receipt={assetId:reference.assetId,sha256:reference.sha256,referenceIndex:0,width:640,height:360,uri:'tos-cn-fixture/original',format:'png'};
  await assert.rejects(uploadReference({worker:{reference:async()=>bytes},job:{id:'cv_original',attempt:1},reference,requestId:'reference-key',authorize:async()=>{},record:async value=>events.push(value),guard:async()=>{if(events.length)throw Object.assign(Error('stopped'),{reason:'stopped'});},page:async action=>({ok:true,phase:action==='prepare'?'prepared':action==='start'?'uploaded':'receiving',...(action==='start'?{receipt}:{})})}),{reason:'stopped'});
  assert.equal(events.length,1);assert.equal(events[0].uri,receipt.uri);
  const recovered=await recoverReference({job:{id:'cv_original',attempt:1},reference,requestId:'reference-key',read:async()=>events[0],page:async()=>assert.fail('journal recovery must not touch upstream')});assert.equal(recovered.uri,receipt.uri);
});
test('cache loss queries only the original page and passes the authenticated manual continuation nonce',async()=>{
  const calls=[],receipt={assetId:reference.assetId,sha256:reference.sha256,referenceIndex:0,width:640,height:360,uri:'tos-cn-fixture/original',format:'png'};
  const result=await recoverReference({job:{id:'cv_original',attempt:1,referenceRecovery:2},reference,requestId:'reference-key',read:async()=>undefined,record:async value=>calls.push(['record',value.uri]),page:async(action,input)=>{calls.push([action,input.recoveryRevision]);return{ok:true,phase:'uploaded',receipt};}});
  assert.equal(result.uri,receipt.uri);assert.deepEqual(calls,[['recover',2],['record',receipt.uri]]);
  await assert.rejects(recoverReference({job:{id:'cv_original',attempt:1},reference,requestId:'reference-key',read:async()=>{throw Error('disk');},page:async()=>assert.fail('corrupt disk must not trigger SDK writes')}),{reason:'storage_unknown'});
});

test('verified original receipt is durable before upload audit failure and recovery reuses it without SDK access',async()=>{
 const receipt={assetId:reference.assetId,sha256:reference.sha256,referenceIndex:0,width:640,height:360,uri:'tos-cn-fixture/original',format:'png'},order=[];
 let saved;
 await assert.rejects(recoverReference({job:{id:'cv_original',attempt:1,referenceRecovery:1},reference,requestId:'reference-key',read:async()=>undefined,page:async()=>({ok:true,phase:'uploaded',receipt,diagnostic:{stage:'reference_upload',referenceIndex:0,uploadState:'upload_completed'}}),record:async value=>{saved=value;order.push('receipt');},observe:async()=>{order.push('audit');throw Object.assign(Error('storage_unknown'),{reason:'storage_unknown'});}}),{reason:'storage_unknown'});
 assert.deepEqual(order,['receipt','audit']);
 const recovered=await recoverReference({job:{id:'cv_original',attempt:1},reference,requestId:'reference-key',read:async()=>saved,page:async()=>assert.fail('durable receipt must not resume or upload'),observe:async()=>assert.fail('cached receipt needs no new observation')});
 assert.equal(recovered.uri,receipt.uri);
});
