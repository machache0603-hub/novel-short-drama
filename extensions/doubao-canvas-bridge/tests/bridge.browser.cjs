'use strict';
// Actual MV3 worker, popup, MAIN transport and offscreen page. Every HTTP and
// Doubao/media response is isolated fixture data; no real account is accessed.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const root = path.resolve(__dirname, '../../..');
const sourceArgIndex=process.argv.indexOf('--source-root'),sourceRoot=sourceArgIndex>=0?path.resolve(process.argv[sourceArgIndex+1]):root;
const fullReferences=process.argv.includes('--all-references'),baseline=sourceRoot!==root;
const concurrency=require(path.join(root,'packages/canvas-protocol/tests/reference-concurrency-report.cjs'));
const protocol = require(path.join(root, 'packages/canvas-protocol/core.js'));
const { chromium } = require(require.resolve('playwright', { paths: [path.join(root, 'services/doubao-host')] }));
const clone = value => JSON.parse(JSON.stringify(value));
const referenceFixture = require(path.join(root, 'packages/canvas-protocol/tests/reference-browser-fixture.cjs'));
const speedup = require(path.join(root, 'clients/desktop-canvas-helper/tests/canvas-speedup-fixture.cjs'));
const sourceCapabilities = speedup.capabilities(sourceRoot, 'chrome');
async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mojian-bridge-browser-'));
  const extension = path.join(directory, 'extension');
  const source = path.join(sourceRoot, 'extensions/doubao-canvas-bridge');
  await fs.cp(source, extension, { recursive: true, filter: item => item !== path.join(source, 'tests') });
  await fs.mkdir(path.join(extension, 'shared'), { recursive: true });
  for (const name of ['upload-diagnostics.js','core.js','client.js','references.js','reference-transfer.js','progress.js','worker-runtime.js','scheduler.js']) {
    const file=path.join(sourceRoot,'packages/canvas-protocol',name);
    try { await fs.copyFile(file,path.join(extension,'shared',name)); }
    catch(error){if(name!=='worker-runtime.js'||error.code!=='ENOENT')throw error;}
  }
  const referenceFixtures = await referenceFixture.references({jpeg:process.argv.includes('--jpeg-reference'),full:fullReferences}), referenceReads = [], nativeUploads = [], registrations = [];
  const readTimes=[],websiteRequests=[];let activeUploads=0,peakUploads=0,observerPages=0,progressPageReads=0,progressPolls=0,docGets=0;
  let job, node, progressJob = false, nodeFailure = false, rejectExec = false, loseExec = false, rejectUpload = true, remoteBlocked = false, sdkUnknown = false, sdkRecoverable = false, resumes=0, blockedCalls = 0, creates = 0, submits = 0, uploads = 0;
  const mediaArg = process.argv.indexOf('--media-file'), sourceArg = process.argv.indexOf('--media-source');
  const mediaFile = mediaArg >= 0 ? process.argv[mediaArg + 1] : null;
  if (mediaArg >= 0 && (!mediaFile || mediaFile.startsWith('--'))) throw Error('media_file_required');
  const mediaSource = sourceArg >= 0 ? process.argv[sourceArg + 1] : mediaFile ? 'provided-video-artifact' : 'synthetic-fixture';
  if (!['synthetic-fixture','provided-video-artifact','real-generated-artifact'].includes(mediaSource) || !mediaFile && mediaSource !== 'synthetic-fixture') throw Error('invalid_media_source');
  if (mediaFile) { const info = await fs.stat(mediaFile); assert.ok(info.isFile() && info.size >= 12 && info.size <= protocol.MEDIA_LIMIT, 'media_file_size'); }
  const movie = mediaFile ? await fs.readFile(mediaFile) : Buffer.from('0000ftypisom00000000000000000000');
  const mediaFormat = protocol.validateMediaBytes(movie), mediaHash = createHash('sha256').update(movie).digest('hex');
  const events = [], errors = [], routed = [], permits = new Set(), uploadedHashes = []; let mediaMetadata = null;
  const server = http.createServer(async (request, response) => {
    const measurement=speedup.track(websiteRequests,request,response,job);
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const data = Buffer.concat(chunks); let body; try { body = JSON.parse(data); } catch {}
    let result = null;
    if (request.url === '/api/canvas-video/pair') { assert.equal(body.runtime, 'chrome'); result = { token: 'cv.isolated-fixture', deviceId: 'fixture-device' }; }
    else {
      assert.equal(request.headers.authorization, 'Bearer cv.isolated-fixture');
      if (request.url.endsWith('/claim-next') || job?.references?.length && (request.url.endsWith('/result') || request.method === 'GET' && request.url.includes('/jobs/') && !request.url.includes('/references/'))) {
        assert.equal(request.headers['x-canvas-references-version'], '1', 'reference capability required for claim, job read and result upload');
        assert.equal(request.headers['x-canvas-client-version'], require(path.join(sourceRoot,'extensions/doubao-canvas-bridge/manifest.json')).version);
      }
      if (request.url.endsWith('/claim-next')) {
        if (job) job.sessionId = body.sessionId;
        result = { job: job && !body.active.includes(job.id) && !['done','failed','attention','review'].includes(job.phase) ? clone(job) : null, session:{id:body.sessionId,attempts:0,retired:false} };
      }
      else if (request.url.includes('/references/')) {
        assert.equal(request.headers['x-canvas-job-attempt'], '1');
        const fixture = referenceFixtures.find(value => request.url.endsWith('/' + value.reference.assetId)); assert.ok(fixture);
        referenceReads.push(fixture.reference.assetId);const timing={index:fixture.reference.referenceIndex,started:Date.now()};readTimes.push(timing);if(fullReferences)await new Promise(resolve=>setTimeout(resolve,35+(timing.index%4)*10));timing.completedAt=Date.now();
        response.writeHead(200, { 'content-type': fixture.reference.mime, 'content-length': fixture.bytes.length }); response.end(fixture.bytes); return;
      }
      else if (request.url.endsWith('/permit')) { const key = job.id + ':' + body.stage; result = { allowed: !permits.has(key) }; permits.add(key); }
      else if (request.url.endsWith('/events')) {
        measurement.eventPhase=body.phase;
        assert.equal(request.headers['x-canvas-job-attempt'], '1');
        if (job.phase === 'failed' && !isDeepStrictEqual(body, job.failureEvent)) { response.writeHead(400, { 'content-type': 'application/json' }); response.end(JSON.stringify({ code: 60047 })); return; }
        if (body.phase === 'failed' && job.phase !== 'failed') { assert.equal(body.reason, 'generation_failed'); assert.ok(body.diagnostic); job.failureEvent = clone(body); }
        events.push({...clone(body),observedAt:Date.now()}); job.phase = body.phase; if (body.checkpoint) job.checkpoint = clone(body.checkpoint); if (body.generationPercent != null) { assert.equal(sourceCapabilities.workerRuntime,false,'new client must not upload observer progress');assert.equal(body.generationPercent,37.5); assert.equal(job.id,'cv_progress-fixture'); node.asset.status=2; }
      }
      else if (request.url.endsWith('/result')) {
        assert.equal(protocol.validateMediaBytes(data).mime, mediaFormat.mime);
        const uploadedHash = createHash('sha256').update(data).digest('hex');
        assert.equal(data.length, movie.length); assert.equal(uploadedHash, mediaHash);
        if (rejectUpload) { response.writeHead(503, { 'content-type': 'application/json' }); response.end(JSON.stringify({ code: 999 })); return; }
        uploads++; uploadedHashes.push(uploadedHash); job.phase = 'done';
      }
      else if (request.url.includes('/jobs/')) result = { ...clone(job),reclaimable:['done','failed'].includes(job.phase) };
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ code: 0, data: result }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const site = 'http://127.0.0.1:' + server.address().port;
  const manifest = JSON.parse(await fs.readFile(path.join(extension, 'manifest.json'), 'utf8'));
  // Test fixture origins are pregranted in the temporary copy to avoid a native
  // permission prompt; shipped host permissions remain unchanged.
  manifest.host_permissions.push(site + '/*', 'https://media.doubaocdn.com/*');
  await fs.writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
  const offscreenSource = await fs.readFile(path.join(extension, 'offscreen.js'), 'utf8');
  const fixtureMediaName = 'fixture-media' + mediaFormat.extension;
  await fs.writeFile(path.join(extension, fixtureMediaName), movie);
  // Offscreen targets are outside Playwright page routing. Substitute only their
  // media network transport in this temporary package; upload still uses HTTP.
  await fs.writeFile(path.join(extension, 'offscreen.js'), `const fixtureFetch = globalThis.fetch.bind(globalThis); globalThis.fetch = (url, options) => String(url).startsWith('https://media.doubaocdn.com/') ? fixtureFetch(chrome.runtime.getURL(${JSON.stringify(fixtureMediaName)})) : fixtureFetch(url, options);\nchrome.runtime.onMessage.addListener((message,sender,respond)=>{if(message?.target==='fixture-offscreen'){respond({manifestType:typeof chrome.runtime.getManifest,version:typeof chrome.runtime.getManifest==='function'?chrome.runtime.getManifest().version:''});}});\n` + offscreenSource);
  let context;
  const launchOptions = { channel: 'chromium', headless: true, args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension, '--host-resolver-rules=MAP www.doubao.com ~NOTFOUND, MAP media.doubaocdn.com ~NOTFOUND'] };
  try {
    context = await chromium.launchPersistentContext(path.join(directory, 'profile'), launchOptions);
    const fixtureRoute = async route => {
      const request = route.request(), url = new URL(request.url());
      routed.push(url.hostname + url.pathname);
      if (url.origin === 'https://media.doubaocdn.com') return route.fulfill({ contentType: mediaFormat.mime, body: movie });
      if (url.origin !== 'https://www.doubao.com') return route.abort();
      if (remoteBlocked) { blockedCalls++; return route.abort(); }
      assert.equal(request.headers().authorization, undefined, 'website token must never reach Doubao');
      if (/^\/chat(?:\/conversation-1)?\/?$/.test(url.pathname)) {if(url.pathname.includes('conversation-1'))observerPages++;return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>Isolated Doubao fixture</title><h1>Local protocol fixture</h1><script>' + referenceFixture.pageScript(fullReferences?referenceFixtures.map(value=>value.reference):undefined) + referenceFixture.progressScript() + ';window.__fixtureSdkMode=' + JSON.stringify(sdkUnknown ? 'unknown' : sdkRecoverable ? 'recoverable' : 'normal') + ';fetch("/samantha/environment?aid=fixture&device_id=isolated-device")</script>' });}
      if (url.pathname === '/fixture/progress-state') {progressPageReads++;return route.fulfill({ json: { node, percent: 37.5 } });}
      if (url.pathname.startsWith('/samantha/')) return route.fulfill({ contentType: 'application/json', body: '{}' });
      if (url.pathname === '/fixture/native-resume') { resumes++;return route.fulfill({json:{}}); }
      if (url.pathname === '/fixture/native-upload') {
        const fixture = referenceFixtures.find(value => fullReferences?value.reference.referenceIndex===Number(url.searchParams.get('index')):value.reference.kind === url.searchParams.get('kind'));
        const bytes = request.postDataBuffer(), hash = createHash('sha256').update(bytes).digest('hex');
        assert.equal(hash, fixture.reference.sha256); assert.equal(bytes.length, fixture.bytes.length);
        const receipt = job.checkpoint.references.find(value => value.assetId === fixture.reference.assetId);
        assert.equal(receipt.phase, 'intent'); assert.ok(permits.has(job.id + ':reference:' + fixture.reference.assetId));
        const index=Number(url.searchParams.get('index')),value={kind:url.searchParams.get('kind'),sha256:createHash('sha256').update(bytes).digest('hex'),size:bytes.length,index,invocation:Number(url.searchParams.get('invocation')),at:Date.now()};nativeUploads.push(value);peakUploads=Math.max(peakUploads,++activeUploads);if(fullReferences)await new Promise(resolve=>setTimeout(resolve,concurrency.delayFor(index)));else if(sdkRecoverable)await new Promise(resolve=>setTimeout(resolve,80));value.completedAt=Date.now();activeUploads--;
        return route.fulfill({ contentType: 'application/json', body: '{}' });
      }
      const body = request.postDataJSON(); let value;
      if (url.pathname === '/alice/resource/register') {
        const resource = body.resource_list[0], index = registrations.filter(value => value.jobId === job.id).length;
        const ref = job.references[index], receipt = job.checkpoint.references[index];
        assert.equal(receipt.phase, 'register_intent'); assert.equal(ref.kind === 'video' ? 4 : 2, resource.resource_type);
        assert.ok(permits.has(job.id + ':register:' + ref.assetId)); registrations.push({ jobId: job.id, kind: ref.kind, resource });
        value = { [resource.uri]: { resource_id: 'resource-' + index } };
      }
      else if (url.pathname.endsWith('/doc/create')) { creates++; value = { conversation_id: 'conversation-1', snapshot: { canvas_workspace_id: 'workspace-1' } }; }
      else if (url.pathname.endsWith('/doc/get')) {
        docGets++;
        if(progressJob&&node?.asset?.status===1){assert.equal(body.req.conversation_id,'conversation-1');assert.equal(body.req.canvas_workspace_id,'workspace-1');assert.deepEqual(body.req.item_ids,[node.id]);progressPolls++;if(sourceCapabilities.workerRuntime&&progressPolls===3)node.asset.status=2;}
        value = { snapshot: { canvas_workspace_id: 'workspace-1', version: '3', doc: { items: node ? { [node.id]: clone(node) } : {} } }, idgen_session: 'Abc1234567' };
      }
      else if (url.pathname.endsWith('/doc/actions')) { node = clone(body.req.actions[0].target_item); value = { is_success: true, results: [{ result_code: 0, result_item: clone(node) }] }; }
      else if (url.pathname.endsWith('/tool/exec')) {
        submits++;
        if (job.references?.length) {
          const operation = body.req.execute_request.operation;
          assert.deepEqual(operation.video_param, { duration: 15, ratio: '16:9' });
          assert.equal(operation.use_model, 'seedance_v2.0'); assert.equal(operation.prompt,fullReferences?job.prompt:'video {{ref:1}} image {{ref:2}}');
          assert.deepEqual(operation.attachments.map(value => value.attachment_type),fullReferences?[2,...Array(10).fill(1)]:[2,1]);
          assert.deepEqual(operation.attachments.map(value => value.prompt_placeholder),fullReferences?job.references.map((_,i)=>'{{ref:'+(i+1)+'}}'):['{{ref:1}}','{{ref:2}}']);
          if(fullReferences)assert.deepEqual(operation.attachments.map((value,index)=>index===0?value.video.vid:value.image.uri),['vfixturevideo',...Array.from({length:10},(_,index)=>'tos-fixture/reference-'+(index+1)+'.png')]);
          assert.ok(job.checkpoint.references.every(value => value.phase === 'registered'));
        }
        if (rejectExec) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 4567, data: {} }) });
        const taskIds = { canvas_id: 'canvas-1', canvas_sub_id: 'sub-1' };
        node.asset = { status: 2, gen_task_info: { extras: taskIds }, video_info: { video_model: JSON.stringify({ video_list: { main: { main_url: Buffer.from('https://media.doubaocdn.com/result.mp4?lr=unwatermarked').toString('base64') } } }) } };
        if (progressJob) node.asset.status = 1;
        if (nodeFailure) { node.asset.status = 3; node.asset.gen_task_info.code = 212; }
        if (loseExec) return route.abort('failed');
        value = { canvas_workspace_id: 'workspace-1', binding_item: clone(node), task_snapshot: { request_id: body.req.execute_request.request_id } };
      } else throw Error('Unexpected fixture request ' + url.pathname);
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 0, data: value }) });
    };
    await context.route('https://**/*', fixtureRoute);
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    // First navigation of a chrome.tabs-created target can precede Playwright's
    // attachment. Create an inert target first so fixture interception is ready.
    await worker.evaluate(() => {
      const original = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = async details => {
        if (!details.url?.startsWith('https://www.doubao.com/')) return original(details);
        const tab = await original({ ...details, url: 'about:blank' });
        await new Promise(resolve => setTimeout(resolve, 1000));
        return chrome.tabs.update(tab.id, { url: details.url });
      };
    });
    const id = new URL(worker.url()).host;
    const popup = await context.newPage(); popup.on('pageerror', error => errors.push(error.message));
    await popup.setViewportSize({ width: 380, height: 720 });
    await popup.goto('chrome-extension://' + id + '/popup.html');
    assert.equal(await popup.title(), '画布协议连接');
    if (mediaFile) {
      mediaMetadata = await popup.evaluate(url => new Promise((resolve, reject) => {
        const video = document.createElement('video'), timer = setTimeout(() => reject(Error('media_metadata_timeout')), 15000);
        video.onloadedmetadata = () => { clearTimeout(timer); resolve({ width: video.videoWidth, height: video.videoHeight, duration: video.duration }); video.remove(); };
        video.onerror = () => { clearTimeout(timer); reject(Error('media_metadata_failed')); };
        video.preload = 'metadata'; video.src = url; document.body.append(video);
      }), 'chrome-extension://' + id + '/' + fixtureMediaName);
      assert.ok(Number.isInteger(mediaMetadata.width) && mediaMetadata.width > 0 && Number.isInteger(mediaMetadata.height) && mediaMetadata.height > 0 && Number.isFinite(mediaMetadata.duration) && mediaMetadata.duration > 0, 'valid browser video metadata');
    }
    await popup.locator('#code').fill(JSON.stringify({ site, code: 'isolated-code' }));
    assert.equal(await popup.locator('#site').inputValue(), site);
    await popup.locator('#form button[type=submit]').click();
    await popup.waitForFunction(() => document.getElementById('badge').textContent === '正在领取');
    const offscreenRuntime = await worker.evaluate(async () => { await ensureOffscreen(); return chrome.runtime.sendMessage({ target: 'fixture-offscreen' }); });
    assert.deepEqual(offscreenRuntime, { manifestType: 'undefined', version: '' }, 'real offscreen API restriction is preserved; version must come from background');
    job = { id: 'cv_browser-fixture', attempt: 1, deviceId: 'fixture-device', title: '隔离协议测试', model: 'seedance-2.0-fast', prompt: 'fixture only', params: { mode: 'text', durationSec: 5, aspectRatio: '16:9' }, phase: 'preparing' };
    await worker.evaluate(() => chrome.alarms.create('canvas-protocol-work', { when: Date.now() + 50 }));
    await new Promise((resolve, reject) => { const start = Date.now(); const timer = setInterval(() => { if (job.phase === 'attention') { clearInterval(timer); resolve(); } else if (['failed','review'].includes(job.phase) || Date.now() - start > 45000) { clearInterval(timer); reject(Error('Fixture failed: ' + job.phase + ' ' + JSON.stringify(events.at(-1)))); } }, 100); });
    assert.equal(job.checkpoint.stage, 'received');
    const cachedResult = await worker.evaluate(value => chrome.runtime.sendMessage({ target: 'canvas-transfer', type: 'has-cache', ...value }), { baseUrl: site, deviceId: 'fixture-device', job: { id: job.id, attempt: job.attempt } });
    assert.deepEqual(cachedResult, { ok: true, exists: true }, 'failed result upload retains its original media cache');
    assert.equal(await worker.evaluate(async value => sameAcceptedReceipt(value, (await chrome.storage.local.get('checkpoint:' + value.id + ':' + value.attempt))['checkpoint:' + value.id + ':' + value.attempt], value.checkpoint), clone(job)), true, 'cached recovery retains the same accepted receipt');
    rejectUpload = false; remoteBlocked = true; job.phase = 'generating';
    await worker.evaluate(() => chrome.alarms.create('canvas-protocol-work', { when: Date.now() + 100 }));
    await new Promise((resolve, reject) => { const start = Date.now(); const timer = setInterval(() => { if (job.phase === 'done') { clearInterval(timer); resolve(); } else if (Date.now() - start > 15000) { clearInterval(timer); reject(Error('Cached Chrome media did not recover: ' + job.phase + ' ' + events.at(-1)?.reason)); } }, 100); });
    assert.equal(blockedCalls, 0); remoteBlocked = false;
    assert.equal(creates, 1); assert.equal(submits, 1); assert.equal(uploads, 1);
    assert.equal(events.find(event => event.phase === 'submitting').checkpoint.stage, 'exec_intent');
    assert.equal(JSON.stringify(await worker.evaluate(() => chrome.storage.local.get('view'))).includes('cv.isolated-fixture'), false);
    await popup.locator('#toggle').click();
    await popup.screenshot({ path: path.join(directory, 'popup.png') });
    rejectExec = true; node = null;
    job = { ...job, id: 'cv_rejected-fixture', phase: 'preparing', checkpoint: undefined };
    await popup.locator('#toggle').click();
    await new Promise((resolve, reject) => { const start = Date.now(); const timer = setInterval(() => { if (job.phase === 'failed') { clearInterval(timer); resolve(); } else if (job.phase === 'review' || Date.now() - start > 30000) { clearInterval(timer); reject(Error('Rejected MAIN envelope lost: ' + job.phase)); } }, 100); });
    await new Promise((resolve, reject) => { const start = Date.now(); const timer = setInterval(() => { if (events.at(-1)?.reason === 'generation_failed') { clearInterval(timer); resolve(); } else if (Date.now() - start > 3000) { clearInterval(timer); reject(Error('Final failure reason missing')); } }, 50); });
    assert.equal(events.at(-1).reason, 'generation_failed');
    assert.equal(events.at(-1).checkpoint.submission, 'rejected');
    assert.equal(submits, 2); assert.equal(uploads, 1); assert.deepEqual(errors, []);
    await popup.locator('#toggle').click(); rejectExec = false; loseExec = true; node = null;
    job = { ...job, id: 'cv_unknown-fixture', phase: 'preparing', checkpoint: undefined };
    await popup.locator('#toggle').click();
    await new Promise((resolve, reject) => { const start = Date.now(); const timer = setInterval(() => { if (job.phase === 'review') { clearInterval(timer); resolve(); } else if (Date.now() - start > 30000) { clearInterval(timer); reject(Error('Unknown fixture did not pause')); } }, 100); });
    assert.equal(submits, 3); assert.equal(job.checkpoint.submission, 'unknown');
    await popup.locator('#toggle').click();
    await context.close();
    context = await chromium.launchPersistentContext(path.join(directory, 'profile'), launchOptions);
    await context.route('https://**/*', fixtureRoute);
    const restartedWorker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await restartedWorker.evaluate(() => {
      const original = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = async details => {
        if (!details.url?.startsWith('https://www.doubao.com/')) return original(details);
        const tab = await original({ ...details, url: 'about:blank' });
        await new Promise(resolve => setTimeout(resolve, 1000));
        return chrome.tabs.update(tab.id, { url: details.url });
      };
    });
    const restoredPopup = await context.newPage();
    await restoredPopup.goto('chrome-extension://' + id + '/popup.html');
    job.phase = 'generating';
    await restoredPopup.locator('#toggle').click();
    await new Promise((resolve, reject) => { const start = Date.now(); const timer = setInterval(() => { if (job.phase === 'review') { clearInterval(timer); resolve(); } else if (Date.now() - start > 30000) { clearInterval(timer); reject(Error('Restart did not preserve unknown submission')); } }, 100); });
    assert.equal(submits, 3); assert.equal(creates, 3); assert.equal(uploads, 1);
    assert.deepEqual(uploadedHashes, [mediaHash]);
    const waitPhase = async wanted => {
      const start = Date.now(); while (!wanted.includes(job.phase)) { if (Date.now() - start > 45000) throw Error('Reference fixture timeout: ' + job.phase + ' ' + JSON.stringify(events.at(-1))); await new Promise(resolve => setTimeout(resolve, 100)); }
    };
    if(fullReferences){
      await restoredPopup.locator('#toggle').click();loseExec=false;rejectUpload=false;node=null;nativeUploads.length=0;registrations.length=0;referenceReads.length=0;readTimes.length=0;events.length=0;peakUploads=0;
      job={id:'cv_bridge_all_references',attempt:1,deviceId:'fixture-device',title:'隔离 10 图加 1 视频',model:'seedance-2.0-fast',prompt:referenceFixtures.map((_,i)=>'{{ref:'+(i+1)+'}}').join(' '),params:{mode:'omni',durationSec:15,aspectRatio:'16:9'},references:referenceFixtures.map(value=>clone(value.reference)),phase:'preparing'};
      await restoredPopup.locator('#toggle').click();await waitPhase(['done','attention','review','failed']);assert.equal(job.phase,'done',JSON.stringify(events.at(-1)));
      const normalized=registrations.map(value=>value.resource?value:{resource:value});
      const report=speedup.referenceReport({root,sourceRoot,sourceCapabilities,runtime:'chrome',fixtures:referenceFixtures,job,reads:referenceReads,readTimes,nativeUploads,registrations:normalized,events,permits,peakUploads,directory,requests:websiteRequests,upstream:{observerPages,progressPageReads,docGets}});
      speedup.write(directory,'website-requests.json',websiteRequests);
      await fs.writeFile(path.join(directory,'reference-concurrency.json'),JSON.stringify(report,null,2));await restoredPopup.screenshot({path:path.join(directory,'reference-concurrency.png')});console.log(JSON.stringify(report));return;
    }
    await restoredPopup.locator('#toggle').click(); loseExec = false; node = null;
    job = { id: 'cv_reference-fixture', attempt: 1, deviceId: 'fixture-device', title: 'Local PNG and MP4', model: 'seedance-2.0-fast', prompt: 'video {{ref 1}} image {{ref 2}}', params: { mode: 'omni', durationSec: 15, aspectRatio: '16:9' }, references: referenceFixtures.map(value => clone(value.reference)), phase: 'preparing' };
    await restoredPopup.locator('#toggle').click(); await waitPhase(['done','attention','review','failed']);
    assert.equal(job.phase, 'done', JSON.stringify(events.at(-1)));
    assert.equal(submits, 4); assert.equal(uploads, 2);
    assert.deepEqual(nativeUploads.map(value => value.kind), ['video','image']); assert.equal(registrations.length, 2);
    await restoredPopup.locator('#toggle').click(); node = null;
    job = { ...job, id: 'cv_reference-hash', prompt: 'video {{ref 1}}', phase: 'preparing', checkpoint: undefined, references: [{ ...referenceFixtures[0].reference, sha256: 'f'.repeat(64) }] };
    await restoredPopup.locator('#toggle').click(); await waitPhase(['attention','review','failed']);
    assert.equal(events.at(-1).reason, 'reference_invalid'); assert.equal(nativeUploads.length, 2); assert.equal(submits, 4);
    await restoredPopup.locator('#toggle').click(); node = null; sdkUnknown = true;
    for (const page of context.pages()) if (page.url().startsWith('https://www.doubao.com/')) await page.evaluate(() => { window.__fixtureSdkMode = 'unknown'; });
    job = { ...job, id: 'cv_reference-unknown', phase: 'preparing', checkpoint: undefined, references: [clone(referenceFixtures[0].reference)] };
    await restoredPopup.locator('#toggle').click(); await waitPhase(['review','attention','failed']);
    assert.equal(job.phase, 'review'); assert.equal(job.checkpoint.references[0].phase, 'intent');
    assert.equal(nativeUploads.length, 3); assert.equal(submits, 4);
    await restoredPopup.locator('#toggle').click(); job.phase = 'preparing';
    await restoredPopup.locator('#toggle').click(); await waitPhase(['review','attention','failed']);
    assert.equal(nativeUploads.length, 3); assert.equal(submits, 4); assert.equal(registrations.length, 2);
    await restoredPopup.locator('#toggle').click(); node = null; sdkUnknown = false; progressJob = true;
    job = { id: 'cv_progress-fixture', attempt: 1, title: 'Native progress fixture', model: 'seedance-2.0-fast', prompt: 'fixture only', params: { mode: 'text', durationSec: 5, aspectRatio: '16:9' }, phase: 'preparing' };
    await restoredPopup.locator('#toggle').click(); await waitPhase(['done','attention','review','failed']);
    assert.equal(job.phase,'done',JSON.stringify(events.at(-1)));
    if(sourceCapabilities.workerRuntime){assert.deepEqual(events.filter(event=>event.generationPercent!=null),[]);assert.equal(observerPages,0);assert.equal(progressPageReads,0);assert.equal(progressPolls,3);}
    else {assert.deepEqual(events.filter(event=>event.generationPercent!=null).map(event=>event.generationPercent),[37.5]);assert.ok(observerPages>0);assert.ok(progressPageReads>0);}
    speedup.write(directory,'generation-poll.json',{runtime:'chrome',baseline,sourceCapabilities,website:speedup.summarize(websiteRequests,job.id),upstream:{observerPages,progressPageReads,progressPolls},generationPercentEvents:events.filter(value=>value.generationPercent!=null).length,realGeneration:false});
    assert.equal(submits,5); assert.equal(uploads,3);
    await restoredPopup.locator('#toggle').click(); node = null; progressJob = false; nodeFailure = true;
    job = { id: 'cv_bridge-failure', attempt: 1, title: 'Failure diagnostic fixture', model: 'seedance-2.0-fast', prompt: 'fixture only', params: { mode: 'text', durationSec: 5, aspectRatio: '16:9' }, phase: 'preparing' };
    await restoredPopup.locator('#toggle').click(); await waitPhase(['failed','attention','review']);
    assert.equal(job.phase, 'failed');
    assert.deepEqual(job.failureEvent.diagnostic, { stage: 'generation_poll', assetStatus: 3, taskCode: 212 });
    const savedFailure = await context.serviceWorkers()[0].evaluate(async () => (await chrome.storage.local.get('diagnostic:cv_bridge-failure:1'))['diagnostic:cv_bridge-failure:1']);
    assert.deepEqual(savedFailure.diagnostic, job.failureEvent.diagnostic);
    assert.equal(submits, 6);
    await restoredPopup.locator('#toggle').click();node=null;nodeFailure=false;sdkRecoverable=true;
    job={id:'cv_bridge-upload-continue',attempt:1,title:'Original SDK upload continuation',model:'seedance-2.0-fast',prompt:'video {{ref 1}} image {{ref 2}}',params:{mode:'omni',durationSec:15,aspectRatio:'16:9'},references:referenceFixtures.map(value=>clone(value.reference)),phase:'preparing'};
    const readsBefore=referenceReads.length;
    await restoredPopup.locator('#toggle').click();await waitPhase(['review','attention','failed']);
    const originalWorkspace=job.checkpoint.workspaceId;
    assert.equal(job.phase,'review',JSON.stringify(events.at(-1)));assert.equal(job.checkpoint.references.length,2);assert.ok(job.checkpoint.references.every(value=>value.phase==='intent'));
    const diagnostic=events.at(-1).diagnostic;assert.equal(diagnostic.stage,'reference_upload');assert.equal(diagnostic.uploadState,'sdk_error');assert.equal(diagnostic.uploadCode,4000);assert.equal(diagnostic.httpStatus,503);assert.equal(diagnostic.uploadStage,'prepare');assert.equal(diagnostic.uploadFirst.code,4000);assert.ok(diagnostic.uploadHistory.length<=8);assert.ok(!JSON.stringify(diagnostic).includes('private'));
    await restoredPopup.locator('#toggle').click();job.phase='preparing';job.referenceRecovery=1;
    await restoredPopup.locator('#toggle').click();await waitPhase(['done','review','attention','failed']);assert.equal(job.checkpoint.workspaceId,originalWorkspace);
    assert.equal(job.phase,'done',JSON.stringify(events.at(-1)));assert.equal(referenceReads.length-readsBefore,2);
    assert.equal(resumes,2);assert.equal(nativeUploads.length,5);assert.equal(submits,7);
    const uploadAudit=await context.serviceWorkers()[0].evaluate(async()=> (await chrome.storage.local.get('upload-diagnostic:cv_bridge-upload-continue:1'))['upload-diagnostic:cv_bridge-upload-continue:1']);assert.equal(uploadAudit.diagnostic.uploadFirst.code,4000);assert.equal(uploadAudit.diagnostic.uploadState,'upload_completed');assert.ok(uploadAudit.diagnostic.uploadHistory.some(item=>item.state==='resume_started'));assert.ok(!JSON.stringify(uploadAudit).includes('private fixture'));
    await restoredPopup.screenshot({path:path.join(directory,'upload-continued.png')});
    speedup.write(directory,'website-requests.json',websiteRequests);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed: true, checks: ['actual MV3 popup pairing','MAIN request envelope and fixed rejection metadata','single submission','offscreen binary upload hash','checkpoint before write','website token absent from popup view','cached media upload without remote session or remote requests','browser restart preserves unknown submission without another write','actual PNG/MP4 decode through native SDK module fixture','video-first references retain indices with Fast15s16:9','authenticated reference read, intent and permit precede upload and registration','reference hash mismatch prevents SDK upload and submission','unknown SDK result retains original intent and prevents reupload','website token absent from all Doubao requests',sourceCapabilities.workerRuntime?'original-node read polling completes without observer or percentage events':'original native overlay percentage reaches worker API without resubmission', 'first terminal event includes failure code with strict server guards', 'safe local failure record survives task cleanup', ...(mediaFile ? ['actual browser video metadata'] : [])], screenshot: path.join(directory, 'popup.png'), realGeneration: false, protocolFixture: true, mediaSource, mediaBytes: movie.length, mediaSha256: mediaHash, mediaMetadata, uploadedHashes, referenceReads, nativeUploads, registrations }));
  } catch (error) {
    speedup.write(directory,'failure.json',{error:error.stack,sourceCapabilities,websiteRequests,events});
    console.error(JSON.stringify({directory}));
    console.error(JSON.stringify({ routes: routed, pages: context ? await Promise.all(context.pages().map(async page => ({ url: page.url(), resources: await page.evaluate(() => performance.getEntriesByType('resource').map(value => value.name)).catch(() => []) }))) : [] }));
    throw error;
  } finally { if (context) await context.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
