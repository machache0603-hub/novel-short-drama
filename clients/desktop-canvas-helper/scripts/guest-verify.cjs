'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { writeJson } = require('../app/storage.cjs');
const protocol = require('../../../packages/canvas-protocol/core.js');
const { receiverDiagnostic } = require('./guest-receiver.cjs');

const TOOL = 'mojian-guest-verification-v1';
const PARTITION = 'persist:guest-verification-v1';
const WRITE_PATHS = { create_intent: '/creativity/canvas_workspace/doc/create', node_intent: '/creativity/canvas_workspace/doc/actions', exec_intent: '/creativity/canvas_workspace/tool/exec' };
const DOC_GET = '/creativity/canvas_workspace/doc/get';
const SAFE_REASONS = new Set(['session_unavailable', 'protocol_unavailable', 'transport_timeout', 'create_unknown', 'node_unknown', 'submission_unknown', 'identity_mismatch', 'generation_failed', 'download_failed', 'storage_unknown', 'checkpoint_invalid', 'worker_error', 'quota_exhausted', 'model_access', 'restore_identity_missing', 'restoration_write_blocked', 'guest_environment_not_fresh', 'verification_arguments_invalid', 'video_metadata_invalid']);

function parseArgs(args) {
  const result = { mode: 'inspect', out: null, electron: null, restore: null, inspectMedia: null, continue: null, resumePreparation: null, inspectMs: 15000 };
  const values = new Set(['--out', '--electron', '--restore', '--inspect-media', '--continue', '--resume-preparation', '--inspect-ms']);
  let generate = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--generate') { generate = true; continue; }
    if (!values.has(arg) || !args[i + 1] || args[i + 1].startsWith('--')) throw Error('verification_arguments_invalid');
    const value = args[++i];
    if (arg === '--out') result.out = path.resolve(value);
    if (arg === '--electron') result.electron = path.resolve(value);
    if (arg === '--restore') result.restore = path.resolve(value);
    if (arg === '--inspect-media') result.inspectMedia = path.resolve(value);
    if (arg === '--continue') result.continue = path.resolve(value);
    if (arg === '--resume-preparation') result.resumePreparation = path.resolve(value);
    if (arg === '--inspect-ms') result.inspectMs = Number(value);
  }
  if (generate && result.restore || result.restore && (result.out || result.continue || result.resumePreparation || result.inspectMedia) || result.inspectMedia && (generate || result.out || result.continue || result.resumePreparation) || result.continue && (!generate || result.out || result.resumePreparation) || result.resumePreparation && (!generate || result.out) || !Number.isInteger(result.inspectMs) || result.inspectMs < 1000 || result.inspectMs > 60000) throw Error('verification_arguments_invalid');
  result.mode = result.inspectMedia ? 'inspect-media' : result.restore ? 'restore' : generate ? 'generate' : 'inspect';
  return result;
}
function safeReason(error) { const value = error?.reason || error?.code || error?.message; return SAFE_REASONS.has(value) ? value : error?.name === 'TimeoutError' ? 'transport_timeout' : 'worker_error'; }
function numericDiagnostic(value) {
  if (!value || typeof value !== 'object') return undefined;
  const result = {};
  for (const key of ['httpStatus', 'businessCode']) if (Number.isSafeInteger(value[key])) result[key] = value[key];
  return Object.keys(result).length ? result : undefined;
}
function guestOriginEvidence(report) {
  const initial = report?.originInitialCookies || report?.initialCookies;
  return report?.mode === 'generate' && initial?.count === 0 && report.noLoginInteraction === true && report.noImportedCredentials === true;
}
function cookieSummary(cookies) {
  const names = [...new Set(cookies.map(cookie => cookie.name).filter(name => /^[A-Za-z0-9_.-]{1,100}$/.test(name)))].sort();
  const authenticationLike = names.filter(name => /^(sessionid(?:_ss)?|sid_tt|sid_guard|uid_tt(?:_ss)?|passport_auth_status(?:_ss)?)$/.test(name));
  return { count: cookies.length, names, authenticationLikeNames: authenticationLike };
}
function assertRequestMode(mode, endpoint) {
  if (mode !== 'generate' && !(mode === 'restore' && endpoint === DOC_GET)) throw Object.assign(Error('restoration_write_blocked'), { reason: 'restoration_write_blocked' });
}
function assertRestorable(job, checkpoint) {
  if (!job?.id || !checkpoint || checkpoint.schemaVersion !== 1 || checkpoint.jobId !== job.id || checkpoint.attempt !== job.attempt || !['exec_intent', 'accepted', 'received'].includes(checkpoint.stage) || !checkpoint.workspaceId || !checkpoint.conversationId || !checkpoint.itemId || !checkpoint.requestId) throw Object.assign(Error('restore_identity_missing'), { reason: 'restore_identity_missing' });
}
class WriteLedger {
  constructor(file, job, mode) { this.file = file; this.job = job; this.mode = mode; this.queue = Promise.resolve(); }
  authorize(checkpoint, permitNetwork = async () => {}) {
    const run = async () => {
      if (this.mode !== 'generate' || checkpoint.jobId !== this.job.id || checkpoint.attempt !== this.job.attempt || !WRITE_PATHS[checkpoint.stage]) return false;
      let grants = {}; try { grants = JSON.parse(await fs.readFile(this.file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (grants[checkpoint.stage]) return false;
      let reservation;
      try { reservation = await fs.open(this.file + '.' + checkpoint.stage + '.grant', 'wx', 0o600); }
      catch (error) { if (error.code === 'EEXIST') return false; throw error; }
      try { await reservation.writeFile('consumed'); await reservation.sync(); }
      finally { await reservation.close(); }
      grants[checkpoint.stage] = true;
      await writeJson(this.file, grants);
      // A lost response here consumes the grant. It is never reissued.
      await permitNetwork(WRITE_PATHS[checkpoint.stage]);
      return true;
    };
    const value = this.queue.then(run); this.queue = value.catch(() => {}); return value;
  }
}
async function createDirectory(options) {
  if (options.mode === 'restore' || options.mode === 'inspect-media') {
    const directory = options.restore || options.inspectMedia;
    const marker = JSON.parse(await fs.readFile(path.join(directory, 'verification.json'), 'utf8'));
    if (marker.tool !== TOOL) throw Error('verification_arguments_invalid');
    return directory;
  }
  if (options.resumePreparation) {
    const directory = options.resumePreparation;
    const marker = JSON.parse(await fs.readFile(path.join(directory, 'verification.json'), 'utf8'));
    const inspection = JSON.parse(await fs.readFile(path.join(directory, 'report.json'), 'utf8'));
    const previous = JSON.parse(await fs.readFile(path.join(directory, 'generation-report.json'), 'utf8'));
    const job = JSON.parse(await fs.readFile(path.join(directory, 'job.json'), 'utf8'));
    if (marker.tool !== TOOL || marker.initialMode !== 'inspect' || inspection.mode !== 'inspect' || inspection.initialCookies?.count !== 0 || inspection.finalCookies?.authenticationLikeNames?.length || previous.mode !== 'generate' || previous.outcome !== 'not_verified' || previous.initialCookies !== null || previous.finalCookies !== null || previous.environmentReady || previous.phases?.length !== 0 || previous.protocolResponses?.length !== 0 || previous.stage && previous.stage !== 'runtime_launch' || previous.transport || !job.id || job.attempt !== 1 || job.model !== 'seedance-2.0-fast') throw Error('guest_environment_not_fresh');
    for (const name of ['checkpoint.json', 'write-grants.json', ...Object.keys(WRITE_PATHS).map(stage => 'write-grants.json.' + stage + '.grant')]) {
      try { await fs.access(path.join(directory, name)); throw Error('guest_environment_not_fresh'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return directory;
  }
  if (options.continue) {
    const marker = JSON.parse(await fs.readFile(path.join(options.continue, 'verification.json'), 'utf8'));
    const report = JSON.parse(await fs.readFile(path.join(options.continue, 'report.json'), 'utf8'));
    if (marker.tool !== TOOL || marker.initialMode !== 'inspect' || report.mode !== 'inspect' || report.outcome !== 'inspected' || report.environmentReady !== true || report.initialCookies?.count !== 0 || !report.noLoginInteraction || !report.noImportedCredentials || report.transport?.allowedWrites !== 0 || report.finalCookies?.authenticationLikeNames?.length) throw Error('guest_environment_not_fresh');
    for (const name of ['job.json', 'checkpoint.json', 'write-grants.json', ...Object.keys(WRITE_PATHS).map(stage => 'write-grants.json.' + stage + '.grant')]) {
      try { await fs.access(path.join(options.continue, name)); throw Error('guest_environment_not_fresh'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return options.continue;
  }
  const parent = options.out || os.tmpdir(); await fs.mkdir(parent, { recursive: true, mode: 0o700 });
  const directory = await fs.mkdtemp(path.join(parent, 'mojian-guest-'));
  await fs.mkdir(path.join(directory, 'profile'), { mode: 0o700 });
  await writeJson(path.join(directory, 'verification.json'), { tool: TOOL, createdAt: new Date().toISOString(), initialMode: options.mode });
  return directory;
}
async function receiverCall(application, operation, input) {
  const result = await application.evaluate((_electron, args) => {
    const receiver = globalThis.__guestVerification;
    if (!['receiveOriginal', 'inspectOriginal'].includes(args.operation) || typeof receiver?.[args.operation] !== 'function') return { ok: false, reason: 'download_failed', diagnostic: { stage: 'receiver_bridge', failure: 'receiver_unavailable' } };
    return receiver[args.operation](args.input);
  }, { operation, input });
  if (!result?.ok) throw Object.assign(Error(result?.reason || 'download_failed'), { reason: result?.reason || 'download_failed', receiverDiagnostic: receiverDiagnostic(result?.diagnostic) });
  return result.value;
}
async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv), root = path.resolve(__dirname, '../../..');
  const directory = await createDirectory(options);
  const inspection = options.continue || options.resumePreparation ? JSON.parse(await fs.readFile(path.join(directory, 'report.json'), 'utf8')) : null;
  let originalGeneration = null;
  if (options.mode === 'restore' || options.mode === 'inspect-media') {
    for (const name of ['generation-report.json', 'report.json']) {
      try { const previous = JSON.parse(await fs.readFile(path.join(directory, name), 'utf8')); if (previous.mode === 'generate') { originalGeneration = previous; break; } }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  const report = { schemaVersion: 1, mode: options.mode, stage: 'initializing', startedAt: new Date().toISOString(), profile: 'dedicated', continuedFromInspection: !!inspection, resumedPreparation: !!options.resumePreparation, originInitialCookies: inspection?.initialCookies || originalGeneration?.originInitialCookies || originalGeneration?.initialCookies || null, initialCookies: null, finalCookies: null, noLoginInteraction: true, noImportedCredentials: true, environmentReady: false, guestGenerationVerified: false, phases: [], protocolResponses: [], outcome: 'running', reason: '' };
  let application, window, job, checkpoint = {};
  const reportFile = path.join(directory, options.mode === 'inspect-media' ? 'media-report.json' : options.mode === 'restore' ? 'restore-report.json' : options.continue || options.resumePreparation ? 'generation-report.json' : 'report.json');
  const emit = value => console.log(JSON.stringify(value));
  emit({ directory, mode: options.mode });
  try {
    if (options.mode === 'restore' || options.mode === 'inspect-media' || options.resumePreparation) {
      job = JSON.parse(await fs.readFile(path.join(directory, 'job.json'), 'utf8'));
      if (options.mode === 'restore' || options.mode === 'inspect-media') {
        checkpoint = JSON.parse(await fs.readFile(path.join(directory, 'checkpoint.json'), 'utf8'));
        assertRestorable(job, checkpoint);
      }
    } else {
      job = { id: 'cv_guest_' + randomUUID().replace(/-/g, ''), attempt: 1, title: '访客 Fast 单项验证', model: 'seedance-2.0-fast', prompt: '固定镜头，晨光照在平静池塘上，一只纸船缓缓漂过。', params: { mode: 'text', durationSec: 5, aspectRatio: '16:9' } };
      if (options.mode === 'generate') await writeJson(path.join(directory, 'job.json'), job);
    }
    const { _electron } = require(require.resolve('playwright', { paths: [path.join(root, 'services/doubao-host')] }));
    let executablePath = options.electron;
    if (!executablePath) executablePath = require(require.resolve('electron', { paths: [path.join(root, 'clients/desktop-canvas-helper'), 'C:/Users/macha/qianhuan-dev-kit'] }));
    report.stage = 'runtime_launch'; await writeJson(reportFile, report);
    application = await _electron.launch({ executablePath, args: [path.join(__dirname, 'guest-runtime.cjs'), '--guest-directory=' + directory, '--guest-mode=' + options.mode], timeout: 30000 });
    window = await application.firstWindow();
    report.stage = 'initial_cookie_check';
    report.initialCookies = await application.evaluate(async ({ session }, partition) => {
      const cookies = await session.fromPartition(partition).cookies.get({});
      return cookies.map(({ name }) => ({ name }));
    }, PARTITION).then(cookieSummary);
    if (!['restore', 'inspect-media'].includes(options.mode) && !options.continue && !options.resumePreparation && report.initialCookies.count !== 0 || (options.continue || options.resumePreparation) && report.initialCookies.authenticationLikeNames.length) throw Object.assign(Error('guest_environment_not_fresh'), { reason: 'guest_environment_not_fresh' });
    application.context().on('response', async response => {
      try {
        const target = new URL(response.url());
        if (target.origin !== 'https://www.doubao.com' || ![DOC_GET, ...Object.values(WRITE_PATHS)].includes(target.pathname)) return;
        const packet = await response.json();
        report.protocolResponses.push({ endpoint: target.pathname, httpStatus: response.status(), ...(packet?.code != null && Number.isSafeInteger(Number(packet.code)) ? { businessCode: Number(packet.code) } : {}) });
      } catch { /* Never include response bodies or exception text. */ }
    });
    if (options.mode === 'inspect-media') {
      report.stage = 'media_metadata'; await writeJson(reportFile, report);
      const playable = await receiverCall(application, 'inspectOriginal', { jobId: job.id, attempt: job.attempt });
      if (!(playable.frameDecoded === true && playable.readyState >= 2 && playable.width > 0 && playable.height > 0 && Number.isFinite(playable.duration) && Math.abs(playable.duration - 5) <= 2)) throw Object.assign(Error('video_metadata_invalid'), { reason: 'video_metadata_invalid' });
      report.media = playable; report.outcome = 'video_verified'; report.guestGenerationVerified = guestOriginEvidence(originalGeneration);
      report.localMediaOnly = true;
      await writeJson(path.join(directory, 'receipt.json'), { jobId: job.id, attempt: job.attempt, taskIds: checkpoint.taskIds, media: report.media, noLoginInteraction: true, initialCookieCount: (report.originInitialCookies || report.initialCookies).count, guestGenerationVerified: report.guestGenerationVerified });
      return report;
    }
    report.stage = 'navigation'; await writeJson(reportFile, report);
    await window.goto('https://www.doubao.com/chat/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await window.waitForTimeout(options.inspectMs);
    report.page = await window.evaluate(() => ({ expectedOrigin: location.origin === 'https://www.doubao.com', chatPath: /^\/chat(?:\/[\w-]+)?\/?$/.test(location.pathname), nodeIntegration: typeof require !== 'undefined', resourceParameterNames: [...new Set(performance.getEntriesByType('resource').flatMap(entry => { try { const url = new URL(entry.name); return url.origin === location.origin ? ['aid','device_id'].filter(key => url.searchParams.has(key)) : []; } catch { return []; } }))], loginControlVisible: [...document.querySelectorAll('button,a')].some(element => /^(登录|立即登录|登录\/注册)$/.test(element.textContent?.trim() || '') && element.getClientRects().length > 0) }));
    const contentsId = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.id);
    const call = async (action, input = {}) => {
      const result = await application.evaluate(({ webContents }, args) => webContents.fromId(args.contentsId).executeJavaScript('(' + args.source + ')(' + JSON.stringify(args.action) + ',' + JSON.stringify(args.input) + ')'), { contentsId, source: protocol.pageRequest.toString(), action, input: { id: job.id, attempt: job.attempt, envelope: true, ...input } });
      if (!result?.ok) throw Object.assign(Error(result?.reason || 'protocol_unavailable'), { reason: result?.reason || 'protocol_unavailable', rejected: result?.rejected, dispatched: result?.dispatched, diagnostic: numericDiagnostic(result?.diagnostic) });
      return result.value;
    };
    report.stage = 'ready'; await writeJson(reportFile, report);
    await call('init'); await call('ready'); report.environmentReady = true;
    if (options.mode === 'inspect') {
      report.outcome = 'inspected'; report.reason = 'guest_model_permission_unverified';
    } else {
      const ledger = new WriteLedger(path.join(directory, 'write-grants.json'), job, options.mode);
      report.stage = 'protocol';
      const result = await protocol.runJob({ job, checkpoint, beforeWrite: () => call('ready'),
        request: (endpoint, body) => { assertRequestMode(options.mode, endpoint); return call('request', { path: endpoint, body }); },
        persist: async value => { checkpoint = structuredClone(value); await writeJson(path.join(directory, 'checkpoint.json'), checkpoint); report.phases.push({ phase: value.phase, stage: value.stage }); await writeJson(reportFile, report); },
        authorizeWrite: cp => ledger.authorize(cp, endpoint => application.evaluate((_electron, value) => { globalThis.__guestVerification.nextWritePath = value; }, endpoint)),
        guard: async () => { if (window.isClosed()) throw Object.assign(Error('session_unavailable'), { reason: 'session_unavailable' }); }
      });
      report.stage = 'download';
      const media = await receiverCall(application, 'receiveOriginal', { jobId: job.id, attempt: job.attempt, mediaUrl: result.mediaUrl });
      report.stage = 'media_metadata';
      const playable = await receiverCall(application, 'inspectOriginal', { jobId: job.id, attempt: job.attempt });
      if (!(playable.frameDecoded === true && playable.readyState >= 2 && playable.width > 0 && playable.height > 0 && Number.isFinite(playable.duration) && Math.abs(playable.duration - 5) <= 2)) throw Object.assign(Error('video_metadata_invalid'), { reason: 'video_metadata_invalid' });
      report.media = { file: path.basename(media.file), mime: media.mime, bytes: media.bytes, sha256: media.sha256, ...playable };
      report.outcome = 'video_verified';
      report.guestGenerationVerified = options.mode === 'generate' ? guestOriginEvidence(report) : guestOriginEvidence(originalGeneration);
      await writeJson(path.join(directory, 'receipt.json'), { jobId: job.id, attempt: job.attempt, taskIds: checkpoint.taskIds, media: report.media, noLoginInteraction: true, initialCookieCount: (report.originInitialCookies || report.initialCookies).count, guestGenerationVerified: report.guestGenerationVerified });
    }
  } catch (error) {
    report.outcome = 'not_verified'; report.reason = safeReason(error);
    if (numericDiagnostic(error?.diagnostic)) report.diagnostic = numericDiagnostic(error.diagnostic);
    if (receiverDiagnostic(error?.receiverDiagnostic)) report.receiverDiagnostic = receiverDiagnostic(error.receiverDiagnostic);
  } finally {
    if (application) {
      report.finalCookies = await application.evaluate(async ({ session }, partition) => (await session.fromPartition(partition).cookies.get({})).map(({ name }) => ({ name })), PARTITION).then(cookieSummary).catch(() => null);
      report.transport = await application.evaluate(() => ({ blockedWrites: globalThis.__guestVerification.blockedWrites, allowedWrites: globalThis.__guestVerification.allowedWrites, blockedNetworkRequests: globalThis.__guestVerification.blockedNetworkRequests })).catch(() => null);
      await application.close().catch(() => {});
    }
    try { const runtime = JSON.parse(await fs.readFile(path.join(directory, 'runtime-state.json'), 'utf8')); if (['initializing', 'app_ready', 'window_created', 'blank_loaded', 'start_failed'].includes(runtime.stage)) report.runtimeStage = runtime.stage; }
    catch { /* Absence is distinct from a server-side rejection. */ }
    report.finishedAt = new Date().toISOString();
    await writeJson(reportFile, report);
    emit({ directory, mode: options.mode, outcome: report.outcome, reason: report.reason, environmentReady: report.environmentReady, guestGenerationVerified: report.guestGenerationVerified, report: reportFile });
  }
  return report;
}
if (require.main === module) main().then(report => { if (report.outcome === 'not_verified') process.exitCode = 1; }).catch(error => { console.error(safeReason(error)); process.exitCode = 1; });
module.exports = { parseArgs, cookieSummary, assertRequestMode, assertRestorable, WriteLedger, createDirectory, safeReason, numericDiagnostic, guestOriginEvidence, main };
