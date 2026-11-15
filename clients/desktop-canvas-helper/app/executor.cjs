'use strict';
const fs = require('node:fs/promises');
const shared = require('./shared.cjs');
const protocol = shared('core.js');
const references = shared('references.js');
const referenceTransfer = shared('reference-transfer.js');
const progress = shared('progress.js');
const scheduler = shared('scheduler.js');
const { sameAcceptedReceipt } = require('./storage.cjs');
const { downloadMedia, saveMedia } = require('./media.cjs');
const { persistenceFailure, persistChecked, retryTransport } = require('./persistence-errors.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const reasons = new Set(['session_unavailable','protocol_unavailable','transport_timeout','create_unknown','node_unknown','submission_unknown','identity_mismatch','generation_failed','download_failed','storage_unknown','checkpoint_invalid','worker_error','quota_exhausted','model_access','reference_invalid','reference_upload_unavailable','reference_upload_unknown','reference_register_unknown','retry_unavailable']);
function safeReason(error) { const reason = error?.reason || error?.code || error?.message; return reasons.has(reason) ? reason : 'worker_error'; }
function safeDiagnostic(value) {
  return protocol.safeDiagnostic(value);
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

async function executeTask({ job, active, api, sessionId, registry, store, heldTargets, createAccount, publish, transferGate, referenceCache }) {
  let metricsWrite = Promise.resolve();
  const saveRequestMetrics = () => {
    if (!api.requestMetrics || !store.saveRequestMetrics) return metricsWrite;
    const value = api.requestMetrics(job.id, job.attempt);
    metricsWrite = metricsWrite.then(() => store.saveRequestMetrics(job, value)).catch(() => {});
    return metricsWrite;
  };
  const metricsTimer = setInterval(() => { void saveRequestMetrics(); }, 20000);
  const abortNetwork = () => api.abort?.();
  active.controller.signal.addEventListener('abort', abortNetwork, { once:true });
  if (active.controller.signal.aborted) abortNetwork();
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
  let pendingUploadDiagnostic,lastUploadDiagnostic;
  const serialize=referenceTransfer.createSerialQueue();
  const persist = async (value, failure) => {
    checkpoint = structuredClone(value);
    active.checkpoint = checkpoint;
    await persistChecked('checkpoint_save', () => store.saveCheckpoint(job, checkpoint));
    const diagnostic=safeDiagnostic({...pendingUploadDiagnostic,...failure?.diagnostic,referenceTimings:references.mergeReferenceTimings(lastUploadDiagnostic?.referenceTimings,failure?.diagnostic?.referenceTimings)});
    if (failure) await persistChecked('diagnostic_save', () => store.saveFailure(job, {...failure,...(diagnostic?{diagnostic}:{})}));
    await persistChecked('event_report', () => retryTransport(() => api.event(job.id, job.attempt, { phase: checkpoint.phase || 'preparing', checkpoint, ...(failure ? {reason:failure.reason}:{}),...(diagnostic?{diagnostic}:{}) }), { signal:active.controller.signal }));
    pendingUploadDiagnostic=undefined;
    // 已登记成功的参考素材记入本会话复用表；写入失败只影响以后复用，不影响原任务。
    if (checkpoint.references?.some(reference => reference?.phase === 'registered')) await store.recordReusableUploads?.(job, checkpoint).catch(() => {});
  };
  const reusedUploads = new Map();
  const reuseUpload = async reference => {
    if (referenceCache?.settings?.reuseUploads !== true) return;
    const receipt = await store.reusableUpload?.(job, reference);
    if (receipt) reusedUploads.set(reference.sha256, reference);
    return receipt;
  };
  const observeUpload = value => serialize(async () => {
    let diagnostic;
    try {diagnostic=await store.recordUploadDiagnostic(job,value);}
    catch (error) {throw persistenceFailure({diagnostic:{...safeDiagnostic(value),...safeDiagnostic(error?.diagnostic),uploadState:'journal_write_failed'}},'diagnostic_save');}
    // Attach to the next atomic original checkpoint, never replay a review phase.
    pendingUploadDiagnostic=diagnostic;
    lastUploadDiagnostic=diagnostic;
    return diagnostic;
  });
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
    if (job.sessionId !== sessionId) throw Object.assign(Error('identity_mismatch'), { reason: 'identity_mismatch' });
    try { checkpoint = await store.checkpoint(job) || checkpoint; }
    catch { checkpointReadable = false; throw Object.assign(Error('storage_unknown'), { reason: 'storage_unknown' }); }
    await guard();
    active.checkpoint = checkpoint;
    if (sameAcceptedReceipt(job, checkpoint, latestState.checkpoint)) {
      const cached = await localMedia();
      if (cached) { checkpoint.phase = 'downloading'; await serialize(()=>persist(checkpoint)); await transferGate(() => uploadMedia(cached)); return; }
    }
    // Explicit continuation keeps the original page/SDK handle. A different
    // task still receives its own page and original private session binding.
    const identity = scheduler.key(job), heldTarget = heldTargets.get(identity);
    target = heldTarget && !heldTarget.isDestroyed() ? heldTarget : await createAccount(false);
    heldTargets.delete(identity); active.target = target;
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
      return window.webContents.executeJavaScript(`(${progress.pageProgress.toString()})(${JSON.stringify(command)},${JSON.stringify({ id: job.id, attempt: job.attempt, checkpoint: cp, retrySource: job.retrySource })})`);
    };
    progressObserver = progress.createObserver({
      probe: () => readProgress(target, 'probe'),
      open: cp => createAccount(false, 'https://www.doubao.com/chat/' + cp.conversationId, 15000),
      read: (window, cp) => readProgress(window, 'read', cp),
      close: async window => { if (!window.isDestroyed()) await window.close(); },
    });
    const referencePage = async (action, input) => {
      if (target.isDestroyed()) throw Object.assign(Error('session_unavailable'), { reason: 'session_unavailable' });
      return target.webContents.executeJavaScript(`(${references.installUploadDiagnostics.toString()})(true);(${references.pageReference.toString()})(${JSON.stringify(action)},${JSON.stringify({ id: job.id, attempt: job.attempt, ...input })})`);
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
    const result = await protocol.runJob({ job, checkpoint, parallelReferences:true, serialize, request: (requestPath, body) => call('request', { path: requestPath, body }), persist, guard, sleep: delay, beforeWrite: () => call('ready', {}), authorizeWrite,
      uploadReference: (reference, requestId, authorize, dispatched) => referenceTransfer.uploadReference({ worker: api, job, reference, requestId, page: referencePage, authorize, dispatched, guard, signal:active.controller.signal, cache:referenceCache, reuse:reuseUpload,
        record:receipt=>serialize(()=>persistChecked('receipt_save',()=>store.saveReferenceReceipt(job,checkpoint,reference,receipt))),observe:observeUpload }),
      recoverReference: (reference, requestId, _cp, recoverySignal) => referenceTransfer.recoverReference({ job, reference, requestId, page:referencePage, guard, signal:recoverySignal?AbortSignal.any([recoverySignal,active.controller.signal]):active.controller.signal,
        read:()=>serialize(()=>store.referenceReceipt(job,checkpoint,reference)),record:receipt=>serialize(()=>persistChecked('receipt_save',()=>store.saveReferenceReceipt(job,checkpoint,reference,receipt))),observe:observeUpload }),
      observeProgress: cp => progressObserver.sample(cp),
      onGenerationProgress: (generationPercent, cp) => serialize(()=>api.event(job.id, job.attempt, { phase: 'generating', checkpoint: cp, generationPercent })),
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
    if (error?.reason !== 'stopped' && !active.controller.signal.aborted) {
      let reason = safeReason(error);
      const diagnostic = safeDiagnostic({...error?.diagnostic,referenceTimings:references.mergeReferenceTimings(lastUploadDiagnostic?.referenceTimings,error?.diagnostic?.referenceTimings)});
      let phase = ['attention','review','failed'].includes(error?.phase) ? error.phase : ['submission_unknown','create_unknown','node_unknown','identity_mismatch','reference_upload_unknown','reference_register_unknown'].includes(reason) ? 'review' : reason === 'generation_failed' ? 'failed' : 'attention';
      // 复用的豆包地址登记失败时作废该记录，之后同内容改为正常上传。
      if (reason === 'reference_register_unknown') for (const reference of reusedUploads.values()) await store.forgetReusableUpload?.(reference).catch(() => {});
      try { await store.saveFailure(job, { phase, reason, diagnostic }); }
      catch { reason = 'storage_unknown'; phase = 'attention'; }
      if (checkpointReadable && checkpoint.schemaVersion === 1) {
        checkpoint.phase = phase;
        await store.saveCheckpoint(job, checkpoint).catch(() => {});
      }
      await api.event(job.id, job.attempt, { phase, reason, ...(diagnostic ? { diagnostic } : {}), ...(checkpointReadable && checkpoint.schemaVersion === 1 ? { checkpoint } : {}) }).catch(() => {});
      publish({ message: error?.message==='chrome_not_installed'?'未找到 Chrome，请安装 Chrome 后在网页继续原任务。':attentionMessage(reason) });
    } else {
      publish({ message: externallyPaused ? '原任务需要在网页画布中核对或继续。' : '已结束本站等待，远端已提交生成可能继续。', taskTitle: '' });
    }
  } finally {
    clearInterval(metricsTimer);
    active.controller.signal.removeEventListener('abort', abortNetwork);
    await progressObserver?.dispose();
    if (target && !target.isDestroyed()) {
      await target.webContents.executeJavaScript(`(${protocol.pageRequest.toString()})('cancel',${JSON.stringify({ id: job.id, attempt: job.attempt })})`).catch(() => {});
      if (completed) await Promise.resolve(target.close()).catch(()=>{});
      else heldTargets.set(scheduler.key(job), target);
    }
    const latest = await api.getJob(job.id, job.attempt).catch(() => null);
    if (scheduler.releasable(latest)) {
      referenceTransfer.resources.releaseTask(job);
      if (target && !target.isDestroyed()) await Promise.resolve(target.close()).catch(()=>{});
      const heldTarget = heldTargets.get(scheduler.key(job));
      if (heldTarget && !heldTarget.isDestroyed()) await Promise.resolve(heldTarget.close()).catch(()=>{});
      heldTargets.delete(scheduler.key(job));
      await store.clearMedia(job).catch(() => {});
      await registry.release(latest).catch(() => {});
    }
    await saveRequestMetrics();
  }
}

module.exports = { executeTask };
