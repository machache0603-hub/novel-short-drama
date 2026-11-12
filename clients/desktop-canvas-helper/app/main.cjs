'use strict';
const { app, BrowserWindow, ipcMain, session, safeStorage, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const { Store, validateBaseUrl, ensureReplaceable, sameAcceptedReceipt } = require('./storage.cjs');
const { downloadMedia, saveMedia } = require('./media.cjs');
const { createUpdateBarrier } = require('./update-barrier.cjs');
const { createUpdater } = require('./updater.cjs');
const updatePublicKey = require('./update-key.cjs');
function shared(name) {
  try { return require(path.join(__dirname, '../shared', name)); }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; return require(path.join(__dirname, '../../../packages/canvas-protocol', name)); }
}
const protocol = shared('core.js');
const { createClient } = shared('client.js');
const references = shared('references.js');
const referenceTransfer = shared('reference-transfer.js');
const progress = shared('progress.js');
const scheduler = shared('scheduler.js');
const transferGate = scheduler.createGate(1);
const VERSION = require('../package.json').version;
const reasons = new Set(['session_unavailable','protocol_unavailable','transport_timeout','create_unknown','node_unknown','submission_unknown','identity_mismatch','generation_failed','download_failed','storage_unknown','checkpoint_invalid','worker_error','quota_exhausted','model_access','reference_invalid','reference_upload_unavailable','reference_upload_unknown','reference_register_unknown']);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let ui, account, store, registry, runner, config = {}, quitting = false;
const heldTargets = new Map();
let updater, claimInFlight = false, pairInFlight = false, updatesPaused = false;
let view = { version: VERSION, connected: false, enabled: false, message: '请连接画布，再检查网页会话；可以先使用访客会话，无需导入豆包账号或登录 Cookie。' };
const uiUrl = pathToFileURL(path.join(__dirname, '../ui/index.html')).href;
function publish(value) { view = { ...view, ...value, ...(config.scheduler ? {sessionAttempts:config.scheduler.attempts||0,sessionRetired:config.scheduler.retired===true}:{}), activeCount:runner?.active.size||0 }; if (ui && !ui.isDestroyed()) ui.webContents.send('canvas-helper:state', view); return view; }
function assertLocal(event) { if (!ui || event.sender !== ui.webContents || event.senderFrame?.url !== uiUrl) throw Error('untrusted_sender'); }
function client() { return createClient({ baseUrl: config.baseUrl, token: config.token, fetch: globalThis.fetch, version: VERSION, referencesVersion: 1, sessionId: config.scheduler?.sessionId, workerId: config.scheduler?.workerId }); }
function safeReason(error) { const reason = error?.reason || error?.code || error?.message; return reasons.has(reason) ? reason : 'worker_error'; }
function safeDiagnostic(value) {
  if (!value || typeof value !== 'object') return undefined;
  const result = {};
  if (Number.isSafeInteger(value.httpStatus) && value.httpStatus >= 100 && value.httpStatus <= 599) result.httpStatus = value.httpStatus;
  if (Number.isSafeInteger(value.businessCode)) result.businessCode = value.businessCode;
  return Object.keys(result).length ? result : undefined;
}
function attentionMessage(reason) {
  const messages = {
    session_unavailable: '当前网页会话不可用，请打开豆包检查；仅在服务端明确要求时处理登录或验证。原任务已保留。',
    protocol_unavailable: '网页环境尚未就绪，请检查页面状态后在网页画布继续原任务。不会自动重新生成。',
    model_access: '当前网页会话没有所选模型权限，请核对服务端提示。原任务已保留，不会自动重新生成。',
    quota_exhausted: '服务端明确提示当前会话额度不足。原任务已保留，不会切换身份或自动重新生成。',
    generation_failed: '服务端明确返回请求或生成失败，请打开原会话核对原因。不会自动重新生成。',
    reference_invalid: '参考素材格式或内容与原任务不一致，请在画布核对素材。',
    reference_upload_unavailable: '当前网页的参考素材上传能力尚未就绪，请检查豆包页面后继续原任务。',
    reference_upload_unknown: '参考素材上传结果待核对，已保留原任务，不会重复上传或提交。',
    reference_register_unknown: '参考素材登记结果待核对，已保留上传回执，不会重复上传或提交。',
  };
  return messages[reason] || '原任务已保留，请在网页画布核对或继续。不会自动重新生成。';
}

async function createAccount(show = false, url = 'https://www.doubao.com/chat/', loadTimeout = 0) {
  const window = new BrowserWindow({ width: 1200, height: 820, show, title: '豆包 · 画布协议专用会话', webPreferences: { session: session.fromPartition('persist:canvas-protocol-v1'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => {
    const url = new URL(target);
    if (url.protocol !== 'https:' || !(url.hostname === 'doubao.com' || url.hostname.endsWith('.doubao.com'))) event.preventDefault();
  });
  let timer;
  try {
    const loading = window.loadURL(url);
    await (loadTimeout ? Promise.race([loading, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('progress_unavailable')), loadTimeout); })]) : loading);
  } catch (error) { if (!window.isDestroyed()) window.close(); throw error; }
  finally { clearTimeout(timer); }
  return window;
}
async function openAccount(show = false) {
  const first = runner?.active.values().next().value;
  const pending = scheduler.pendingJobs(config)[0];
  const checkpoint = first?.checkpoint || (pending ? await store.checkpoint(pending).catch(() => null) : null);
  const conversation = /^[\w-]{1,128}$/.test(checkpoint?.conversationId || '') ? checkpoint.conversationId : '';
  const url = 'https://www.doubao.com/chat/' + conversation;
  if (account && !account.isDestroyed() && account.webContents.getURL() === url) { if (show) { account.show(); account.focus(); } return account; }
  // Inspect in a separate page; never navigate or close a pending writer.
  account = await createAccount(show, url);
  account.on('closed', () => { account = null; });
  return account;
}

async function run(job, active) {
  const api = client();
  publish({ message: '正在检查网页会话与原任务', taskTitle: job.title || '视频任务' });
  let checkpoint = job.checkpoint || {};
  let target, progressObserver, completed = false, externallyPaused = false, checkpointReadable = true, latestState;
  const guard = async () => {
    active.controller.signal.throwIfAborted();
    let latest = await api.getJob(job.id, job.attempt);
    while (latest?.paused && !['stopped','done','failed'].includes(latest.phase)) {
      await delay(1000); active.controller.signal.throwIfAborted();
      latest = await api.getJob(job.id, job.attempt);
    }
    latestState = latest;
    externallyPaused = ['attention','review'].includes(latest?.phase);
    if (!latest || latest.id !== job.id || latest.attempt !== job.attempt || ['stopped','done','failed','attention','review'].includes(latest.phase) || latest.stopRequested) throw Object.assign(Error('stopped'), { reason: 'stopped' });
  };
  const persist = async value => {
    checkpoint = structuredClone(value);
    active.checkpoint = checkpoint;
    await store.saveCheckpoint(job, checkpoint);
    await api.event(job.id, job.attempt, { phase: checkpoint.phase || 'preparing', checkpoint });
  };
  const localMedia = async () => {
    for (const extension of ['mp4','webm']) {
      const bytes = await fs.readFile(store.mediaFile(job, extension)).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (bytes) return { bytes, ...protocol.validateMediaBytes(bytes) };
    }
    return null;
  };
  const uploadMedia = async media => {
    await saveMedia(store.mediaFile(job, media.extension), media.bytes);
    await guard();
    publish({ message: '成片已校验，正在保存到画布' });
    try { await api.upload(job.id, job.attempt, media.bytes, media.mime); }
    catch (error) { if ((await api.getJob(job.id, job.attempt).catch(() => null))?.phase !== 'done') throw error; }
    completed = true;
    await store.clearMedia(job).catch(() => {});
    publish({ message: '成片已保存到画布与资产库', taskTitle: '' });
  };
  try {
    if (job.sessionId !== config.scheduler?.sessionId) throw Object.assign(Error('identity_mismatch'), { reason: 'identity_mismatch' });
    try { checkpoint = await store.checkpoint(job) || checkpoint; }
    catch { checkpointReadable = false; throw Object.assign(Error('storage_unknown'), { reason: 'storage_unknown' }); }
    await guard();
    active.checkpoint = checkpoint;
    if (sameAcceptedReceipt(job, checkpoint, latestState.checkpoint)) {
      const cached = await localMedia();
      if (cached) { checkpoint.phase = 'downloading'; await persist(checkpoint); await transferGate(() => uploadMedia(cached)); return; }
    }
    // Each task gets a new page binding while retaining the same private session.
    const identity = scheduler.key(job), heldTarget = heldTargets.get(identity);
    if (heldTarget && !heldTarget.isDestroyed()) heldTarget.close(); heldTargets.delete(identity);
    target = await createAccount(false); active.target = target;
    const call = async (action, input) => {
      if (target.isDestroyed()) throw Object.assign(Error('session_unavailable'), { reason: 'session_unavailable' });
      const response = await target.webContents.executeJavaScript(`(${protocol.pageRequest.toString()})(${JSON.stringify(action)},${JSON.stringify({ id: job.id, attempt: job.attempt, envelope: true, ...input })})`);
      if (!response?.ok) {
        const reason = reasons.has(response?.reason) ? response.reason : 'protocol_unavailable';
        const diagnostic = safeDiagnostic(response?.diagnostic);
        throw Object.assign(Error(reason), { reason, code: reason, rejected: response?.rejected, dispatched: response?.dispatched, ...(['attention','review','failed'].includes(response?.phase) ? { phase: response.phase } : {}), ...(diagnostic ? { diagnostic } : {}) });
      }
      return response.value;
    };
    await call('init', {});
    await call('ready', {});
    const readProgress = (window, command, cp) => {
      if (!window || window.isDestroyed()) return Promise.resolve({ state: 'unavailable' });
      return window.webContents.executeJavaScript(`(${progress.pageProgress.toString()})(${JSON.stringify(command)},${JSON.stringify({ id: job.id, attempt: job.attempt, checkpoint: cp })})`);
    };
    progressObserver = progress.createObserver({
      probe: () => readProgress(target, 'probe'),
      open: cp => createAccount(false, 'https://www.doubao.com/chat/' + cp.conversationId, 15000),
      read: (window, cp) => readProgress(window, 'read', cp),
      close: async window => { if (!window.isDestroyed()) window.close(); },
    });
    const referencePage = async (action, input) => {
      if (target.isDestroyed()) throw Object.assign(Error('session_unavailable'), { reason: 'session_unavailable' });
      return target.webContents.executeJavaScript(`(${references.pageReference.toString()})(${JSON.stringify(action)},${JSON.stringify({ id: job.id, attempt: job.attempt, ...input })})`);
    };
    const authorizeWrite = async (value, stage) => {
      for (;;) {
        const permission = await api.permit(job.id, job.attempt, stage || value.stage);
        if (permission.stopped) throw Object.assign(Error('stopped'), { reason: 'stopped' });
        if (!permission.paused) {
          if (permission.allowed === true && (stage || value.stage) === 'exec_intent') { await registry.submitted(job); publish({}); }
          return permission.allowed === true;
        }
        await guard();
      }
    };
    const result = await protocol.runJob({ job, checkpoint, request: (requestPath, body) => call('request', { path: requestPath, body }), persist, guard, sleep: delay, beforeWrite: () => call('ready', {}), authorizeWrite,
      uploadReference: (reference, requestId, authorize) => referenceTransfer.uploadReference({ worker: api, job, reference, requestId, page: referencePage, authorize, guard }),
      observeProgress: cp => progressObserver.sample(cp),
      onGenerationProgress: (generationPercent, cp) => api.event(job.id, job.attempt, { phase: 'generating', checkpoint: cp, generationPercent }),
      onPhase: phase => { publish({ message: ({preparing:'准备豆包工作区',submitting:'正在提交',accepted:'已受理',generating:'豆包正在生成',downloading:'正在接收成片',review:'提交结果待核对',attention:'需要处理'}[phase] || '正在核对任务') }); }
    });
    await guard();
    publish({ message: '正在下载并校验成片' });
    await transferGate(async () => {
      await guard();
      const media = await localMedia() || await downloadMedia((url, options) => target.webContents.session.fetch(url, options), result.mediaUrl, protocol, AbortSignal.any([active.controller.signal, AbortSignal.timeout(180000)]));
      await uploadMedia(media);
    });
  } catch (error) {
    if (error?.reason !== 'stopped') {
      const reason = safeReason(error);
      const diagnostic = safeDiagnostic(error?.diagnostic);
      const phase = ['attention','review','failed'].includes(error?.phase) ? error.phase : ['submission_unknown','create_unknown','node_unknown','identity_mismatch','reference_upload_unknown','reference_register_unknown'].includes(reason) ? 'review' : reason === 'generation_failed' ? 'failed' : 'attention';
      if (checkpointReadable && checkpoint.schemaVersion === 1) {
        checkpoint.phase = phase;
        await store.saveCheckpoint(job, checkpoint).catch(() => {});
      }
      await api.event(job.id, job.attempt, { phase, reason, ...(diagnostic ? { diagnostic } : {}), ...(checkpointReadable && checkpoint.schemaVersion === 1 ? { checkpoint } : {}) }).catch(() => {});
      publish({ message: attentionMessage(reason) });
    } else {
      publish({ message: externallyPaused ? '原任务需要在网页画布中核对或继续。' : '已结束本站等待，远端已提交生成可能继续。', taskTitle: '' });
    }
  } finally {
    await progressObserver?.dispose();
    if (target && !target.isDestroyed()) {
      await target.webContents.executeJavaScript(`(${protocol.pageRequest.toString()})('cancel',${JSON.stringify({ id: job.id, attempt: job.attempt })})`).catch(() => {});
      if (completed) target.close();
      else heldTargets.set(scheduler.key(job), target);
    }
    const latest = await api.getJob(job.id, job.attempt).catch(() => null);
    if (scheduler.releasable(latest)) {
      if (target && !target.isDestroyed()) target.close();
      const heldTarget = heldTargets.get(scheduler.key(job));
      if (heldTarget && !heldTarget.isDestroyed()) heldTarget.close();
      heldTargets.delete(scheduler.key(job));
      await store.clearMedia(job).catch(() => {});
      await registry.release(latest).catch(() => {});
    }
  }
}

async function loop() {
  while (!quitting) {
    if (config.token && view.enabled && !pairInFlight && !updatesPaused) {
      try {
        try { claimInFlight = true; await runner.tick(); }
        finally { claimInFlight = false; }
      }
      catch { publish({ message: '连接暂不可用，保留会话与任务，正在等待网络恢复。' }); }
    }
    await delay(3000);
  }
}

async function start() {
  app.setName('MojianCanvasHelper');
  const dataArg = process.argv.find(value => value.startsWith('--data-dir=')) || process.argv.find(value => value.startsWith('--smoke-data='));
  const directory = dataArg ? path.resolve(dataArg.slice(dataArg.indexOf('=') + 1)) : path.join(app.getPath('appData'), 'MojianCanvasHelper');
  require('node:fs').mkdirSync(directory, { recursive: true });
  app.setPath('userData', directory);
  app.setPath('sessionData', directory);
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  await app.whenReady();
  app.on('second-instance', () => { if (ui) { ui.show(); ui.focus(); } });
  store = new Store(path.join(app.getPath('userData'), 'executor-v1'), safeStorage);
  config = await store.config();
  registry = scheduler.createRegistry({ read: () => store.config(), write: async value => { await store.saveConfig(value); config = value; } });
  await registry.initialize();
  runner = scheduler.createRunner({ registry, claim: intent => client().claimNext(intent), run,
    reconcile: () => scheduler.reconcileJobs({ connection:config,active:runner.active,registry,getJob:job=>client().getJob(job.id,job.attempt),cleanup:async job=>{
      const held=heldTargets.get(scheduler.key(job));
      if(held&&!held.isDestroyed())held.close();
      heldTargets.delete(scheduler.key(job));
      await store.clearMedia(job);
    } }),
    enabled: () => !!config.token && view.enabled && !pairInFlight && !updatesPaused,
    onState: state => publish({ activeCount: state.activeCount, ...(state.session ? { sessionAttempts: state.session.attempts, sessionRetired: state.session.retired === true } : {}) }),
  });
  const installBlocker = createUpdateBarrier({
    freeze: () => { updatesPaused = true; publish({ enabled: false, message: '已暂停领取，正在核对是否可以安装更新。' }); },
    activity: () => ({ active: runner.active.size > 0, claimInFlight: claimInFlight || runner.claiming, pairInFlight }),
    readConnection: () => store.config(), currentConnection: () => config,
    getJob: (id, attempt) => client().getJob(id, attempt),
  });
  updater = createUpdater({ currentVersion: VERSION, publicKey: updatePublicKey, cacheDirectory: path.join(directory, 'updates-v1'), fetch: (...args) => globalThis.fetch(...args), getInstallBlocker: installBlocker,
    onState: update => publish({ update }),
    launchInstaller: async file => {
      // Use the Windows shell just like double-clicking the verified installer.
      // Redirecting an NSIS GUI process to Node NUL handles is not reliable.
      const error = await shell.openPath(file);
      if (error) throw Error('installer_launch_failed');
      quitting = true; app.quit();
    },
  });
  view.update = updater.state;
  ui = new BrowserWindow({ width: 760, height: 850, minWidth: 440, minHeight: 620, show: !process.argv.includes('--smoke'), title: '画布协议辅助程序', autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
  ui.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ui.webContents.on('will-navigate', event => event.preventDefault());
  ui.on('closed', () => { ui = null; if (!quitting) app.quit(); });
  ipcMain.handle('canvas-helper:state', event => { assertLocal(event); return view; });
  ipcMain.handle('canvas-helper:pair', async (event, input) => {
    assertLocal(event); if (runner.active.size || claimInFlight || runner.claiming || pairInFlight || updater.state.phase === 'installing') throw Error('task_active');
    pairInFlight = true;
    try {
    await ensureReplaceable(config, (id, attempt) => client().getJob(id, attempt));
    for (const pending of scheduler.pendingJobs(config)) await registry.release(await client().getJob(pending.id, pending.attempt));
    if (!input || typeof input.code !== 'string' || typeof input.name !== 'string') throw Error('invalid_pairing');
    let parsed; try { parsed = JSON.parse(input.code); } catch {}
    const baseUrl = validateBaseUrl(parsed?.site || input.baseUrl);
    const name = input.name.trim().slice(0, 40); if (!name) throw Error('invalid_pairing');
    const result = await createClient({ baseUrl, fetch: globalThis.fetch }).pair({ code: parsed?.code || input.code.trim(), name, runtime: 'electron', version: VERSION });
    await registry.replaceConnection({ baseUrl, name, token: result.token, deviceId: result.deviceId });
    updatesPaused = false;
    return publish({ connected: true, enabled: true, baseUrl, name, message: '已连接。可以先使用网页访客会话发送单项任务；仅在服务端明确要求时再处理登录或验证。' });
    } finally { pairInFlight = false; }
  });
  ipcMain.handle('canvas-helper:enabled', (event, enabled) => { assertLocal(event); if (updater.state.phase === 'installing') throw Error('update_installing'); if (enabled === true) updatesPaused = false; return publish({ enabled: !!config.token && enabled === true, message: enabled ? '等待网页画布的新任务' : '已暂停领取；当前任务继续核对。' }); });
  for (const action of ['check', 'download', 'install']) ipcMain.handle('canvas-helper:update-' + action, event => { assertLocal(event); return updater[action](); });
  ipcMain.handle('canvas-helper:open', event => { assertLocal(event); return openAccount(true).then(() => true); });
  await ui.loadURL(uiUrl);
  publish({ connected: !!config.token, enabled: false, baseUrl: config.baseUrl, name: config.name, message: config.token ? '已恢复连接信息。点击开始领取；原待核对任务需要在网页继续。' : view.message });
  if (process.argv.includes('--smoke')) {
    const result = await ui.webContents.executeJavaScript('({title:document.title,node:typeof require,bridge:typeof window.canvasHelper,sections:document.querySelectorAll("section").length})');
    const fileArg = process.argv.find(value => value.startsWith('--smoke-report='));
    if (fileArg) await fs.writeFile(fileArg.slice('--smoke-report='.length), JSON.stringify(result));
    const imageArg = process.argv.find(value => value.startsWith('--smoke-image='));
    if (imageArg) await fs.writeFile(imageArg.slice('--smoke-image='.length), (await ui.webContents.capturePage()).toPNG());
    quitting = true; app.quit(); return;
  }
  void loop();
}
app.on('before-quit', () => { quitting = true; runner?.abort(); });
app.on('window-all-closed', () => app.quit());
start().catch(() => { console.error('canvas_helper_start_failed'); app.exit(1); });
