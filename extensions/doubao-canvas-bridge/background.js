'use strict';
importScripts('shared/upload-diagnostics.js', 'shared/references.js', 'shared/core.js', 'shared/client.js', 'shared/reference-transfer.js', 'shared/progress.js', 'shared/scheduler.js');
importScripts('local-engine.js');
const VERSION = chrome.runtime.getManifest().version;
const reasons = new Set(['session_unavailable','protocol_unavailable','transport_timeout','create_unknown','node_unknown','submission_unknown','identity_mismatch','generation_failed','download_failed','storage_unknown','checkpoint_invalid','worker_error','quota_exhausted','model_access','reference_invalid','reference_upload_unavailable','reference_upload_unknown','reference_register_unknown','retry_unavailable']);
let busy = false;
let receiving = false;
let engineSwitching=false;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const checkpointKey = job => 'checkpoint:' + job.id + ':' + job.attempt;
const diagnosticKey = job => 'diagnostic:' + job.id + ':' + job.attempt;
const tabKey = job => 'task-tab:' + job.id + ':' + job.attempt;
const api = config => CanvasWorkerClient.createClient({ baseUrl: config.baseUrl, token: config.token, fetch, version: VERSION, referencesVersion: 1, retryVersion: 1, sessionId: config.scheduler?.sessionId, workerId: config.scheduler?.workerId });
const safeReason = error => {
  const value = error?.reason || error?.code || error?.message;
  if (reasons.has(value)) return value;
  for (const reason of reasons) if (String(value).endsWith(': ' + reason)) return reason;
  return 'worker_error';
};
function safeDiagnostic(value) {
  return CanvasProtocol.safeDiagnostic(value);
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
    retry_unavailable: '原视频节点或生成记录已变化，已停止重试。请核对原任务，或在网站选择重新生成。',
  };
  return messages[reason] || '原任务已保留，请在网页画布核对或继续。不会自动重新生成。';
}
function sameAcceptedReceipt(job, local, remote) {
  if (local?.schemaVersion !== 1 || local.jobId !== job.id || local.attempt !== job.attempt || local.submission !== 'accepted' || local.stage !== 'received' || remote?.submission !== 'accepted') return false;
  return ['workspaceId','itemId','requestId'].every(key => typeof local[key] === 'string' && local[key] && local[key] === remote[key]) && ['canvas_id','canvas_sub_id'].every(key => typeof local.taskIds?.[key] === 'string' && local.taskIds[key] && local.taskIds[key] === remote.taskIds?.[key]);
}
async function config() { return (await chrome.storage.local.get('connection')).connection || {}; }
const registry = CanvasTaskScheduler.createRegistry({ read: config, write: connection => chrome.storage.local.set({ connection }) });
const receiptKey = (job, reference) => 'referenceReceipt:'+job.id+':'+job.attempt+':'+reference.referenceIndex;
const clearReceipts = job => chrome.storage.local.remove(Array.from({length:11},(_,referenceIndex)=>receiptKey(job,{referenceIndex})));
const readReceipt = async (job, checkpoint, reference) => CanvasProtocolReferences.cachedReceipt((await chrome.storage.local.get(receiptKey(job,reference)))[receiptKey(job,reference)],job,checkpoint,reference);
async function recordReceipt(job,checkpoint,reference,receipt) {
  const key=receiptKey(job,reference),old=await readReceipt(job,checkpoint,reference),next=CanvasProtocolReferences.receiptRecord(job,checkpoint,reference,receipt);
  if(old){if(JSON.stringify(old)!==JSON.stringify(next.receipt))throw Error('storage_unknown');return;}
  await chrome.storage.local.set({[key]:next});
}
const localEngine=CanvasLocalEngine.create({fetch,extensionId:chrome.runtime.id,version:VERSION});
let ready = registry.initialize().then(async()=>{
  const connection=await config();
  for(const job of CanvasTaskScheduler.pendingJobs(connection)){
    const checkpoint=(await chrome.storage.local.get(checkpointKey(job)))[checkpointKey(job)];
    CanvasReferenceTransfer.resources.restoreReferences({...job,sessionId:job.sessionId||connection.scheduler?.sessionId},checkpoint);
  }
});
ready.catch(() => {});
const runner = CanvasTaskScheduler.createRunner({ registry,
  reconcile: async () => {
    const connection=await config();
    await CanvasTaskScheduler.reconcileJobs({connection,active:runner.active,registry,getJob:job=>api(connection).getJob(job.id,job.attempt),cleanup:async job=>{
      const id=(await chrome.storage.local.get(tabKey(job)))[tabKey(job)] || (connection.heldTask?.id===job.id&&connection.heldTask.attempt===job.attempt?connection.heldTask.tabId:null);
      if(id)await closeTaskTab(job,id);
      await ensureOffscreen();
      const result=await chrome.runtime.sendMessage({target:'canvas-transfer',type:'cleanup',clientVersion:VERSION,sessionId:connection.scheduler.sessionId,workerId:connection.scheduler.workerId,baseUrl:connection.baseUrl,deviceId:connection.deviceId,token:connection.token,job});
      if(!result?.ok)throw Error('storage_unknown');
      CanvasReferenceTransfer.resources.releaseTask({...job,sessionId:job.sessionId||connection.scheduler?.sessionId});
      await clearReceipts(job);
    }});
  },
  claim: async intent => {const connection=await config();return api(connection).claimNext({...intent,...(connection.localEngine?{recoverOnly:true,recoverJobIds:CanvasTaskScheduler.pendingJobs(connection).map(job=>job.id)}:{})});},
  run: async (job, state) => run(job, await config(), state),
  enabled: () => receiving,
  onState: state => { void status({ activeCount: state.activeCount, ...(state.session ? { sessionAttempts: state.session.attempts, sessionRetired: state.session.retired === true } : {}) }).catch(() => {}); },
});
async function status(update) {
  const previous = (await chrome.storage.local.get('view')).view || {};
  const connection = await config();
  const value = { ...previous, ...update, activeCount:runner.active.size,sessionAttempts:connection.scheduler?.attempts||0,sessionRetired:connection.scheduler?.retired===true, connected: !!connection.token, enabled: !!connection.enabled, baseUrl: connection.baseUrl, name: connection.name };
  await chrome.storage.local.set({ view: value }); return value;
}
function ownPopup(sender) { return sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL('popup.html'); }
function ownTransfer(sender) { return sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL('offscreen.html'); }
function ownsTaskTab(tab, job) {
  try { const url = new URL(tab.url); return url.origin === 'https://www.doubao.com' && url.searchParams.get('mojian_canvas_task') === job.id + '.' + job.attempt; }
  catch { return false; }
}

async function taskTab(job) {
  const saved = (await chrome.storage.local.get(tabKey(job)))[tabKey(job)];
  if (saved) {
    try { const tab = await chrome.tabs.get(saved); if (ownsTaskTab(tab, job)) return tab; }
    catch {}
  }
  const tab = await chrome.tabs.create({ url: 'https://www.doubao.com/chat/?mojian_canvas_task=' + encodeURIComponent(job.id + '.' + job.attempt), active: false });
  await chrome.storage.local.set({ [tabKey(job)]: tab.id });
  return tab;
}
async function closeTaskTab(job, id) {
  try {
    const tab = await chrome.tabs.get(id);
    if (ownsTaskTab(tab, job)) await chrome.tabs.remove(id);
  } catch {}
  await chrome.storage.local.remove(tabKey(job));
}
async function waitForTab(tabId) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return;
    await delay(500);
  }
  throw Object.assign(Error('transport_timeout'), { reason: 'transport_timeout' });
}
async function page(tabId, job, action, input = {}) {
  const tab = await chrome.tabs.get(tabId);
  if (new URL(tab.url).origin !== 'https://www.doubao.com') throw Error('session_unavailable');
  const results = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: CanvasProtocol.pageRequest, args: [action, { id: job.id, attempt: job.attempt, envelope: true, ...input }] });
  if (!results.length || results[0].frameId !== 0 || results[0].result === undefined) throw Error('protocol_unavailable');
  const result = results[0].result;
  if (!result?.ok) {
    const reason = reasons.has(result?.reason) ? result.reason : 'protocol_unavailable';
    const diagnostic = safeDiagnostic(result?.diagnostic);
    throw Object.assign(Error(reason), { reason, code: reason, rejected: result?.rejected, dispatched: result?.dispatched, ...(['attention','review','failed'].includes(result?.phase) ? { phase: result.phase } : {}), ...(diagnostic ? { diagnostic } : {}) });
  }
  return result.value;
}
let offscreenStarting;
async function ensureOffscreen() {
  if (!offscreenStarting) offscreenStarting = (async () => {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')] });
    if (!contexts.length) await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['BLOBS'], justification: 'Download, validate and upload this task video without serializing media through the service worker.' });
  })().finally(() => { offscreenStarting = null; });
  await offscreenStarting;
}
async function run(job, connection, active) {
  const worker = api(connection);
  let metricsWrite = Promise.resolve();
  const saveRequestMetrics = () => {
    if (!worker.requestMetrics) return metricsWrite;
    const requests = worker.requestMetrics(job.id, job.attempt);
    metricsWrite = metricsWrite.then(() => chrome.storage.local.set({ ['request-diagnostic:'+job.id+':'+job.attempt]: { jobId:job.id, attempt:job.attempt, requests } })).catch(() => {});
    return metricsWrite;
  };
  const metricsTimer = setInterval(() => { void saveRequestMetrics(); }, 20000);
  let checkpoint = job.checkpoint || {};
  let tab, progressObserver, checkpointReadable = true, externallyPaused = false, latestState;
  const guard = async () => {
    active.controller.signal.throwIfAborted();
    let latest = await worker.getJob(job.id, job.attempt);
    while (latest?.paused && !['stopped','done','failed'].includes(latest.phase)) {
      await delay(1000); active.controller.signal.throwIfAborted();
      latest = await worker.getJob(job.id, job.attempt);
    }
    latestState = latest;
    externallyPaused = ['attention','review'].includes(latest?.phase);
    if (!latest || latest.id !== job.id || latest.attempt !== job.attempt || ['stopped','done','failed','attention','review'].includes(latest.phase) || latest.stopRequested) throw Object.assign(Error('stopped'), { reason: 'stopped' });
  };
  let pendingUploadDiagnostic,lastUploadDiagnostic;
  const serialize=CanvasReferenceTransfer.createSerialQueue();
  const persist = async (value, failure) => {
    checkpoint = structuredClone(value);
    const diagnostic=safeDiagnostic({...pendingUploadDiagnostic,...failure?.diagnostic,referenceTimings:CanvasProtocolReferences.mergeReferenceTimings(lastUploadDiagnostic?.referenceTimings,failure?.diagnostic?.referenceTimings)});
    await chrome.storage.local.set({ [checkpointKey(job)]: checkpoint, ...(failure ? { [diagnosticKey(job)]: CanvasProtocol.safeFailure(job, {...failure,...(diagnostic?{diagnostic}:{})}) } : {}) });
    await worker.event(job.id, job.attempt, { phase: checkpoint.phase || 'preparing', checkpoint, ...(failure?{reason:failure.reason}:{}),...(diagnostic?{diagnostic}:{}) });
    pendingUploadDiagnostic=undefined;
  };
  const observeUpload = value => serialize(async () => {
    const key='upload-diagnostic:'+job.id+':'+job.attempt;
    let diagnostic;
    try {
      const old=(await chrome.storage.local.get(key))[key],next=safeDiagnostic(value);
      if(next?.stage!=='reference_upload'||old&&(old.schemaVersion!==1||old.jobId!==job.id||old.attempt!==job.attempt||old.sessionId!==(job.sessionId||'')||!CanvasProtocolReferences.sameUploadDiagnostic(safeDiagnostic(old.diagnostic),old.diagnostic)))throw Error('local_storage_unavailable');
      diagnostic=safeDiagnostic(CanvasProtocolReferences.mergeUploadDiagnostic(old?.diagnostic,next));
      await chrome.storage.local.set({[key]:{schemaVersion:1,jobId:job.id,attempt:job.attempt,sessionId:job.sessionId||'',diagnostic}});
    }catch{throw Object.assign(Error('storage_unknown'),{reason:'storage_unknown',diagnostic:{...safeDiagnostic(value),uploadState:'journal_write_failed'}});}
    pendingUploadDiagnostic=diagnostic;
    lastUploadDiagnostic=diagnostic;
    return diagnostic;
  });
  const transferResult = async mediaUrl => {
    await ensureOffscreen();
    await status({ message: '正在下载、校验并保存成片' });
    const transferred = await chrome.runtime.sendMessage({ target: 'canvas-transfer', type: 'transfer', clientVersion: VERSION, sessionId: connection.scheduler.sessionId, workerId: connection.scheduler.workerId, baseUrl: connection.baseUrl, deviceId: connection.deviceId, token: connection.token, job: { id: job.id, attempt: job.attempt }, mediaUrl }).catch(() => null);
    if (!transferred?.ok && (await worker.getJob(job.id, job.attempt).catch(() => null))?.phase !== 'done') throw Object.assign(Error(transferred?.reason || 'download_failed'), { reason: transferred?.reason || 'download_failed', ...(safeDiagnostic(transferred?.diagnostic) ? { diagnostic: safeDiagnostic(transferred.diagnostic) } : {}) });
    await status({ message: '成片已保存到画布与资产库', taskTitle: '', mediaOrigin: '' });
  };
  // Chrome may still terminate a worker; durable write intents remain the source of truth.
  const keepAlive = setInterval(() => { void chrome.runtime.getPlatformInfo(); }, 20000);
  try {
    if (job.sessionId !== connection.scheduler?.sessionId) throw Object.assign(Error('identity_mismatch'), { reason: 'identity_mismatch' });
    try { checkpoint = (await chrome.storage.local.get(checkpointKey(job)))[checkpointKey(job)] || checkpoint; }
    catch { checkpointReadable = false; throw Object.assign(Error('storage_unknown'), { reason: 'storage_unknown' }); }
    await guard();
    if (connection.heldTask && connection.heldTask.id !== job.id) {
      const original = await worker.getJob(connection.heldTask.id, connection.heldTask.attempt);
      if (original && ['done','failed','stopped'].includes(original.phase)) { await closeTaskTab(connection.heldTask, connection.heldTask.tabId); delete connection.heldTask; await chrome.storage.local.set({ connection }); }
    }
    if (sameAcceptedReceipt(job, checkpoint, latestState.checkpoint)) {
      await ensureOffscreen();
      const cached = await chrome.runtime.sendMessage({ target: 'canvas-transfer', type: 'has-cache', baseUrl: connection.baseUrl, deviceId: connection.deviceId, job: { id: job.id, attempt: job.attempt } });
      if (cached?.ok && cached.exists) { checkpoint.phase = 'downloading'; await serialize(()=>persist(checkpoint)); await transferResult(''); return; }
    }
    await status({ message: '正在检查网页会话与原任务', taskTitle: job.title || '视频任务', mediaOrigin: '' });
    tab = await taskTab(job); await waitForTab(tab.id); await page(tab.id, job, 'init'); await page(tab.id, job, 'ready');
    const progressKey = 'progressTab:' + job.id + ':' + job.attempt;
    const ownsProgress = (current, cp) => {
      try { const url = new URL(current.url); return url.origin === 'https://www.doubao.com' && url.pathname === '/chat/' + cp.conversationId && url.searchParams.get('mojian_canvas_progress') === job.id + '.' + job.attempt; }
      catch { return false; }
    };
    const progressPage = async (id, command, cp) => {
      const current = await chrome.tabs.get(id);
      if (command === 'probe' ? !ownsTaskTab(current, job) : !ownsProgress(current, cp)) return { state: 'unavailable' };
      const results = await chrome.scripting.executeScript({ target: { tabId: id }, world: 'MAIN', func: CanvasProtocolProgress.pageProgress, args: [command, { id: job.id, attempt: job.attempt, checkpoint: cp, retrySource: job.retrySource }] });
      return results.length === 1 && results[0].frameId === 0 ? results[0].result : { state: 'unavailable' };
    };
    progressObserver = CanvasProtocolProgress.createObserver({
      probe: () => progressPage(tab.id, 'probe'),
      open: async cp => {
        const saved = (await chrome.storage.local.get(progressKey))[progressKey];
        let current = saved ? await chrome.tabs.get(saved).catch(() => null) : null;
        if (!current || !ownsProgress(current, cp)) {
          current = await chrome.tabs.create({ url: 'https://www.doubao.com/chat/' + cp.conversationId + '?mojian_canvas_progress=' + encodeURIComponent(job.id + '.' + job.attempt), active: false });
          try { await chrome.storage.local.set({ [progressKey]: current.id }); }
          catch { if (ownsProgress(await chrome.tabs.get(current.id), cp)) await chrome.tabs.remove(current.id); throw Error('progress_unavailable'); }
        }
        try { await waitForTab(current.id); }
        catch (error) {
          const actual = await chrome.tabs.get(current.id).catch(() => null);
          if (actual && ownsProgress(actual, cp)) await chrome.tabs.remove(current.id);
          if ((await chrome.storage.local.get(progressKey))[progressKey] === current.id) await chrome.storage.local.remove(progressKey);
          throw error;
        }
        return { id: current.id, checkpoint: cp };
      },
      read: (source, cp) => progressPage(source.id, 'read', cp),
      close: async source => {
        const current = await chrome.tabs.get(source.id).catch(() => null);
        if (current && ownsProgress(current, source.checkpoint)) await chrome.tabs.remove(source.id);
        if ((await chrome.storage.local.get(progressKey))[progressKey] === source.id) await chrome.storage.local.remove(progressKey);
      },
    });
    const referencePage = async (action, input) => {
      const current = await chrome.tabs.get(tab.id);
      if (!ownsTaskTab(current, job)) throw Error('session_unavailable');
      await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',func:CanvasProtocolReferences.installUploadDiagnostics,args:[true]});
      const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: CanvasProtocolReferences.pageReference, args: [action, { id: job.id, attempt: job.attempt, ...input }] });
      if (results.length !== 1 || results[0].frameId !== 0) throw Error('protocol_unavailable');
      return results[0].result;
    };
    const authorizeWrite = async (value, stage) => {
      for (;;) {
        const permission = await worker.permit(job.id, job.attempt, stage || value.stage);
        if (permission.stopped) throw Object.assign(Error('stopped'), { reason: 'stopped' });
        if (!permission.paused) {
          if (permission.allowed === true && (stage || value.stage) === 'exec_intent') { await registry.submitted(job); await status({}); }
          return permission.allowed === true;
        }
        await guard();
      }
    };
    const result = await CanvasProtocol.runJob({ job, checkpoint, parallelReferences:true, serialize, request: (requestPath, body) => page(tab.id, job, 'request', { path: requestPath, body }), persist, guard, sleep: delay, beforeWrite: () => page(tab.id, job, 'ready'), authorizeWrite,
      uploadReference: (reference, requestId, authorize, dispatched) => CanvasReferenceTransfer.uploadReference({ worker, job, reference, requestId, page: referencePage, authorize, dispatched, guard, signal:active.controller.signal,
        record:receipt=>serialize(()=>recordReceipt(job,checkpoint,reference,receipt)),observe:observeUpload }),
      recoverReference: (reference, requestId, _cp, recoverySignal) => CanvasReferenceTransfer.recoverReference({ job, reference, requestId, page:referencePage, guard, signal:recoverySignal?AbortSignal.any([recoverySignal,active.controller.signal]):active.controller.signal,
        read:()=>serialize(()=>readReceipt(job,checkpoint,reference)),record:receipt=>serialize(()=>recordReceipt(job,checkpoint,reference,receipt)),observe:observeUpload }),
      observeProgress: cp => progressObserver.sample(cp),
      onGenerationProgress: (generationPercent, cp) => serialize(()=>worker.event(job.id, job.attempt, { phase: 'generating', checkpoint: cp, generationPercent })),
      onPhase: phase => status({ message: ({preparing:'准备豆包工作区',submitting:'正在提交',accepted:'豆包已受理',generating:'豆包正在生成',downloading:'正在接收成片',review:'提交结果待核对',attention:'需要处理'}[phase] || '正在核对任务') }) });
    await guard(); await transferResult(result.mediaUrl);
  } catch (error) {
    if (error?.reason === 'stopped' || error?.message === 'stopped') await status({ message: externallyPaused ? '原任务需要在网页画布中核对或继续。' : '已结束本站等待；远端已提交生成可能继续。', taskTitle: '', mediaOrigin: '' });
    else {
      let reason = error?.reason === 'media_permission' ? 'download_failed' : safeReason(error);
      const diagnostic = safeDiagnostic({...error?.diagnostic,referenceTimings:CanvasProtocolReferences.mergeReferenceTimings(lastUploadDiagnostic?.referenceTimings,error?.diagnostic?.referenceTimings)});
      let phase = ['attention','review','failed'].includes(error?.phase) ? error.phase : ['submission_unknown','create_unknown','node_unknown','identity_mismatch','reference_upload_unknown','reference_register_unknown'].includes(reason) ? 'review' : reason === 'generation_failed' ? 'failed' : 'attention';
      try { await chrome.storage.local.set({ [diagnosticKey(job)]: CanvasProtocol.safeFailure(job, { phase, reason, diagnostic }) }); }
      catch { reason = 'storage_unknown'; phase = 'attention'; }
      if (checkpointReadable && checkpoint.schemaVersion === 1) { checkpoint.phase = phase; await chrome.storage.local.set({ [checkpointKey(job)]: checkpoint }).catch(() => {}); }
      await worker.event(job.id, job.attempt, { phase, reason, ...(diagnostic ? { diagnostic } : {}), ...(checkpointReadable && checkpoint.schemaVersion === 1 ? { checkpoint } : {}) }).catch(() => {});
      await status({ message: error?.reason === 'media_permission' ? '请授权本次成片域名，然后在网页画布点继续。原任务不会重新生成。' : attentionMessage(reason) });
    }
  } finally {
    clearInterval(metricsTimer);
    await progressObserver?.dispose();
    clearInterval(keepAlive);
    if (tab) await page(tab.id, job, 'cancel').catch(() => {});
    const latest = await worker.getJob(job.id, job.attempt).catch(() => null);
    if (CanvasTaskScheduler.releasable(latest)) {
      CanvasReferenceTransfer.resources.releaseTask(job);
      await clearReceipts(job);
      if (tab) await closeTaskTab(job, tab.id);
      else if (connection.heldTask?.id === job.id && connection.heldTask.attempt === job.attempt) await closeTaskTab(job, connection.heldTask.tabId);
      await registry.release(latest);
    }
    await saveRequestMetrics();
  }
}

async function tick() {
  if (busy||engineSwitching) return; busy = true;
  let poll = false;
  try {
    await ready;
    const connection = await config();
    if (!connection.enabled || !connection.token) return;
    receiving = true;
    poll = true;
    if(connection.localEngine){
      const native=await localEngine.settings(connection.localEngine,connection.deviceId,{enabled:true});
      await status({pool:native,localEngine:true,message:'独立 Chrome 会话池已连接，原任务保留在各自配置中。'});
      if(CanvasTaskScheduler.pendingJobs(connection).length||connection.scheduler?.claim)await runner.tick();
    }else await runner.tick();
  } catch { await status({ message: '连接暂不可用，保留会话与任务，等待网络恢复。' }).catch(() => {}); }
  finally { busy = false; if (poll) setTimeout(() => { void tick(); }, 4000); }
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.target !== 'canvas-worker') return;
  if (message.type === 'media-permission' && ownTransfer(sender)) {
    (async () => {
      const url = CanvasProtocol.safeMediaUrl(message.origin + '/');
      if (!url) return { ok: false };
      const granted = await chrome.permissions.contains({ origins: [message.origin + '/*'] });
      if (!granted) await status({ mediaOrigin: message.origin, message: '等待你授权本次成片来源域名；原任务已保留。' });
      return { ok: granted };
    })().then(respond, () => respond({ ok: false })); return true;
  }
  if (!ownPopup(sender)) return;
  (async () => {
    await ready;
    if (message.type === 'state') {
      const connection=await config();
      if(connection.localEngine){try{return status({pool:await localEngine.state(connection.localEngine,connection.deviceId),localEngine:true});}catch{return status({localEngine:true,message:'本地会话引擎暂不可用，请保持新版辅助程序运行；原任务已保留。'});}}
      return status({});
    }
    if(message.type==='connect-engine'){
      if(engineSwitching)throw Error('task_active');
      engineSwitching=true;receiving=false;
      try{
        const deadline=Date.now()+35000;
        while(runner.claiming||busy){if(Date.now()>deadline)throw Error('claim_requires_attention');await delay(50);}
        const connection=await config();if(!connection.token)throw Error('not_connected');
        if(connection.scheduler?.claim)throw Error('claim_requires_attention');
        const engine=CanvasLocalEngine.validate(message.engine);
        if(!await chrome.permissions.contains({origins:['http://127.0.0.1/*']}))throw Error('permission_required');
        const native=await localEngine.connect(engine,connection);
        if(native?.deviceId!==connection.deviceId)throw Error('identity_mismatch');
        await registry.replaceConnection({localEngine:engine});
        if(connection.enabled)await localEngine.settings(engine,connection.deviceId,{enabled:true});
        return status({pool:native,localEngine:true,message:'已连接本地会话引擎；每份配置两次提交后使用下一份独立配置。'});
      }finally{engineSwitching=false;receiving=(await config()).enabled===true;}
    }
    if(message.type==='pool-capacity'){
      const connection=await config();if(!connection.localEngine)throw Error('local_engine_unavailable');
      return status({pool:await localEngine.settings(connection.localEngine,connection.deviceId,{capacity:message.capacity}),localEngine:true});
    }
    if (message.type === 'pair') {
      if (busy || runner.claiming || runner.active.size) throw Error('task_active');
      busy = true;
      try {
      const previous = await config();
      if(previous.localEngine){const native=await localEngine.state(previous.localEngine,previous.deviceId);if(!native||native.unconfirmed||native.activeCount)throw Error('pending_task_requires_attention');await localEngine.settings(previous.localEngine,previous.deviceId,{enabled:false});}
      if (previous.scheduler?.claim) throw Error('claim_requires_attention');
      for (const pending of CanvasTaskScheduler.pendingJobs(previous)) {
        const original = await api(previous).getJob(pending.id, pending.attempt);
        if (!CanvasTaskScheduler.releasable(original)) throw Error('pending_task_requires_attention');
        await registry.release(original);
      }
      const baseUrl = CanvasWorkerClient.normalizeBase(message.baseUrl);
      if (!await chrome.permissions.contains({ origins: [baseUrl + '/*'] })) throw Error('permission_required');
      const name = String(message.name || '').trim().slice(0, 40); if (!name || typeof message.code !== 'string') throw Error('invalid_pairing');
      let pairingPayload;try{pairingPayload=JSON.parse(message.code);}catch{}if(pairingPayload?.protocol==='mojian-local-chrome-v1')throw Error('invalid_pairing');
      const paired = await api({ baseUrl }).pair({ code: message.code, name, runtime: 'chrome', version: VERSION });
      await registry.replaceConnection({ baseUrl, name, token: paired.token, deviceId: paired.deviceId, enabled: true });
      if(previous.localEngine){const connection=await config();await localEngine.connect(previous.localEngine,connection);await localEngine.settings(previous.localEngine,connection.deviceId,{enabled:true});}
      return status({ message: '已连接。可以先使用网页访客会话发送单项任务；仅在服务端明确要求时再处理登录或验证。', taskTitle: '', mediaOrigin: '' });
      } finally { busy = false; }
    }
    if (message.type === 'enabled') { const connection=await config();if(connection.localEngine)await localEngine.settings(connection.localEngine,connection.deviceId,{enabled:message.enabled===true});receiving = message.enabled === true; await registry.replaceConnection({ enabled: receiving }); return status({ message: receiving ? '等待网页画布任务' : '已暂停领取；当前任务继续核对。' }); }
    if (message.type === 'media-authorized') return status({ mediaOrigin: '', message: '域名权限已更新，请回到网页画布点击继续，恢复原任务取回。' });
    if (message.type === 'open'||message.type==='open-original') {
      const connection=await config();if(message.type==='open'&&connection.localEngine)return localEngine.open(connection.localEngine,connection.deviceId);
      const saved = await config(), pending = CanvasTaskScheduler.pendingJobs(saved)[0], cp = pending ? (await chrome.storage.local.get(checkpointKey(pending)))[checkpointKey(pending)] : null;
      const conversation = /^[\w-]{1,128}$/.test(cp?.conversationId || '') ? cp.conversationId : '';
      await chrome.tabs.create({ url: 'https://www.doubao.com/chat/' + conversation, active: true }); return true;
    }
    throw Error('unknown_action');
  })().then(value => { respond({ ok: true, value }); if (['pair','enabled','connect-engine'].includes(message.type)) void tick(); }, () => respond({ ok: false }));
  return true;
});
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'canvas-protocol-work') void tick(); });
chrome.runtime.onInstalled.addListener(() => { void chrome.alarms.create('canvas-protocol-work', { periodInMinutes: 1 }); });
chrome.runtime.onStartup.addListener(() => { void chrome.alarms.create('canvas-protocol-work', { periodInMinutes: 1 }); void tick(); });
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
void chrome.alarms.create('canvas-protocol-work', { periodInMinutes: 1 });
