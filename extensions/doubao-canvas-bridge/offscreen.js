'use strict';
const LIMIT = 200 * 1024 * 1024;
const transfers = new Map();
let transferQueue = Promise.resolve();
function database() { return new Promise((resolve, reject) => { const request = indexedDB.open('canvas-protocol-results-v1', 1); request.onupgradeneeded = () => request.result.createObjectStore('media'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(Error('storage_unknown')); }); }
async function cached(key, value) {
  const db = await database();
  try { return await new Promise((resolve, reject) => { const transaction = db.transaction('media', value === undefined ? 'readonly' : 'readwrite'); const store = transaction.objectStore('media'); const request = value === undefined ? store.get(key) : value === null ? store.delete(key) : store.put(value, key); let result; request.onsuccess = () => { result = request.result; }; transaction.oncomplete = () => resolve(result); transaction.onerror = transaction.onabort = () => reject(Error('storage_unknown')); }); }
  finally { db.close(); }
}
async function checkCacheCapacity() {
  const db = await database();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('media', 'readonly'), store = tx.objectStore('media');
      let size = 0, count = 0, full = false;
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) { size += cursor.value.blob?.size || 0; count++; cursor.continue(); return; }
        // 为新成片预留上限；所有未确认成片固定保留，满额只等待。
        full = size + LIMIT > 2*LIMIT || count >= 4;
      };
      tx.oncomplete = () => full ? reject(Error('storage_unknown')) : resolve(); tx.onerror = tx.onabort = () => reject(Error('storage_unknown'));
    });
  } finally { db.close(); }
}
async function download(source) {
  let url = CanvasProtocol.safeMediaUrl(source); if (!url) throw Error('download_failed');
  for (let count = 0; count < 5; count++) {
    const origin = new URL(url).origin;
    const allowed = await chrome.runtime.sendMessage({ target: 'canvas-worker', type: 'media-permission', origin });
    if (!allowed?.ok) throw Error('media_permission');
    const response = await fetch(url, { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(180000) });
    if (response.status >= 300 && response.status < 400) { url = CanvasProtocol.safeMediaUrl(new URL(response.headers.get('location') || '', url).href); if (!url) throw Error('download_failed'); continue; }
    if (!response.ok || Number(response.headers.get('content-length') || 0) > LIMIT) throw Object.assign(Error('download_failed'), { diagnostic: { httpStatus: response.status } });
    const reader = response.body.getReader(); const parts = []; let length = 0;
    try { while (true) { const value = await reader.read(); if (value.done) break; length += value.value.length; if (length > LIMIT) throw Error('download_failed'); parts.push(value.value); } }
    finally { reader.releaseLock(); }
    const blob = new Blob(parts);
    const format = CanvasProtocol.validateMediaBytes(new Uint8Array(await blob.arrayBuffer()));
    return { blob: new Blob([blob], { type: format.mime }), mime: format.mime };
  }
  throw Error('download_failed');
}
async function transfer(input) {
  const key = input.baseUrl + ':' + input.deviceId + ':' + input.job.id + ':' + input.job.attempt;
  const api = CanvasWorkerClient.createClient({ baseUrl: input.baseUrl, token: input.token, fetch, version: input.clientVersion, referencesVersion: 1, retryVersion: 1, sessionId: input.sessionId, workerId: input.workerId });
  let media = await cached(key);
  if (!media) { await checkCacheCapacity(); media = { ...await download(input.mediaUrl), savedAt: Date.now() }; await cached(key, media); }
  const latest = await api.getJob(input.job.id, input.job.attempt);
  if (!latest || latest.attempt !== input.job.attempt || ['stopped','failed'].includes(latest.phase) || latest.stopRequested) { if (latest?.reclaimable === true) await cached(key, null); throw Error('stopped'); }
  if (['attention','review'].includes(latest.phase)) throw Error('stopped');
  if (latest.phase !== 'done') {
    try { await api.upload(input.job.id, input.job.attempt, media.blob, media.mime); }
    catch (error) { if ((await api.getJob(input.job.id, input.job.attempt).catch(() => null))?.phase !== 'done') throw error; }
  }
  await cached(key, null);
  return true;
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.target !== 'canvas-transfer') return;
  if (message.type === 'cleanup') {
    (async()=>{
      const api=CanvasWorkerClient.createClient({baseUrl:message.baseUrl,token:message.token,fetch,version:message.clientVersion,referencesVersion:1,retryVersion:1,sessionId:message.sessionId,workerId:message.workerId});
      const latest=await api.getJob(message.job?.id,message.job?.attempt);
      if(!latest?.reclaimable||latest.id!==message.job?.id||latest.attempt!==message.job?.attempt)throw Error('state_unknown');
      await cached(message.baseUrl+':'+message.deviceId+':'+message.job.id+':'+message.job.attempt,null);
      return {ok:true};
    })().then(respond,()=>respond({ok:false}));
    return true;
  }
  if (message.type === 'has-cache') {
    cached(message.baseUrl + ':' + message.deviceId + ':' + message.job?.id + ':' + message.job?.attempt).then(value => respond({ ok: true, exists: !!value }), () => respond({ ok: false }));
    return true;
  }
  if (message.type !== 'transfer') return;
  const key = message.baseUrl + ':' + message.deviceId + ':' + message.job?.id + ':' + message.job?.attempt;
  if (!transfers.has(key)) {
    const operation = transferQueue.then(() => transfer(message));
    transferQueue = operation.catch(() => {});
    transfers.set(key, operation.finally(() => transfers.delete(key)));
  }
  transfers.get(key).then(() => respond({ ok: true }), error => respond({ ok: false, reason: ['stopped','media_permission','storage_unknown'].includes(error.message) ? error.message : 'download_failed', ...(CanvasProtocol.safeDiagnostic(error.diagnostic) ? { diagnostic: CanvasProtocol.safeDiagnostic(error.diagnostic) } : {}) }));
  return true;
});
