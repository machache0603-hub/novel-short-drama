'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash, generateKeyPairSync, sign } = require('node:crypto');
const { createUpdater, verifyManifest, UPDATE_FEED, MAX_UPDATE_BYTES } = require('../app/updater.cjs');
const keys = generateKeyPairSync('ed25519');
const movie = Buffer.from('MZ isolated signed installer fixture');
const manifest = (overrides = {}) => ({ schemaVersion: 1, version: '0.1.3', platform: 'win32-x64', url: 'https://aivideo.qiongzt.com/clients/updates/MojianCanvasHelper-Setup-0.1.3.exe', bytes: movie.length, sha256: createHash('sha256').update(movie).digest('hex'), publishedAt: '2026-11-12T07:00:00.000Z', ...overrides });
const envelope = value => { const payload = Buffer.from(JSON.stringify(value)); return Buffer.from(JSON.stringify({ payload: payload.toString('base64'), signature: sign(null, payload, keys.privateKey).toString('base64') })); };
async function fixture(t, overrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-update-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const calls = [], launches = [], states = [];
  const updater = createUpdater({ currentVersion: '0.1.2', publicKey: keys.publicKey, cacheDirectory: root, fetch: async (url, options) => {
    calls.push({ url, options });
    return new Response(url === UPDATE_FEED ? envelope(manifest()) : movie, { headers: { 'content-length': String(url === UPDATE_FEED ? envelope(manifest()).length : movie.length) } });
  }, getInstallBlocker: async () => null, onState: value => states.push(value), launchInstaller: async (...args) => launches.push(args), ...overrides });
  return { root, updater, calls, launches, states };
}

test('signed manifest is strict, origin scoped, UTF-8 and independently verifiable', () => {
  assert.equal(verifyManifest(envelope(manifest()), keys.publicKey).version, '0.1.3');
  for (const changes of [{ url: 'https://evil.invalid/installer.exe' }, { url: 'http://aivideo.qiongzt.com/clients/updates/MojianCanvasHelper-Setup-0.1.3.exe' }, { url: manifest().url + '?token=secret' }, { extra: 'not allowed' }, { platform: 'darwin-arm64' }, { bytes: MAX_UPDATE_BYTES + 1 }, { bytes: 1.5 }, { version: '../outside' }, { publishedAt: 'not a date' }, { publishedAt: '2026-02-31T00:00:00Z' }]) assert.throws(() => verifyManifest(envelope(manifest(changes)), keys.publicKey), /update_manifest_invalid/);
  const tampered = JSON.parse(envelope(manifest())); tampered.payload = Buffer.from(JSON.stringify(manifest({ sha256: '0'.repeat(64) }))).toString('base64');
  assert.throws(() => verifyManifest(Buffer.from(JSON.stringify(tampered)), keys.publicKey), /update_manifest_invalid/);
  assert.throws(() => verifyManifest(envelope(manifest()), generateKeyPairSync('ed25519').publicKey), /update_manifest_invalid/);
  assert.throws(() => verifyManifest(Buffer.alloc(65537), keys.publicKey), /update_manifest_invalid/);
});

test('paused original tasks have safe details, explicit read-only recheck, and no automatic installation',async t=>{
 let checked=0,ended=false;
 const f=await fixture(t,{getInstallBlocker:async()=>{checked++;return ended?null:{code:'pending_review',blockerCount:2,blockers:[{code:'pending_review',jobId:'cv_original',attempt:1,title:'87',runtime:'electron',connectionName:'本机',token:'secret',path:'private-path'},{code:'pending_review',jobId:'cv_chrome',attempt:1,title:'88',runtime:'chrome'}]};}});
 await f.updater.check();await f.updater.download();await f.updater.install();
 assert.equal(f.updater.state.phase,'ready');assert.equal(f.updater.state.errorCode,'pending_review');assert.equal(f.updater.state.blocked,true);assert.equal(f.updater.state.blockerCount,2);assert.equal(f.launches.length,0);
 assert.equal(JSON.stringify(f.updater.state).includes('secret'),false);assert.equal(JSON.stringify(f.updater.state).includes('private-path'),false);
 const returned=f.updater.state;returned.blockers[0].title='changed';assert.equal(f.updater.state.blockers[0].title,'87');
 await f.updater.recheck();assert.equal(checked,2);assert.equal(f.updater.state.blocked,true);assert.equal(f.launches.length,0);
 ended=true;await f.updater.recheck();assert.equal(checked,3);assert.equal(f.updater.state.blocked,false);assert.equal(f.updater.state.phase,'ready');assert.deepEqual(f.updater.state.blockers,[]);assert.equal(f.launches.length,0);
 await f.updater.install();assert.equal(checked,4);assert.equal(f.launches.length,1);assert.equal(f.calls.length,2);
});

test('check, download and installation are separate explicit requests with no credentials', async t => {
  const f = await fixture(t);
  assert.equal(f.updater.state.phase, 'idle'); assert.equal(f.calls.length, 0);
  await f.updater.check(); assert.equal(f.updater.state.phase, 'available'); assert.equal(f.calls.length, 1); assert.equal(f.launches.length, 0);
  await f.updater.download(); assert.equal(f.updater.state.phase, 'ready'); assert.equal(f.calls.length, 2); assert.equal(f.launches.length, 0);
  assert.deepEqual(await fs.readFile(path.join(f.root, 'MojianCanvasHelper-Setup.exe')), movie);
  await f.updater.install(); assert.equal(f.launches.length, 1); assert.equal(f.updater.state.phase, 'installing');
  await f.updater.install(); await f.updater.check(); assert.equal(f.launches.length, 1); assert.equal(f.calls.length, 2);
  assert.equal(f.launches[0][1], '0.1.3');
  for (const call of f.calls) { assert.equal(call.options.credentials, 'omit'); assert.equal(call.options.redirect, 'error'); assert.equal(call.options.headers.Authorization, undefined); assert.equal(call.options.headers.Cookie, undefined); assert.ok(call.options.signal instanceof AbortSignal); }
  assert.deepEqual(Object.keys(f.updater.state).sort(), ['blocked','blockerCount','blockers','errorCode','latestVersion','message','phase','progress','version']);
  const copy = f.updater.state; copy.phase = 'unsafe'; assert.equal(f.updater.state.phase, 'installing');
});

test('older and equal signed releases cannot be downloaded or installed', async t => {
  for (const version of ['0.1.1', '0.1.2']) {
    const f = await fixture(t, { fetch: async () => new Response(envelope(manifest({ version, url: 'https://aivideo.qiongzt.com/clients/updates/MojianCanvasHelper-Setup-' + version + '.exe' }))) });
    await f.updater.check(); assert.equal(f.updater.state.phase, 'current');
    await f.updater.download(); assert.equal(f.updater.state.errorCode, 'update_not_ready');
    await f.updater.install(); assert.equal(f.launches.length, 0);
  }
});

test('redirects, cross-origin responses, oversized and invalid manifests never lead to a download', async t => {
  for (const response of [new Response('', { status: 302, headers: { location: 'https://evil.invalid/' } }), new Response(Buffer.alloc(65537)), new Response('private exception body'), new Response(envelope(manifest()), { headers: { 'content-length': '65537' } })]) {
    const f = await fixture(t, { fetch: async () => response }); await f.updater.check();
    assert.equal(f.updater.state.phase, 'error'); assert.equal(f.updater.state.errorCode, 'update_manifest_invalid');
    await f.updater.download(); assert.equal(f.updater.state.errorCode, 'update_not_ready'); assert.equal(f.launches.length, 0);
    assert.ok(!JSON.stringify(f.updater.state).includes('private exception body'));
  }
  const foreign = new Response(envelope(manifest())); Object.defineProperty(foreign, 'url', { value: 'https://evil.invalid/manifest' });
  const f = await fixture(t, { fetch: async () => foreign }); await f.updater.check(); assert.equal(f.updater.state.errorCode, 'update_manifest_invalid');
});

test('download byte count and hash must match and failed private temporary files are removed', async t => {
  for (const bytes of [Buffer.from('MZ altered'), Buffer.alloc(movie.length), Buffer.concat([movie, Buffer.from('overflow')])]) {
    const f = await fixture(t, { fetch: async url => new Response(url === UPDATE_FEED ? envelope(manifest()) : bytes) });
    await f.updater.check(); await f.updater.download(); assert.equal(f.updater.state.errorCode, 'update_file_invalid');
    assert.deepEqual(await fs.readdir(f.root), []); assert.equal(f.launches.length, 0);
  }
  let cancelled = false;
  const f = await fixture(t, { fetch: async url => url === UPDATE_FEED ? new Response(envelope(manifest())) : new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'content-length': String(movie.length + 1) } }) });
  await f.updater.check(); await f.updater.download();
  assert.equal(cancelled, true); assert.equal(f.updater.state.errorCode, 'update_file_invalid');
});

test('cached original installer is revalidated on reuse and immediately before installation', async t => {
  const f = await fixture(t); await f.updater.check(); await f.updater.download();
  await f.updater.download(); assert.equal(f.calls.length, 2); assert.equal(f.updater.state.phase, 'ready');
  await fs.writeFile(path.join(f.root, 'MojianCanvasHelper-Setup.exe'), Buffer.alloc(movie.length));
  await f.updater.install(); assert.equal(f.updater.state.errorCode, 'update_file_invalid'); assert.equal(f.launches.length, 0);
});

test('active, claimed, pending, paused and unknown task conditions always prevent installation', async t => {
  for (const reason of ['task_active', 'claim_in_flight', 'pairing_in_flight', 'pending_task', 'pending_review', 'state_unknown', 'storage_unknown', 'connection_unknown', 'an unbounded server error']) {
    let barriers = 0;
    const f = await fixture(t, { getInstallBlocker: async () => { barriers++; return reason; } });
    await f.updater.check(); await f.updater.download(); await f.updater.install();
    assert.equal(barriers, 1); assert.equal(f.launches.length, 0); assert.equal(f.updater.state.phase, 'ready');
    assert.equal(f.updater.state.errorCode, reason === 'an unbounded server error' ? 'state_unknown' : reason);
  }
  const f = await fixture(t, { getInstallBlocker: async () => { throw Error('private cookie or URL'); } });
  await f.updater.check(); await f.updater.download(); await f.updater.install();
  assert.equal(f.updater.state.errorCode, 'state_unknown'); assert.equal(f.launches.length, 0); assert.ok(!JSON.stringify(f.updater.state).includes('private cookie'));
});

test('concurrent checks, downloads and installs cannot repeat fetches or launches', async t => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const f = await fixture(t, { getInstallBlocker: async () => { await wait; return null; } });
  await Promise.all([f.updater.check(), f.updater.check(), f.updater.download()]); assert.equal(f.calls.length, 1);
  await Promise.all([f.updater.download(), f.updater.download(), f.updater.check()]); assert.equal(f.calls.length, 2);
  const installing = f.updater.install(); await f.updater.install(); await f.updater.check(); release(); await installing;
  assert.equal(f.launches.length, 1); assert.equal(f.calls.length, 2);
});

test('transport and installer errors preserve only fixed safe diagnostics', async t => {
  const f = await fixture(t, { fetch: async () => { throw Error('https://private.invalid/?token=secret'); } });
  await f.updater.check(); assert.equal(f.updater.state.errorCode, 'update_check_failed'); assert.ok(!JSON.stringify(f.updater.state).includes('secret'));
  const g = await fixture(t, { launchInstaller: async () => { throw Error('C:/private/user/token'); } });
  await g.updater.check(); await g.updater.download(); await g.updater.install();
  assert.equal(g.updater.state.errorCode, 'update_install_failed'); assert.ok(!JSON.stringify(g.updater.state).includes('private'));
});

test('a preserved-task permit requires a verified backup and a second unchanged barrier before installation',async t=>{
 const order=[],permit={code:'preserved_tasks',preservation:{signature:'a'.repeat(64)}};
 const f=await fixture(t,{getInstallBlocker:async options=>{assert.equal(options.allowPreservation,true);order.push('inspect');return permit;},preserveTasks:async()=>{order.push('copy');return{verify:async()=>order.push('verify')};},launchInstaller:async()=>order.push('launch')});
 await f.updater.check();await f.updater.download();await f.updater.recheck();
 assert.equal(f.updater.state.blocked,false);assert.match(f.updater.state.message,/保留/);assert.deepEqual(order,['inspect']);
 order.length=0;await f.updater.install();assert.deepEqual(order,['inspect','copy','inspect','verify','launch']);
 assert.equal(JSON.stringify(f.updater.state).includes('a'.repeat(64)),false);
});

test('backup failure, verification failure and a late task never turn preservation into a forced update',async t=>{
 for(const condition of ['copy','verify','late']){
  let calls=0;const permit={code:'preserved_tasks',preservation:{signature:'a'.repeat(64)}};
  const f=await fixture(t,{getInstallBlocker:async()=>++calls>1&&condition==='late'?{code:'task_active',blockers:[],blockerCount:0}:permit,preserveTasks:async()=>{if(condition==='copy')throw Error('private path');return{verify:async()=>{if(condition==='verify')throw Error('private path');}};}});
  await f.updater.check();await f.updater.download();await f.updater.install();assert.equal(f.launches.length,0);
  assert.equal(f.updater.state.errorCode,condition==='late'?'task_active':'storage_unknown');assert.equal(JSON.stringify(f.updater.state).includes('private path'),false);
 }
 const g=await fixture(t,{getInstallBlocker:async()=>({code:'preserved_tasks',preservation:{signature:'a'.repeat(64)}})});
 await g.updater.check();await g.updater.download();await g.updater.install();assert.equal(g.launches.length,0,'no preservation handler means no installation permit');
});
