'use strict';
// Full Electron GUI -> Node worker API -> sandboxed MAIN page -> validated
// media -> binary upload. HTTPS is intercepted inside an isolated session.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const root = path.resolve(__dirname, '../../..');
const sourceArgIndex=process.argv.indexOf('--source-root'),sourceRoot=sourceArgIndex>=0?path.resolve(process.argv[sourceArgIndex+1]):root;
const fullReferences=process.argv.includes('--all-references'),baseline=sourceRoot!==root;
const cacheOnly=process.argv.includes('--reference-cache-only');
const protocol = require(path.join(root, 'packages/canvas-protocol/core.js'));
const { _electron } = require(require.resolve('playwright', { paths: [path.join(root, 'services/doubao-host')] }));
const referenceFixture = require(path.join(root, 'packages/canvas-protocol/tests/reference-browser-fixture.cjs'));
const speedup = require('./canvas-speedup-fixture.cjs');
const sourceCapabilities = speedup.capabilities(sourceRoot, 'electron');
async function main() {
  const arg = process.argv.indexOf('--electron');
  const executablePath = arg >= 0 ? process.argv[arg + 1] : require('electron');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mojian-desktop-browser-'));
  const mediaArg = process.argv.indexOf('--media-file'), sourceArg = process.argv.indexOf('--media-source');
  const mediaFile = mediaArg >= 0 ? process.argv[mediaArg + 1] : null;
  if (mediaArg >= 0 && (!mediaFile || mediaFile.startsWith('--'))) throw Error('media_file_required');
  const mediaSource = sourceArg >= 0 ? process.argv[sourceArg + 1] : mediaFile ? 'provided-video-artifact' : 'synthetic-fixture';
  if (!['synthetic-fixture','provided-video-artifact','real-generated-artifact'].includes(mediaSource) || !mediaFile && mediaSource !== 'synthetic-fixture') throw Error('invalid_media_source');
  if (mediaFile) { const info = await fs.stat(mediaFile); assert.ok(info.isFile() && info.size >= 12 && info.size <= protocol.MEDIA_LIMIT, 'media_file_size'); }
  const movie = mediaFile ? await fs.readFile(mediaFile) : Buffer.from('0000ftypisom00000000000000000000');
  const mediaFormat = protocol.validateMediaBytes(movie), mediaHash = createHash('sha256').update(movie).digest('hex');
  const fixtureMedia = path.join(directory, 'fixture-media' + mediaFormat.extension); await fs.writeFile(fixtureMedia, movie);
  const referenceFixtures = await referenceFixture.references({jpeg:process.argv.includes('--jpeg-reference'),full:fullReferences});
  const readTimes=[];
  const events = [], permits = new Set(), permitTimes = [], referenceReads = [], uploadedHashes = [], websiteRequests = []; let job, uploads = 0, rejectUpload = false, mediaMetadata = null;
  const server = http.createServer(async (request, response) => {
    const measurement = speedup.track(websiteRequests, request, response, job);
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const bytes = Buffer.concat(chunks); let body; try { body = JSON.parse(bytes); } catch {}
    let result = null;
    // 0.1.16 起开始/停止领取先向网站核对连接状态；隔离夹具始终返回本连接为 active。
    if (request.url.includes('/api/canvas-video/connection')) result = { deviceId:'electron-device', state:'active', pendingJobs:[], unsettledJobCount:0, canForget:false };
    else if (request.url.endsWith('/pair')) { assert.equal(body.runtime, 'electron'); result = { token: 'cv.electron-fixture', deviceId: 'electron-device' }; }
    else {
      assert.equal(request.headers.authorization, 'Bearer cv.electron-fixture');
      if (request.url.endsWith('/claim-next') || job?.references?.length && (request.url.endsWith('/result') || request.method === 'GET' && request.url.includes('/jobs/') && !request.url.includes('/references/'))) {
        assert.equal(request.headers['x-canvas-references-version'], '1', 'reference capability required for claim, job read and result upload');
        assert.equal(request.headers['x-canvas-client-version'], require(path.join(sourceRoot,'clients/desktop-canvas-helper/package.json')).version);
      }
      if (request.url.endsWith('/claim-next')) {
        if (job) job.sessionId = body.sessionId;
        const available = job && !body.active.includes(job.id) && !['done','attention','review','failed'].includes(job.phase);
        result = { job: available ? structuredClone(job) : null, session: { id:body.sessionId,attempts:0,retired:false } };
      }
      else if (request.url.includes('/references/')) {
        assert.equal(request.headers['x-canvas-job-attempt'], '1');
        const fixture = referenceFixtures.find(value => request.url.endsWith('/' + value.reference.assetId)); assert.ok(fixture);
        referenceReads.push(fixture.reference.assetId);const timing={index:fixture.reference.referenceIndex,started:Date.now()};readTimes.push(timing);if(fullReferences)await new Promise(resolve=>setTimeout(resolve,35+(timing.index%4)*10));timing.completedAt=Date.now(); response.writeHead(200, { 'content-type': fixture.reference.mime, 'content-length': fixture.bytes.length }); response.end(fixture.bytes); return;
      }
      else if (request.url.endsWith('/permit')) { const key = job.id + ':' + body.stage; result = { allowed: !permits.has(key) }; permits.add(key); permitTimes.push({ key, at: Date.now() }); }
      else if (request.url.endsWith('/events')) {
        measurement.eventPhase = body.phase;
        if (job.phase === 'failed' && !isDeepStrictEqual(body, job.failureEvent)) { response.writeHead(400, { 'content-type': 'application/json' }); response.end(JSON.stringify({ code: 60047 })); return; }
        if (body.phase === 'failed' && job.phase !== 'failed') { assert.equal(body.reason, 'generation_failed'); assert.ok(body.diagnostic); job.failureEvent = structuredClone(body); }
        events.push({ ...structuredClone(body), observedAt: Date.now(), jobId: job.id }); job.phase = body.phase; if (body.checkpoint) job.checkpoint = structuredClone(body.checkpoint);
        if (body.generationPercent != null) { assert.equal(sourceCapabilities.workerRuntime, false, 'new client must not upload observer progress'); assert.equal(body.generationPercent, 37.5); assert.equal(job.id, 'cv_electron-progress'); await application.evaluate(() => { globalThis.__canvasFixture.node.asset.status = 2; }); }
      }
      else if (request.url.endsWith('/result')) {
        assert.equal(protocol.validateMediaBytes(bytes).mime, mediaFormat.mime); assert.equal(request.headers['x-canvas-job-attempt'], '1');
        const uploadedHash = createHash('sha256').update(bytes).digest('hex');
        assert.equal(bytes.length, movie.length); assert.equal(uploadedHash, mediaHash);
        if (rejectUpload) { response.writeHead(503, { 'content-type': 'application/json' }); response.end(JSON.stringify({ code: 999 })); return; }
        uploads++; uploadedHashes.push(uploadedHash); job.phase = 'done';
      }
      else if (request.url.includes('/jobs/')) result = { ...structuredClone(job),reclaimable:['done','failed'].includes(job.phase) };
    }
    response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ code: 0, data: result }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let application;
  try {
    application = await _electron.launch({ executablePath, args: [path.join(sourceRoot, 'clients/desktop-canvas-helper'), '--single-session', '--data-dir=' + path.join(directory, 'data')], timeout: 30000 });
    await application.evaluate(({ session }, input) => {
      const fixture = globalThis.__canvasFixture = { creates: 0, submits: 0, node: null, blockRemote: false, blockedCalls: 0, media: process.getBuiltinModule('fs').readFileSync(input.mediaFile), mime: input.mime, nativeUploads: [], registrations: [], referenceJob: false, activeUploads:0, peakUploads:0, observerPages:0, progressPageReads:0, progressPolls:0, docGets:0 };
      session.fromPartition('persist:canvas-protocol-v1').protocol.handle('https', async request => {
        if (fixture.blockRemote) { fixture.blockedCalls++; return new Response('session unavailable', { status: 403 }); }
        const url = new URL(request.url), packet = data => new Response(JSON.stringify({ code: 0, data }), { headers: { 'content-type': 'application/json' } });
        if (url.origin === 'https://media.doubaocdn.com') return new Response(fixture.media, { headers: { 'content-type': fixture.mime, 'content-length': String(fixture.media.length) } });
        if (url.origin !== 'https://www.doubao.com') return new Response('blocked', { status: 403 });
        if (request.headers.has('authorization')) throw Error('Website token reached Doubao');
        if (/^\/chat(?:\/conversation-1)?\/?$/.test(url.pathname)) { if(url.pathname.includes('conversation-1'))fixture.observerPages++; return new Response('<!doctype html><meta charset="utf-8"><title>Isolated Electron fixture</title><body><script>' + input.script + ';window.__fixtureSdkMode=' + JSON.stringify(fixture.sdkUnknown ? 'unknown' : fixture.sdkRecoverable ? 'recoverable' : 'normal') + ';fetch("/samantha/environment?aid=fixture&device_id=isolated-electron")</script>', { headers: { 'content-type': 'text/html' } }); }
        if (url.pathname === '/fixture/progress-state') { fixture.progressPageReads++; return new Response(JSON.stringify({ node: fixture.node, percent: 37.5 }), { headers: { 'content-type': 'application/json' } }); }
        if (url.pathname.startsWith('/samantha/')) return packet({});
        if (url.pathname === '/fixture/native-resume') { fixture.resumes=(fixture.resumes||0)+1; return new Response('{}'); }
        if (url.pathname === '/fixture/native-upload') {
          const bytes = Buffer.from(await request.arrayBuffer());
          const index=Number(url.searchParams.get('index')),value={kind:url.searchParams.get('kind'),sha256:process.getBuiltinModule('crypto').createHash('sha256').update(bytes).digest('hex'),size:bytes.length,at:Date.now(),index,invocation:Number(url.searchParams.get('invocation'))};fixture.nativeUploads.push(value);fixture.peakUploads=Math.max(fixture.peakUploads,++fixture.activeUploads);if(input.fullReferences)await new Promise(resolve=>setTimeout(resolve,900+(10-index)*30));else if(fixture.sdkRecoverable)await new Promise(resolve=>setTimeout(resolve,80));value.completedAt=Date.now();fixture.activeUploads--;
          return packet({});
        }
        const body = await request.json();
        if (url.pathname === '/alice/resource/register') {
          const resource = body.resource_list[0]; fixture.registrations.push({ resource, at: Date.now() });
          return packet({ [resource.uri]: { resource_id: 'resource-' + fixture.registrations.length } });
        }
        if (url.pathname.endsWith('/doc/create')) { fixture.creates++; return packet({ conversation_id: 'conversation-1', snapshot: { canvas_workspace_id: 'workspace-1' } }); }
        if (url.pathname.endsWith('/doc/get')) {
          fixture.docGets++;
          if(fixture.progressJob&&fixture.node?.asset?.status===1){
            if(body.req.conversation_id!=='conversation-1'||body.req.canvas_workspace_id!=='workspace-1'||JSON.stringify(body.req.item_ids)!==JSON.stringify([fixture.node.id]))throw Error('progress poll changed original node identity');
            fixture.progressPolls++;if(input.workerRuntime&&fixture.progressPolls===3)fixture.node.asset.status=2;
          }
          return packet({ snapshot: { canvas_workspace_id: 'workspace-1', version: '3', doc: { items: fixture.node ? { [fixture.node.id]: fixture.node } : {} } }, idgen_session: 'Abc1234567' });
        }
        if (url.pathname.endsWith('/doc/actions')) { fixture.node = body.req.actions[0].target_item; return packet({ is_success: true, results: [{ result_code: 0, result_item: fixture.node }] }); }
        if (url.pathname.endsWith('/tool/exec')) {
          if(input.fullReferences){const operation=body.req.execute_request.operation;const values=operation.attachments.map((value,index)=>index===0?value.video.vid:value.image.uri);if(JSON.stringify(values)!==JSON.stringify(['vfixturevideo',...Array.from({length:10},(_,index)=>'tos-fixture/reference-'+(index+1)+'.png')]))throw Error('reference attachment identity changed');if(JSON.stringify(operation.attachments.map(value=>value.prompt_placeholder))!==JSON.stringify(Array.from({length:11},(_,index)=>'{{ref:'+(index+1)+'}}')))throw Error('reference placeholder order changed');}
          if (fixture.referenceJob) {
            const operation = body.req.execute_request.operation;
            if (operation.use_model !== 'seedance_v2.0' || operation.video_param.duration !== 15 || operation.video_param.ratio !== '16:9' || operation.prompt !== 'video {{ref:1}} image {{ref:2}}' || JSON.stringify(operation.attachments.map(value => value.attachment_type)) !== '[2,1]' || JSON.stringify(operation.attachments.map(value => value.prompt_placeholder)) !== '["{{ref:1}}","{{ref:2}}"]') throw Error('Reference operation changed');
          }
          fixture.submits++; fixture.node.asset = { status: 2, gen_task_info: { extras: { canvas_id: 'canvas-1', canvas_sub_id: 'sub-1' } }, video_info: { video_model: JSON.stringify({ video_list: { main: { main_url: Buffer.from('https://media.doubaocdn.com/result.mp4?lr=unwatermarked').toString('base64') } } }) } };
          if (fixture.nodeFailure) { fixture.node.asset.status = 3; fixture.node.asset.gen_task_info.code = 212; }
          if (fixture.progressJob) fixture.node.asset.status = 1;
          return packet({ canvas_workspace_id: 'workspace-1', binding_item: fixture.node, task_snapshot: { request_id: body.req.execute_request.request_id } });
        }
        return new Response('blocked', { status: 403 });
      });
    }, { mediaFile: fixtureMedia, mime: mediaFormat.mime, fullReferences, workerRuntime: sourceCapabilities.workerRuntime,script: referenceFixture.pageScript(fullReferences?referenceFixtures.map(value=>value.reference):undefined) + referenceFixture.progressScript() });
    if (mediaFile) {
      mediaMetadata = await application.evaluate(async ({ BrowserWindow, session }) => {
        const player = new BrowserWindow({ show: false, webPreferences: { session: session.fromPartition('persist:canvas-protocol-v1'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
        try {
          await player.loadURL('data:text/html,<title>Isolated media metadata</title>');
          return await player.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const video=document.createElement('video');const timer=setTimeout(()=>reject(Error('media_metadata_timeout')),15000);video.onloadedmetadata=()=>{clearTimeout(timer);resolve({width:video.videoWidth,height:video.videoHeight,duration:video.duration})};video.onerror=()=>{clearTimeout(timer);reject(Error('media_metadata_failed'))};video.preload='metadata';video.src='https://media.doubaocdn.com/result.mp4?lr=unwatermarked';document.body.append(video);})`);
        } finally { player.destroy(); }
      });
      assert.ok(Number.isInteger(mediaMetadata.width) && mediaMetadata.width > 0 && Number.isInteger(mediaMetadata.height) && mediaMetadata.height > 0 && Number.isFinite(mediaMetadata.duration) && mediaMetadata.duration > 0, 'valid browser video metadata');
    }
    const window = await application.firstWindow();
    const screenshot = options => window.screenshot({ ...options, mask: [window.locator('#chrome-connection-code'), window.locator('#code')] });
    assert.equal(await window.title(), '画布协议辅助程序');
    assert.equal(await window.evaluate(() => typeof require), 'undefined');
    await window.locator('#code').fill(JSON.stringify({ site: 'http://127.0.0.1:' + server.address().port, code: 'electron-code' }));
    await window.locator('#pair').click();
    await window.waitForFunction(() => document.getElementById('badge').textContent === '正在领取');
    const waitPhase = async wanted => { const start = Date.now(); while (!wanted.includes(job.phase)) { if (Date.now() - start > 45000) throw Error('Reference fixture timeout: ' + job.phase + ' ' + JSON.stringify(events.at(-1))); await new Promise(resolve => setTimeout(resolve, 100)); } };
    if(cacheOnly){
      const errors=[];window.on('pageerror',error=>errors.push(error.name));window.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
      assert.match(window.url(),/^file:/);assert.equal(await window.title(),'画布协议辅助程序');
      assert.equal(await window.locator('h1').textContent(),'画布协议辅助程序');
      assert.equal(await window.locator('vite-error-overlay, nextjs-portal').count(),0);
      await application.evaluate(()=>Object.assign(globalThis.__canvasFixture,{node:null,referenceJob:true}));
      job={id:'cv_electron_cache_usage',attempt:1,title:'隔离缓存用量刷新',model:'seedance-2.0-fast',prompt:'video {{ref 1}} image {{ref 2}}',params:{mode:'omni',durationSec:15,aspectRatio:'16:9'},references:referenceFixtures.map(value=>structuredClone(value.reference)),phase:'preparing'};
      await waitPhase(['done','attention','review','failed']);assert.equal(job.phase,'done',JSON.stringify(events.at(-1)));
      // No cache-setting click or refresh IPC: the actual executor download must update the existing panel.
      await window.waitForFunction(count=>document.getElementById('cache-usage').textContent.includes(`· ${count} 个文件`),referenceFixtures.length,{timeout:8000});
      const usage=await window.locator('#cache-usage').textContent();
      const cached=await window.evaluate(()=>window.canvasHelper.state());
      assert.equal(cached.referenceCache.usedBytes,referenceFixtures.reduce((sum,value)=>sum+value.bytes.length,0));
      const rows=(await fs.readdir(path.join(directory,'data/reference-cache-v1'),{recursive:true})).filter(name=>name.endsWith('.bin'));
      assert.equal(rows.length,referenceFixtures.length);assert.equal(referenceReads.length,referenceFixtures.length);
      assert.ok(job.checkpoint.references.every(value=>value.phase==='registered'));
      const counters=await application.evaluate(()=>({uploads:globalThis.__canvasFixture.nativeUploads.length,submits:globalThis.__canvasFixture.submits}));
      assert.deepEqual(counters,{uploads:referenceFixtures.length,submits:1});
      await window.setViewportSize({width:1040,height:850});await window.locator('#reference-cache-panel').scrollIntoViewIfNeeded();
      const desktopScreenshot=path.join(directory,'cache-usage-automatic-1040.png');await window.locator('#reference-cache-panel').screenshot({path:desktopScreenshot});
      await window.locator('#cache-clear').click();await window.waitForFunction(()=>/0\.0 MB .* 0 个文件/.test(document.getElementById('cache-usage').textContent));
      const cleared=(await fs.readdir(path.join(directory,'data/reference-cache-v1'),{recursive:true})).filter(name=>name.endsWith('.bin'));assert.equal(cleared.length,0);
      await window.setViewportSize({width:440,height:900});await window.locator('#reference-cache-panel').scrollIntoViewIfNeeded();
      assert.equal(await window.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
      const narrowScreenshot=path.join(directory,'cache-usage-cleared-440.png');await window.locator('#reference-cache-panel').screenshot({path:narrowScreenshot});
      assert.deepEqual(errors,[]);
      console.log(JSON.stringify({passed:true,cacheOnly:true,usage,checks:['actual executor cache writes update the panel without settings clicks','clear updates usage and removes cache files','registered original references and one fixture submission','page identity, nonblank, no overlay or console errors','1040 desktop and 440 narrow screenshots'],screenshots:[desktopScreenshot,narrowScreenshot],realUpload:false,realGeneration:false,productionBusinessRequests:0,directory}));return;
    }
    if(fullReferences){
      job={id:'cv_electron_all_references',attempt:1,title:'隔离 10 图加 1 视频',model:'seedance-2.0-fast',prompt:referenceFixtures.map((_,i)=>'{{ref:'+(i+1)+'}}').join(' '),params:{mode:'omni',durationSec:15,aspectRatio:'16:9'},references:referenceFixtures.map(value=>structuredClone(value.reference)),phase:'preparing'};
      await waitPhase(['done','attention','review','failed']);assert.equal(job.phase,'done',JSON.stringify(events.at(-1)));
      const counters=await application.evaluate(()=>({nativeUploads:globalThis.__canvasFixture.nativeUploads,registrations:globalThis.__canvasFixture.registrations,peakUploads:globalThis.__canvasFixture.peakUploads,upstream:{observerPages:globalThis.__canvasFixture.observerPages,progressPageReads:globalThis.__canvasFixture.progressPageReads,docGets:globalThis.__canvasFixture.docGets}}));
      const report=speedup.referenceReport({root,sourceRoot,sourceCapabilities,runtime:'electron',fixtures:referenceFixtures,job,reads:referenceReads,readTimes,events:events.filter(value=>value.jobId===job.id),permits,directory,requests:websiteRequests,...counters});
      speedup.write(directory,'website-requests.json',websiteRequests);
      await fs.writeFile(path.join(directory,'reference-concurrency.json'),JSON.stringify(report,null,2));await screenshot({path:path.join(directory,'reference-concurrency.png')});console.log(JSON.stringify(report));return;
    }
    let referenceCounters;
    const focusedRecovery=process.argv.includes('--upload-recovery-only');
    if(!focusedRecovery){
    job = { id: 'cv_electron-fixture', attempt: 1, title: '离线 Electron 全链路', model: 'seedance-2.0-fast', prompt: 'fixture only', params: { mode: 'text', durationSec: 5, aspectRatio: '16:9' }, phase: 'preparing' };
    await new Promise((resolve, reject) => { const start = Date.now(); const timer = setInterval(() => { if (job.phase === 'done') { clearInterval(timer); resolve(); } else if (['attention','review','failed'].includes(job.phase) || Date.now() - start > 45000) { clearInterval(timer); reject(Error('Electron fixture failed: ' + JSON.stringify(events.at(-1)))); } }, 100); });
    const counters = await application.evaluate(() => ({ creates: globalThis.__canvasFixture.creates, submits: globalThis.__canvasFixture.submits }));
    assert.deepEqual(counters, { creates: 1, submits: 1 }); assert.equal(uploads, 1);
    assert.equal(events.find(event => event.phase === 'submitting').checkpoint.stage, 'exec_intent');
    assert.equal(JSON.stringify(await window.evaluate(() => window.canvasHelper.state())).includes('cv.electron-fixture'), false);
    await window.waitForFunction(() => document.getElementById('message').textContent.includes('成片已保存'));
    await screenshot({ path: path.join(directory, 'desktop.png') });
    await window.locator('#toggle').click(); await new Promise(resolve => setTimeout(resolve, 200));
    rejectUpload = true;
    job = { ...job, id: 'cv_electron-cache', phase: 'preparing', checkpoint: undefined };
    await application.evaluate(() => { globalThis.__canvasFixture.node = null; });
    await window.locator('#toggle').click();
    await new Promise((resolve, reject) => { const start = Date.now(); const timer = setInterval(() => { if (job.phase === 'attention') { clearInterval(timer); resolve(); } else if (Date.now() - start > 30000) { clearInterval(timer); reject(Error('Upload failure fixture did not pause')); } }, 100); });
    assert.equal(job.checkpoint.stage, 'received');
    await application.evaluate(() => { globalThis.__canvasFixture.blockRemote = true; });
    rejectUpload = false; job.phase = 'generating';
    await new Promise((resolve, reject) => { const start = Date.now(); const timer = setInterval(() => { if (job.phase === 'done') { clearInterval(timer); resolve(); } else if (Date.now() - start > 15000) { clearInterval(timer); reject(Error('Cached media did not recover without session')); } }, 100); });
    const recovered = await application.evaluate(() => ({ creates: globalThis.__canvasFixture.creates, submits: globalThis.__canvasFixture.submits, blockedCalls: globalThis.__canvasFixture.blockedCalls }));
    assert.deepEqual(recovered, { creates: 2, submits: 2, blockedCalls: 0 }); assert.equal(uploads, 2);
    assert.deepEqual(uploadedHashes, [mediaHash, mediaHash]);
    await window.locator('#toggle').click(); await application.evaluate(() => { Object.assign(globalThis.__canvasFixture, { blockRemote: false, node: null, referenceJob: true }); });
    job = { id: 'cv_electron-reference', attempt: 1, title: 'Local PNG and MP4', model: 'seedance-2.0-fast', prompt: 'video {{ref 1}} image {{ref 2}}', params: { mode: 'omni', durationSec: 15, aspectRatio: '16:9' }, references: referenceFixtures.map(value => structuredClone(value.reference)), phase: 'preparing' };
    await window.locator('#toggle').click(); await waitPhase(['done','attention','review','failed']); assert.equal(job.phase, 'done', JSON.stringify(events.at(-1)));
    referenceCounters = await application.evaluate(() => { const value = globalThis.__canvasFixture; return { submits: value.submits, nativeUploads: value.nativeUploads, registrations: value.registrations }; });
    assert.equal(referenceCounters.submits, 3); assert.equal(uploads, 3);
    assert.deepEqual(referenceCounters.nativeUploads.map(value => value.kind), ['video','image']);
    assert.deepEqual(referenceCounters.nativeUploads.map(value => value.sha256), referenceFixtures.map(value => value.reference.sha256));
    assert.deepEqual(referenceCounters.registrations.map(value => value.resource.resource_type), [4,2]);
    for (const [index, ref] of job.references.entries()) {
      const upload = referenceCounters.nativeUploads[index], register = referenceCounters.registrations[index];
      for (const [stage, actionAt, phase] of [['reference:',upload.at,'intent'],['register:',register.at,'register_intent']]) {
        assert.ok(permitTimes.some(value => value.key === job.id + ':' + stage + ref.assetId && value.at <= actionAt), JSON.stringify({ expected: job.id + ':' + stage + ref.assetId, actionAt, permitTimes }));
        assert.ok(events.some(value => value.jobId === job.id && value.observedAt <= actionAt && value.checkpoint?.references?.[index]?.phase === phase));
      }
    }
    await window.locator('#toggle').click(); await application.evaluate(() => { globalThis.__canvasFixture.node = null; });
    job = { ...job, id: 'cv_electron-reference-hash', prompt: 'video {{ref 1}}', phase: 'preparing', checkpoint: undefined, references: [{ ...referenceFixtures[0].reference, sha256: 'f'.repeat(64) }] };
    await window.locator('#toggle').click(); await waitPhase(['attention','review','failed']); assert.equal(events.at(-1).reason, 'reference_invalid');
    referenceCounters = await application.evaluate(() => ({ submits: globalThis.__canvasFixture.submits, uploads: globalThis.__canvasFixture.nativeUploads.length }));
    assert.deepEqual(referenceCounters, { submits: 3, uploads: 2 });
    await window.locator('#toggle').click();
    await application.evaluate(async ({ BrowserWindow }) => { Object.assign(globalThis.__canvasFixture, { node: null, sdkUnknown: true }); for (const item of BrowserWindow.getAllWindows()) if (item.webContents.getURL().startsWith('https://www.doubao.com/')) await item.webContents.executeJavaScript("window.__fixtureSdkMode='unknown'"); });
    job = { ...job, id: 'cv_electron-reference-unknown', phase: 'preparing', checkpoint: undefined, references: [structuredClone(referenceFixtures[0].reference)] };
    await window.locator('#toggle').click(); await waitPhase(['review','attention','failed']); assert.equal(job.phase, 'review'); assert.equal(job.checkpoint.references[0].phase, 'intent');
    await window.locator('#toggle').click(); job.phase = 'preparing'; await window.locator('#toggle').click(); await waitPhase(['review','attention','failed']);
    referenceCounters = await application.evaluate(() => ({ submits: globalThis.__canvasFixture.submits, uploads: globalThis.__canvasFixture.nativeUploads.length, registrations: globalThis.__canvasFixture.registrations.length }));
    assert.deepEqual(referenceCounters, { submits: 3, uploads: 3, registrations: 2 });
    await window.locator('#toggle').click();
    await application.evaluate(() => { Object.assign(globalThis.__canvasFixture, { node: null, sdkUnknown: false, referenceJob: false, progressJob: true }); });
    job = { id: 'cv_electron-progress', attempt: 1, title: 'Native progress fixture', model: 'seedance-2.0-fast', prompt: 'fixture only', params: { mode: 'text', durationSec: 5, aspectRatio: '16:9' }, phase: 'preparing' };
    await window.locator('#toggle').click(); await waitPhase(['done','attention','review','failed']);
    assert.equal(job.phase,'done',JSON.stringify(events.at(-1)));
    const progressCounters=await application.evaluate(()=>({observerPages:globalThis.__canvasFixture.observerPages,progressPageReads:globalThis.__canvasFixture.progressPageReads,progressPolls:globalThis.__canvasFixture.progressPolls}));
    if(sourceCapabilities.workerRuntime){assert.deepEqual(events.filter(event=>event.generationPercent!=null),[]);assert.equal(progressCounters.observerPages,0);assert.equal(progressCounters.progressPageReads,0);assert.equal(progressCounters.progressPolls,3);}
    else {assert.deepEqual(events.filter(event=>event.generationPercent!=null).map(event=>event.generationPercent),[37.5]);assert.ok(progressCounters.observerPages>0);assert.ok(progressCounters.progressPageReads>0);}
    speedup.write(directory,'generation-poll.json',{runtime:'electron',baseline,sourceCapabilities,website:speedup.summarize(websiteRequests,job.id),upstream:progressCounters,generationPercentEvents:events.filter(value=>value.generationPercent!=null).length,realGeneration:false});
    assert.equal(await application.evaluate(() => globalThis.__canvasFixture.submits),4); assert.equal(uploads,4);
    await window.locator('#toggle').click();
    await application.evaluate(() => { Object.assign(globalThis.__canvasFixture, { node: null, progressJob: false, nodeFailure: true }); });
    job = { id: 'cv_electron-failure', attempt: 1, title: 'Failure diagnostic fixture', model: 'seedance-2.0-fast', prompt: 'fixture only', params: { mode: 'text', durationSec: 5, aspectRatio: '16:9' }, phase: 'preparing' };
    await window.locator('#toggle').click(); await waitPhase(['failed','attention','review']);
    assert.equal(job.phase, 'failed');
    assert.deepEqual(job.failureEvent.diagnostic, { stage: 'generation_poll', assetStatus: 3, taskCode: 212 });
    const savedFailure = JSON.parse(await fs.readFile(path.join(directory, 'data/executor-v1/diagnostics/cv_electron-failure-1.json'), 'utf8'));
    assert.deepEqual(savedFailure.diagnostic, job.failureEvent.diagnostic);
    assert.equal(await application.evaluate(() => globalThis.__canvasFixture.submits), 5);
    }
    await window.locator('#toggle').click();
    await application.evaluate(() => Object.assign(globalThis.__canvasFixture,{node:null,nodeFailure:false,referenceJob:true,sdkRecoverable:true}));
    const beforeRecovery=await application.evaluate(()=>({uploads:globalThis.__canvasFixture.nativeUploads.length,submits:globalThis.__canvasFixture.submits}));
    job={id:'cv_electron-upload-continue',attempt:1,title:'Original SDK upload continuation',model:'seedance-2.0-fast',prompt:'video {{ref 1}} image {{ref 2}}',params:{mode:'omni',durationSec:15,aspectRatio:'16:9'},references:referenceFixtures.map(value=>structuredClone(value.reference)),phase:'preparing'};
    const readsBefore=referenceReads.length;
    await window.locator('#toggle').click();await waitPhase(['review','attention','failed']);
    const originalWorkspace=job.checkpoint.workspaceId;
    assert.equal(job.phase,'review',JSON.stringify(events.at(-1)));assert.equal(job.checkpoint.references.length,2);assert.ok(job.checkpoint.references.every(value=>value.phase==='intent'));
    const diagnostic=events.at(-1).diagnostic;assert.equal(diagnostic.stage,'reference_upload');assert.equal(diagnostic.uploadState,'sdk_error');assert.equal(diagnostic.uploadCode,4000);assert.equal(diagnostic.httpStatus,503);assert.equal(diagnostic.uploadStage,'prepare');assert.equal(diagnostic.uploadFirst.code,4000);assert.ok(diagnostic.uploadHistory.length<=8);assert.ok(!JSON.stringify(diagnostic).includes('private'));
    await window.locator('#toggle').click();job.phase='preparing';job.referenceRecovery=1;
    await window.locator('#toggle').click();await waitPhase(['done','review','attention','failed']);assert.equal(job.checkpoint.workspaceId,originalWorkspace);
    assert.equal(job.phase,'done',JSON.stringify(events.at(-1)));
    // 同内容参考图已由前面的任务下载并写入本机缓存时，本任务不再从网站下载；单独运行本段时缓存为空，各下载一次。
    assert.equal(referenceReads.length-readsBefore,focusedRecovery?2:0,'original bytes are not downloaded twice; cached content is not downloaded again');
    if(!focusedRecovery)assert.equal((await fs.readdir(path.join(directory,'data/reference-cache-v1'),{recursive:true})).filter(name=>name.endsWith('.bin')).length,2,'both references are kept in the local content cache');
    const continued=await application.evaluate(()=>({resumes:globalThis.__canvasFixture.resumes,uploads:globalThis.__canvasFixture.nativeUploads.length,submits:globalThis.__canvasFixture.submits}));
    assert.deepEqual(continued,{resumes:2,uploads:beforeRecovery.uploads+2,submits:beforeRecovery.submits+1});
    const uploadAudit=JSON.parse(await fs.readFile(path.join(directory,'data/executor-v1/upload-diagnostics/'+job.id+'-1.json'),'utf8'));assert.equal(uploadAudit.diagnostic.uploadFirst.code,4000);assert.equal(uploadAudit.diagnostic.uploadState,'upload_completed');assert.ok(uploadAudit.diagnostic.uploadHistory.some(item=>item.state==='resume_started'));assert.ok(!JSON.stringify(uploadAudit).includes('private fixture'));
    assert.ok(events.some(event=>event.jobId===job.id&&event.checkpoint?.references?.[0]?.phase==='registered'));
    await screenshot({path:path.join(directory,'upload-continued.png')});
    speedup.write(directory,'website-requests.json',websiteRequests);
    if(focusedRecovery){console.log(JSON.stringify({passed:true,focusedRecovery:true,checks:['real isolated Electron original SDK resume','first HTTP 503 / code 4000 retained across two reference recoveries','same file bytes uploaded once','one generation fixture submission','independent upload audit after completion'],screenshot:path.join(directory,'upload-continued.png'),realGeneration:false}));return;}
    console.log(JSON.stringify({ passed: true, checks: ['Electron sandboxed GUI pairing','independent session HTTPS protocol fixture','checkpoint before submit','Node worker auth and attempt','media byte validation and binary upload hash','website token absent from renderer','cached result upload recovers with remote session unavailable and zero remote requests','actual PNG/MP4 decode through native SDK module fixture','video-first references retain indices with Fast15s16:9','authenticated reference read, intent and permit precede upload and registration','reference hash mismatch prevents SDK upload and submission','unknown SDK result preserves intent and prevents reupload','website token absent from Doubao HTTP requests',sourceCapabilities.workerRuntime?'original-node read polling completes without observer or percentage events':'original native overlay percentage reaches worker API without resubmission', 'first terminal event includes failure code with strict server guards', 'safe local failure record survives task cleanup', ...(mediaFile ? ['actual browser video metadata'] : [])], screenshot: path.join(directory, 'desktop.png'), realGeneration: false, protocolFixture: true, mediaSource, mediaBytes: movie.length, mediaSha256: mediaHash, mediaMetadata, uploadedHashes, referenceReads, referenceCounters }));
  } catch (error) {
    speedup.write(directory,'failure.json',{error:error.stack,sourceCapabilities,websiteRequests,events});
    if (application && !sourceCapabilities.workerRuntime) console.error(await application.evaluate(async ({ BrowserWindow }, input) => Promise.all(BrowserWindow.getAllWindows().filter(window=>window.webContents.getURL().startsWith('https://www.doubao.com/')).map(async window=>({ path:new URL(window.webContents.getURL()).pathname, probe:await window.webContents.executeJavaScript(`(${input.source})('probe',${JSON.stringify(input.args)})`).catch(()=>null), read:await window.webContents.executeJavaScript(`(${input.source})('read',${JSON.stringify(input.args)})`).catch(()=>null) }))), { source:require('../../../packages/canvas-protocol/progress.js').pageProgress.toString(),args:{id:job?.id,attempt:job?.attempt,checkpoint:job?.checkpoint} }).catch(()=>null));
    console.error(JSON.stringify({directory}));
    throw error;
  } finally { if (application) await application.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
