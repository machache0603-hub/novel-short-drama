'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const root = path.resolve(__dirname, '../../..');

function harness({extensionId='fixture'}={}) {
  const values = {}, listeners = [], requests = [];
  const chrome = {
    runtime: { id: extensionId, getManifest: () => JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8')), getURL: file => 'chrome-extension://'+extensionId+'/' + file, getPlatformInfo: async () => ({}), onMessage: { addListener: fn => listeners.push(fn) }, onInstalled: { addListener() {} }, onStartup: { addListener() {} } },
    storage: { local: { get: async key => ({ [key]: values[key] }), set: async update => Object.assign(values, structuredClone(update)), setAccessLevel: async () => {} } },
    alarms: { create: async () => {}, onAlarm: { addListener() {} } },
    permissions: { contains: async () => true }, tabs: { create: async () => ({ id: 1 }) }
  };
  const context = vm.createContext({ chrome, crypto: webcrypto, URL, AbortController, AbortSignal, performance, structuredClone, console, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {}, fetch: async (url, options) => {
    requests.push({ url, options });
    if (values.networkFailure) throw Error('offline');
    return { ok: true, json: async () => ({ code: 0, data: url.endsWith('/pair') ? { token: 'cv.secret', deviceId: 'fixture-device' } : url.includes('/jobs/') ? values.remoteJob || null : null }) };
  } });
  context.importScripts = (...names) => { for (const name of names) vm.runInContext(fs.readFileSync(name.startsWith('shared/')?path.join(root, 'packages/canvas-protocol', path.basename(name)):path.join(__dirname,'..',name), 'utf8'), context); };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8'), context);
  return { values, requests, run: job => {
    context.fixtureJob=job; context.fixtureConnection=structuredClone(values.connection);
    return vm.runInContext('run(fixtureJob,fixtureConnection,{controller:new AbortController()})',context);
  }, send: (message, sender = { id: extensionId, url: chrome.runtime.getURL('popup.html') }) => new Promise(resolve => { let handled = false; for (const listener of listeners) if (listener(message, sender, value => { handled = true; resolve(value); }) === true) handled = true; if (!handled) resolve(undefined); }) };
}

test('bridge keeps per-attempt request numbers in local diagnostics without uploading them', async () => {
  const h=harness();
  assert.equal((await h.send({target:'canvas-worker',type:'pair',baseUrl:'https://canvas.example',code:'fixture',name:'fixture'})).ok,true);
  await h.run({id:'cv_metrics',attempt:1,sessionId:h.values.connection.scheduler.sessionId});
  const saved=h.values['request-diagnostic:cv_metrics:1'];
  assert.equal(saved.jobId,'cv_metrics'); assert.equal(saved.attempt,1);
  assert.equal(saved.requests.getJob.count,2);
  assert.doesNotMatch(JSON.stringify(saved),/cv\.secret|https:|token|prompt/);
  assert.equal(h.requests.some(value=>value.url.endsWith('/events')),false);
});

test('worker rejects web and unrelated extension senders before any network access', async () => {
  const h = harness();
  const message = { target: 'canvas-worker', type: 'pair', baseUrl: 'https://canvas.example', code: 'one-time', name: 'fixture' };
  assert.equal(await h.send(message, { id: 'evil-extension', url: 'https://canvas.example/' }), undefined);
  assert.equal(await h.send(message, { id: 'fixture', url: 'https://www.doubao.com/chat/' }), undefined);
  assert.equal(h.requests.length, 0);
});
test('pairing scopes identity and never exposes stored bearer in popup view', async () => {
  const h = harness();
  const result = await h.send({ target: 'canvas-worker', type: 'pair', baseUrl: 'https://canvas.example', code: 'one-time', name: 'fixture' });
  assert.equal(result.ok, true);
  assert.equal(h.values.connection.token, 'cv.secret');
  assert.equal(JSON.stringify(result).includes('cv.secret'), false);
  assert.equal(JSON.parse(h.requests[0].options.body).runtime, 'chrome');
  assert.equal(h.requests[0].options.credentials, 'omit');
});
test('manifest grants fixed Doubao hosts only and keeps website/media hosts optional', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8'));
  assert.deepEqual(manifest.host_permissions, ['https://www.doubao.com/*', 'https://doubao.com/*']);
  assert.equal(manifest.externally_connectable, undefined);
  assert.equal(manifest.permissions.includes('cookies'), false);
  assert.equal(manifest.permissions.includes('debugger'), false);
});
test('原领取响应未知时不切换本地引擎，保留原编号和会话',async()=>{
  const h=harness({extensionId:'a'.repeat(32)});
  await h.send({target:'canvas-worker',type:'state'});
  Object.assign(h.values.connection,{token:'cv.original-fixture',deviceId:'device_fixture',enabled:false});
  h.values.connection.scheduler.claim='original_claim_12345678';
  const before=structuredClone(h.values.connection.scheduler);
  const result=await h.send({target:'canvas-worker',type:'connect-engine',engine:{protocol:'mojian-local-chrome-v1',origin:'http://127.0.0.1:45678',token:'x'.repeat(43)}});
  assert.equal(result.ok,false);assert.equal(h.requests.length,0);
  assert.deepEqual(h.values.connection.scheduler,before);assert.equal(h.values.connection.localEngine,undefined);
});
test('pending original job blocks re-pair through pauses, restart state and network failure', async () => {
  const h = harness(), message = { target: 'canvas-worker', type: 'pair', baseUrl: 'https://canvas.example', code: 'new-code', name: 'fixture' };
  await h.send(message);
  await new Promise(resolve => setImmediate(resolve));
  h.values.connection.pendingJob = { id: 'cv_original', attempt: 1 };
  for (const phase of ['attention','review','generating']) {
    h.values.remoteJob = { id: 'cv_original', attempt: 1, phase };
    assert.equal((await h.send(message)).ok, false);
    assert.equal(h.values.connection.pendingJob.id, 'cv_original');
  }
  h.values.networkFailure = true; assert.equal((await h.send(message)).ok, false); h.values.networkFailure = false;
  assert.equal(h.requests.filter(request => request.url.endsWith('/pair')).length, 1);
  h.values.remoteJob.phase = 'done'; assert.equal((await h.send(message)).ok, false);
  assert.equal(h.values.connection.pendingJob.id, 'cv_original');
  h.values.remoteJob.reclaimable = true; assert.equal((await h.send(message)).ok, true);
});
