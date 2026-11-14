'use strict';
// Opt-in acceptance against real Doubao and an explicitly isolated loopback
// workflow site. No MAIN/API mocks, cookie imports, identity rotation or retry.
// Without --generate this script only reads prerequisites / an existing run.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const { chromium } = require(require.resolve('playwright', { paths: [path.join(root, 'services/doubao-host')] }));
const protocol = require('../../../packages/canvas-protocol/core.js');
const { writeJson } = require('../app/storage.cjs');
const TOOL = 'mojian-guest-chrome-live-v1';
const ENDPOINTS = ['/creativity/canvas_workspace/doc/create', '/creativity/canvas_workspace/doc/get', '/creativity/canvas_workspace/doc/actions', '/creativity/canvas_workspace/tool/exec', '/alice/resource/register'];
const MEDIA_DOMAINS = ['doubao.com', 'doubaocdn.com', 'byteimg.com', 'ibyteimg.com', 'bytecdn.cn', 'bytecdn.com', 'douyinvod.com', 'byteoversea.com', 'ibytedtos.com', 'volcvideo.com', 'bytedance.com'];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
function args(values) {
  const options = { generate: false };
  for (let i = 0; i < values.length; i++) {
    if (values[i] === '--generate') { options.generate = true; continue; }
    if (values[i] === '--reference-run') { options.referenceRun = true; continue; }
    if (!['--site-ready', '--profile-evidence'].includes(values[i]) || !values[i + 1] || values[i + 1].startsWith('--')) throw Error('arguments_invalid');
    options[values[i] === '--site-ready' ? 'siteReady' : 'profileEvidence'] = path.resolve(values[++i]);
  }
  if (!options.siteReady || !options.profileEvidence) throw Error('arguments_invalid');
  return options;
}
function cookieEvidence(cookies) {
  const names = [...new Set(cookies.map(value => value.name))].sort();
  return { count: cookies.length, names, authCookieNames: names.filter(name => /^(sessionid(?:_ss)?|sid_tt|sid_guard|uid_tt(?:_ss)?|passport_auth_status(?:_ss)?)$/.test(name)) };
}
function diagnostic(value) {
  const result = {};
  if (Number.isSafeInteger(value?.httpStatus) && value.httpStatus >= 100 && value.httpStatus <= 599) result.httpStatus = value.httpStatus;
  if (Number.isSafeInteger(value?.businessCode)) result.businessCode = value.businessCode;
  return Object.keys(result).length ? result : undefined;
}
async function api(base, endpoint, method = 'GET', body) {
  let response;
  try { response = await fetch(base + endpoint, { method, body: body == null ? undefined : JSON.stringify(body), headers: body == null ? {} : { 'Content-Type': 'application/json' }, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000) }); }
  catch { throw Error('site_transport_unavailable'); }
  let packet; try { packet = await response.json(); } catch { throw Error('site_response_invalid'); }
  if (!response.ok || packet.code !== 0) throw Object.assign(Error('site_request_rejected'), { diagnostic: diagnostic({ httpStatus: response.status, businessCode: packet.code }) });
  return packet.data;
}
async function localAsset(site, id, output) {
  if (!safeId(id)) throw Error('asset_identity_invalid');
  const identity = await api(site.url, '/api/assets/' + id + '/identity');
  const response = await fetch(site.url + '/api/assets/' + id + '/raw', { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(120000) });
  if (!response.ok || Number(response.headers.get('content-length') || 0) > protocol.MEDIA_LIMIT) throw Error('asset_read_failed');
  const parts = []; let size = 0;
  for await (const part of response.body) { size += part.length; if (size > protocol.MEDIA_LIMIT) throw Error('asset_size_invalid'); parts.push(Buffer.from(part)); }
  const bytes = Buffer.concat(parts), format = protocol.validateMediaBytes(bytes), sha256 = digest(bytes);
  if (identity.sha256 !== sha256 || Number(identity.size) !== bytes.length) throw Error('asset_hash_mismatch');
  const file = path.join(output, 'result' + format.extension);
  try { const previous = await fs.readFile(file); if (digest(previous) !== sha256) throw Error('asset_file_conflict'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600 }); }
  return { assetId: id, mime: format.mime, bytes: bytes.length, sha256, file };
}
async function observe(site, intent, report, save) {
  let runId = intent.runId;
  if (!runId) {
    const detail = await api(site.url, '/api/workflows/' + site.wfId);
    const candidate = detail.lastRun, state = candidate?.states?.[site.nodeId];
    if (candidate?.id !== intent.previousRunId && safeId(candidate?.id) && state?.videoSnapshot?.model === intent.modelRef && Date.parse(candidate.startedAt) >= Date.parse(intent.createdAt) - 1000) runId = candidate.id;
  }
  if (!safeId(runId)) throw Error('site_submission_unknown');
  report.runId = runId;
  const deadline = Math.min(Date.now() + 18 * 60_000, Date.parse(site.expiresAt) - 15000);
  for (;;) {
    const run = await api(site.url, '/api/workflows/' + site.wfId + '/runs/' + runId), state = run.states?.[site.nodeId];
    report.runStatus = run.status;
    report.phase = /^[a-z_]{1,64}$/.test(state?.videoProgress?.phase || '') ? state.videoProgress.phase : '';
    await save();
    if (run.status === 'done' && state?.status === 'done' && state.outputAssetId) return localAsset(site, state.outputAssetId, report.output);
    if (['failed', 'stopped'].includes(run.status) || ['canvas_attention', 'canvas_review'].includes(report.phase)) throw Error('original_task_requires_attention');
    if (Date.now() >= deadline) throw Error('observation_budget_exhausted');
    await delay(3000);
  }
}
async function verifyCanvas(context, site, output, filename, existingPage, options = {}) {
  const ui = existingPage || await context.newPage();
  await ui.goto(site.uiUrl, { waitUntil: 'domcontentloaded' });
  const player = ui.locator('[data-canvas-video-player]').first();
  await player.waitFor({ state: 'attached', timeout: 25000 });
  // Canvas playback controls are intentionally hidden until pointer hover.
  await player.hover({ timeout: 10000 });
  const play = ui.getByRole('button', { name: '播放视频', exact: true }).first();
  if (await play.count()) await play.click({ timeout: 10000 });
  const frameTimeout = Number.isSafeInteger(options.frameTimeoutMs) && options.frameTimeoutMs >= 100 && options.frameTimeoutMs <= 20000 ? options.frameTimeoutMs : 20000;
  const playback = await ui.locator('[data-canvas-video]').first().evaluate((video, timeout) => new Promise(resolve => {
    let settled = false, timer, interval, frameHandle, frameCallbackObserved = false, frameInfo = {};
    const initialCurrentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const read = () => ({ width: video.videoWidth, height: video.videoHeight, duration: Number.isFinite(video.duration) ? video.duration : null, readyState: video.readyState, currentTime: Number.isFinite(video.currentTime) ? video.currentTime : null, initialCurrentTime, paused: video.paused, ended: video.ended, errorCode: video.error?.code || null, frameDecoded: false, frameEvidence: 'none', ...frameInfo });
    const events = ['loadeddata', 'timeupdate', 'playing', 'canplay', 'error'];
    const finish = (ok, reason, state) => {
      if (settled) return; settled = true;
      clearTimeout(timer); clearInterval(interval);
      for (const name of events) video.removeEventListener(name, check);
      if (frameHandle != null && typeof video.cancelVideoFrameCallback === 'function') video.cancelVideoFrameCallback(frameHandle);
      resolve({ ok, reason, state });
    };
    const check = () => {
      const state = read();
      if (video.error) return finish(false, 'canvas_media_failed', state);
      const ready = state.readyState >= 2 && state.width > 0 && state.height > 0 && Number.isFinite(state.duration) && state.duration > 0;
      const advanced = Number.isFinite(state.currentTime) && state.currentTime > initialCurrentTime + 0.001;
      if (ready && (frameCallbackObserved || advanced)) finish(true, '', { ...state, frameDecoded: true, frameEvidence: frameCallbackObserved ? 'requestVideoFrameCallback' : 'time_advanced' });
    };
    for (const name of events) video.addEventListener(name, check);
    timer = setTimeout(() => finish(false, 'canvas_frame_not_decoded', read()), timeout);
    interval = setInterval(check, 50);
    if (typeof video.requestVideoFrameCallback === 'function') frameHandle = video.requestVideoFrameCallback((_now, info) => {
      frameHandle = null; frameCallbackObserved = true;
      if (Number.isSafeInteger(info?.presentedFrames)) frameInfo.presentedFrames = info.presentedFrames;
      if (Number.isFinite(info?.mediaTime)) frameInfo.mediaTime = info.mediaTime;
      check();
    });
    check();
  }), frameTimeout);
  if (!playback.ok) throw Object.assign(Error(playback.reason), { canvasState: playback.state });
  const metadata = playback.state;
  // A frame callback happens before composition. Let the browser present it
  // before taking the proof screenshot; metadata alone is never sufficient.
  await ui.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await ui.screenshot({ path: path.join(output, filename) });
  return { ui, metadata };
}
async function main(argv = process.argv.slice(2)) {
  const options = args(argv);
  const site = JSON.parse(await fs.readFile(options.siteReady, 'utf8'));
  const evidence = JSON.parse(await fs.readFile(options.profileEvidence, 'utf8'));
  const origin = new URL(site.url);
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || site.owner !== 99871 || site.automaticRemoteRequests !== false || !safeId(site.wfId) || !safeId(site.nodeId) || !Number.isFinite(Date.parse(site.expiresAt)) || new URL(site.uiUrl).origin !== origin.origin) throw Error('isolated_site_required');
  if (evidence.profileFresh !== true || evidence.initialCookieCount !== 0 || !Array.isArray(evidence.authCookieNames) || evidence.authCookieNames.length || !evidence.output) throw Error('guest_profile_evidence_invalid');
  const profile = path.join(path.resolve(evidence.output), 'chrome-profile');
  if (!(await fs.stat(profile)).isDirectory()) throw Error('guest_profile_missing');
  if (!!options.referenceRun !== !!site.referenceMode) throw Error('isolated_reference_mode_mismatch');
  const output = path.join(path.resolve(evidence.output), options.referenceRun ? 'chrome-reference-live' : 'chrome-live'); await fs.mkdir(output, { recursive: true, mode: 0o700 });
  const markerFile = path.join(output, 'verification.json'), intentFile = path.join(output, 'generation-intent.json');
  let marker; try { marker = JSON.parse(await fs.readFile(markerFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (marker && (marker.tool !== TOOL || marker.site !== site.url || marker.wfId !== site.wfId)) throw Error('verification_scope_changed');
  if (!marker) await writeJson(markerFile, { tool: TOOL, site: site.url, wfId: site.wfId, profileEvidence: options.profileEvidence, createdAt: new Date().toISOString() });
  let intent; try { intent = JSON.parse(await fs.readFile(intentFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const report = { schemaVersion: 1, tool: TOOL, mode: options.generate ? 'generate' : 'inspect', output, startedAt: new Date().toISOString(), initialCookieCount: evidence.initialCookieCount, initialAuthCookieNames: evidence.authCookieNames, reusedOriginalGuestProfile: true, noImportedCredentials: true, noLoginInteraction: true, protocolFixture: false, realGeneration: false, trigger: 'workflow-api', runStartRequests: 0, requestCounts: Object.fromEntries(ENDPOINTS.map(endpoint => [endpoint, 0])), protocolResponses: [], pregrantedForTest: [], outcome: 'running', canvasVideoDecoded: false };
  const reportFile = path.join(output, intent ? 'observation-report.json' : options.generate ? 'generation-report.json' : 'inspect-report.json');
  const save = () => writeJson(reportFile, report);
  const health = await api(site.url, '/__guest-site/health');
  if (!health.isolated || health.owner !== site.owner || health.workflowId !== site.wfId) throw Error('isolated_site_identity_mismatch');
  if (Date.parse(site.expiresAt) - Date.now() < 45000) throw Error('isolated_site_expiring');
  let context, popup, ui;
  const pendingResponses = new Set();
  try {
    if (intent) {
      if (intent.tool !== TOOL || intent.site !== site.url || intent.wfId !== site.wfId || intent.nodeId !== site.nodeId) throw Error('verification_scope_changed');
      report.mode = 'observe'; report.observingOriginalGeneration = true;
      report.trigger = 'observe-only'; report.executionExtensionLoaded = false; report.providerOpened = false; report.providerRequestsDuringObservation = 0; report.blockedProviderRequestsDuringObservation = 0;
      const originalFile = path.join(output, 'generation-report.json');
      const originalBytes = await fs.readFile(originalFile), original = JSON.parse(originalBytes.toString('utf8'));
      if (original.tool !== TOOL || original.runId !== intent.runId || original.realGeneration !== true) throw Error('original_generation_report_invalid');
      report.originalGenerationEvidence = { file: originalFile, sha256: digest(originalBytes), runId: original.runId, realGeneration: original.realGeneration, requestCounts: original.requestCounts };
      report.asset = await observe(site, intent, report, save);
      // Reuse cookie storage only. Execution extensions and service workers are
      // disabled, and no provider page is opened for this observation pass.
      context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, serviceWorkers: 'block', viewport: { width: 1440, height: 1000 }, args: ['--disable-extensions'] });
      context.on('request', request => { try { if (new URL(request.url()).hostname.endsWith('doubao.com')) report.providerRequestsDuringObservation++; } catch {} });
      await context.route('https://www.doubao.com/**', route => { report.blockedProviderRequestsDuringObservation++; return route.abort(); });
      report.currentCookies = cookieEvidence(await context.cookies('https://www.doubao.com'));
      if (report.currentCookies.authCookieNames.length) throw Error('guest_authentication_cookie_present');
      const playback = await verifyCanvas(context, site, output, 'canvas-observed.png'); ui = playback.ui;
      report.canvasMetadata = playback.metadata; report.canvasVideoDecoded = true;
      report.finalCookies = cookieEvidence(await context.cookies('https://www.doubao.com'));
      if (report.finalCookies.authCookieNames.length) throw Error('guest_authentication_cookie_present');
      report.outcome = 'original_guest_result_stored_and_canvas_decoded'; await save(); return report;
    }
    if (!options.generate) { report.outcome = 'prerequisites_inspected'; await save(); return report; }
    const extension = path.join(output, 'extension'), source = path.join(root, 'extensions/doubao-canvas-bridge');
    await fs.cp(source, extension, { recursive: true, filter: value => value !== path.join(source, 'tests') });
    await fs.mkdir(path.join(extension, 'shared'), { recursive: true });
    for (const name of ['upload-diagnostics.js', 'references.js', 'core.js', 'client.js', 'reference-transfer.js']) await fs.copyFile(path.join(root, 'packages/canvas-protocol', name), path.join(extension, 'shared', name));
    const manifest = JSON.parse(await fs.readFile(path.join(extension, 'manifest.json'), 'utf8'));
    report.pregrantedForTest = [origin.origin + '/*', ...MEDIA_DOMAINS.map(domain => 'https://*.' + domain + '/*')];
    manifest.host_permissions = [...new Set([...manifest.host_permissions, ...report.pregrantedForTest])];
    await fs.writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 });
    report.extensionVersion = manifest.version;
    await save();
    context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, viewport: { width: 1440, height: 1000 }, args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension] });
    context.on('request', request => {
      let endpoint; try { const url = new URL(request.url()); if (url.origin !== 'https://www.doubao.com') return; endpoint = url.pathname; } catch { return; }
      if (ENDPOINTS.includes(endpoint)) report.requestCounts[endpoint]++;
      if (endpoint === '/creativity/canvas_workspace/tool/exec') report.realGeneration = true;
    });
    context.on('response', response => {
      const task = (async () => {
        let endpoint; try { const url = new URL(response.url()); if (url.origin !== 'https://www.doubao.com' || !ENDPOINTS.includes(url.pathname)) return; endpoint = url.pathname; } catch { return; }
        const item = { endpoint, httpStatus: response.status() };
        try { const packet = await response.json(); const value = Number(packet.code); if (Number.isSafeInteger(value)) item.businessCode = value; } catch {}
        if (report.protocolResponses.length < 1000) report.protocolResponses.push(item);
      })(); pendingResponses.add(task); void task.finally(() => pendingResponses.delete(task));
    });
    report.currentCookies = cookieEvidence(await context.cookies('https://www.doubao.com'));
    if (report.currentCookies.authCookieNames.length) throw Error('guest_authentication_cookie_present');
    const guest = await context.newPage(); await guest.goto('https://www.doubao.com/chat/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await guest.waitForTimeout(5000);
    report.beforeGenerationCookies = cookieEvidence(await context.cookies('https://www.doubao.com'));
    if (report.beforeGenerationCookies.authCookieNames.length) throw Error('guest_authentication_cookie_present');
    await guest.screenshot({ path: path.join(output, 'guest-before.png') }).catch(() => {});
    const worker = context.serviceWorkers().find(value => value.url().startsWith('chrome-extension://')) || await context.waitForEvent('serviceworker', { timeout: 20000 });
    const extensionId = new URL(worker.url()).host;
    popup = await context.newPage(); await popup.setViewportSize({ width: 380, height: 820 });
    await popup.goto('chrome-extension://' + extensionId + '/popup.html');
    const connectionState = () => worker.evaluate(async () => { const c = (await chrome.storage.local.get('connection')).connection || {}; return { paired: !!c.token, baseUrl: c.baseUrl, deviceId: c.deviceId, pendingJob: c.pendingJob ? { id: c.pendingJob.id, attempt: c.pendingJob.attempt } : null }; });
    let connection = await connectionState();
    if (connection.pendingJob) throw Error('original_task_requires_attention');
    if (connection.paired && connection.baseUrl !== site.url) throw Error('connection_scope_changed');
    if (!connection.paired) {
      const pairing = await api(site.url, '/api/workflows/canvas-video/pairing', 'POST');
      await popup.locator('#code').fill(JSON.stringify({ site: site.url, code: pairing.code }));
      await popup.locator('#name').fill('访客 Chrome 真实验收'); await popup.locator('#pair').click();
      await popup.waitForFunction(() => document.getElementById('badge').textContent === '正在领取', undefined, { timeout: 20000 });
      connection = await connectionState();
    } else if ((await popup.locator('#toggle').innerText()).includes('开始')) await popup.locator('#toggle').click();
    if (!safeId(connection.deviceId)) throw Error('connection_identity_missing');
    let models = await api(site.url, '/api/workflows/video-models');
    const modelRef = 'canvas-protocol:' + connection.deviceId + ':seedance-2.0-fast';
    for (let checks = 0; options.referenceRun && checks < 20 && !models.list?.some(value => value.ref === modelRef && value.modes?.some(mode => mode.id === 'omni')); checks++) { await delay(500); models = await api(site.url, '/api/workflows/video-models'); }
    if (!models.list?.some(value => value.ref === modelRef && value.runtime === 'chrome')) throw Error('chrome_model_not_published');
    const detail = await api(site.url, '/api/workflows/' + site.wfId);
    const workflow = detail.workflow, node = workflow.nodes.find(value => value.id === site.nodeId);
    if (!node) throw Error('workflow_node_missing');
    node.model = modelRef;
    if (options.referenceRun) {
      if (!site.referenceAssets?.length || !models.list.some(value => value.ref === modelRef && value.modes?.some(mode => mode.id === 'omni'))) throw Error('reference_capability_missing');
      if (node.video?.mode !== 'omni' || node.video?.durationSec !== 15 || node.video?.aspectRatio !== '16:9' || !node.attachments?.length) throw Error('reference_fixture_invalid');
      report.referenceMode = true; report.referenceAssets = site.referenceAssets;
      report.requestedParams = { mode: 'omni', durationSec: 15, aspectRatio: '16:9' };
    } else {
      node.input = '固定镜头，晨光照在平静池塘上，一只纸船缓缓漂过。'; node.instructions = ''; node.attachments = [];
      node.video = { mode: 'text', durationSec: 5, aspectRatio: '16:9' };
    }
    await api(site.url, '/api/workflows/' + site.wfId, 'PUT', { name: workflow.name, nodes: workflow.nodes, edges: workflow.edges, groups: workflow.groups || [] });
    ui = await context.newPage(); await ui.goto(site.uiUrl, { waitUntil: 'domcontentloaded' });
    await ui.waitForTimeout(1500);
    intent = { tool: TOOL, site: site.url, wfId: site.wfId, nodeId: site.nodeId, modelRef, previousRunId: detail.lastRun?.id || '', createdAt: new Date().toISOString(), state: 'intent', runId: '' };
    const lock = await fs.open(intentFile, 'wx', 0o600); try { await lock.writeFile(JSON.stringify(intent)); await lock.sync(); } finally { await lock.close(); }
    report.generationRequested = true; report.runStartRequests = 1; await save();
    const started = await api(site.url, '/api/workflows/' + site.wfId + '/run', 'POST', { from: site.nodeId, mode: 'single' });
    if (!safeId(started?.runId)) throw Error('site_submission_unknown');
    intent.runId = started.runId; intent.state = 'started'; await writeJson(intentFile, intent);
    report.runId = intent.runId; await save();
    report.asset = await observe(site, intent, report, save);
    const playback = await verifyCanvas(context, site, output, 'canvas.png', ui); ui = playback.ui; report.canvasMetadata = playback.metadata;
    report.canvasVideoDecoded = true;
    report.finalCookies = cookieEvidence(await context.cookies('https://www.doubao.com'));
    if (report.finalCookies.authCookieNames.length) throw Error('guest_authentication_cookie_present');
    for (const endpoint of ENDPOINTS.filter(value => !value.endsWith('doc/get'))) if (report.requestCounts[endpoint] > (endpoint === '/alice/resource/register' ? site.referenceAssets?.length || 0 : 1)) throw Error('unexpected_repeated_write');
    report.outcome = 'guest_generated_stored_and_canvas_decoded';
    await ui.screenshot({ path: path.join(output, 'canvas.png') }); await popup.screenshot({ path: path.join(output, 'popup.png'), fullPage: true });
    return report;
  } catch (error) {
    const safe = new Set(['arguments_invalid','isolated_site_required','isolated_site_identity_mismatch','isolated_site_expiring','guest_profile_evidence_invalid','guest_profile_missing','verification_scope_changed','original_generation_report_invalid','site_submission_unknown','site_transport_unavailable','site_response_invalid','site_request_rejected','original_task_requires_attention','observation_budget_exhausted','guest_authentication_cookie_present','connection_scope_changed','connection_identity_missing','chrome_model_not_published','workflow_node_missing','asset_identity_invalid','asset_read_failed','asset_size_invalid','asset_hash_mismatch','asset_file_conflict','unexpected_repeated_write','canvas_media_failed','canvas_frame_not_decoded']);
    report.reason = safe.has(error.message) ? error.message : error.name === 'TimeoutError' ? 'browser_timeout' : 'verification_error';
    if (error.canvasState) { report.canvasMetadata = error.canvasState; report.canvasVideoDecoded = false; }
    report.diagnostic = diagnostic(error.diagnostic); report.outcome = report.asset ? 'generated_stored_canvas_not_verified' : 'not_verified';
    if (ui) await ui.screenshot({ path: path.join(output, 'canvas-paused.png') }).catch(() => {});
    if (popup) await popup.screenshot({ path: path.join(output, 'popup-paused.png'), fullPage: true }).catch(() => {});
    process.exitCode = 1; return report;
  } finally {
    if (popup) { try { if ((await popup.locator('#toggle').innerText()).includes('暂停')) await popup.locator('#toggle').click(); } catch {} }
    if (context) await context.close();
    await Promise.allSettled([...pendingResponses]); report.finishedAt = new Date().toISOString(); await save();
  }
}
if (require.main === module) main().then(report => console.log(JSON.stringify({ output: report.output, outcome: report.outcome, reason: report.reason, runId: report.runId, asset: report.asset, canvasMetadata: report.canvasMetadata, realGeneration: report.realGeneration, protocolFixture: false }))).catch(() => { console.error('guest_chrome_live_arguments_or_prerequisites_failed'); process.exitCode = 1; });
module.exports = { args, cookieEvidence, diagnostic, verifyCanvas };
