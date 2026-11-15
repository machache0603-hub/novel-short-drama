(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CanvasWorkerClient = api;
})(globalThis, function () {
  'use strict';
  const error = reason => Object.assign(new Error(reason), { reason, code: reason });
  function normalizeBase(value) {
    let url; try { url = new URL(value); } catch { throw error('protocol_unavailable'); }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw error('protocol_unavailable');
    return url.origin;
  }
  function createClient(options) {
    const base = normalizeBase(options.baseUrl), fetcher = options.fetch || globalThis.fetch;
    const controller = new AbortController();
    const requestSignal = timeout => AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
    let token = options.token || '';
    const call = async (path, method, body, attempt, raw) => {
      const headers = { Accept: 'application/json' };
      if (options.referencesVersion === 1) headers['X-Canvas-References-Version'] = '1';
      if (options.retryVersion === 1) headers['X-Canvas-Retry-Version'] = '1';
	  if (options.sessionId) headers['X-Canvas-Session-ID'] = options.sessionId;
	  if (options.workerId) headers['X-Canvas-Worker-ID'] = options.workerId;
      if (/^\d+\.\d+\.\d+$/.test(options.version || '')) headers['X-Canvas-Client-Version'] = options.version;
      if (token) headers.Authorization = 'Bearer ' + token;
      if (attempt != null) headers['X-Canvas-Job-Attempt'] = String(attempt);
      if (body != null) headers['Content-Type'] = raw || 'application/json';
      let response;
      try { response = await fetcher(base + path, { method, headers, body: body == null ? undefined : raw ? body : JSON.stringify(body), credentials: 'omit', redirect: 'error', signal: requestSignal(raw ? 180000 : 30000) }); }
      catch { throw error('transport_timeout'); }
      let value; try { value = await response.json(); } catch { throw error('protocol_unavailable'); }
      if (!response.ok || value.code !== 0) {
        const diagnostic = { httpStatus: response.status };
        if (Number.isSafeInteger(value.code)) diagnostic.businessCode = value.code;
        throw Object.assign(error(response.status === 401 || response.status === 403 ? 'session_unavailable' : 'worker_error'), { diagnostic });
      }
      return value.data;
    };
    const jobPath = id => '/api/canvas-video/jobs/' + encodeURIComponent(id);
    const reference = async (id, attempt, ref) => {
      const maximum = ref?.kind === 'image' ? 20 * 1024 * 1024 : ref?.kind === 'video' ? 100 * 1024 * 1024 : 0;
      if (!maximum || !Number.isSafeInteger(ref.size) || ref.size < 1 || ref.size > maximum || !/^[a-f0-9]{64}$/.test(ref.sha256 || '')) throw error('reference_invalid');
      let response;
      try { response = await fetcher(base + jobPath(id) + '/references/' + encodeURIComponent(ref.assetId), { headers: { Authorization: 'Bearer ' + token, 'X-Canvas-Job-Attempt': String(attempt), ...(options.sessionId ? { 'X-Canvas-Session-ID': options.sessionId } : {}), ...(options.workerId ? { 'X-Canvas-Worker-ID': options.workerId } : {}), ...(options.referencesVersion === 1 ? { 'X-Canvas-References-Version': '1' } : {}), ...(/^\d+\.\d+\.\d+$/.test(options.version || '') ? { 'X-Canvas-Client-Version': options.version } : {}) }, credentials: 'omit', redirect: 'error', signal: requestSignal(180000) }); }
      catch { throw error('transport_timeout'); }
      if (!response.ok || Number(response.headers.get('content-length') || ref.size) !== ref.size || response.headers.get('content-type')?.split(';')[0] !== ref.mime || !response.body) throw error('reference_invalid');
      const reader = response.body.getReader(), bytes=new Uint8Array(ref.size); let size = 0;
      try {
        for (;;) { const { done, value } = await reader.read(); if (done) break; if (size+value.length > ref.size) { await reader.cancel(); throw error('reference_invalid'); } bytes.set(value,size);size+=value.length; }
      } finally { reader.releaseLock(); }
      if (size !== ref.size) throw error('reference_invalid');
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
      if (hash !== ref.sha256) throw error('reference_invalid');
      return bytes;
    };
    return {
      abort: () => controller.abort(),
      async pair(details) { const value = await call('/api/canvas-video/pair', 'POST', details); if (!value?.token || !value.deviceId) throw error('protocol_unavailable'); token = value.token; return value; },
      claim: () => call('/api/canvas-video/claim', 'POST'),
      claimNext: request => call('/api/canvas-video/claim-next', 'POST', request),
      profiles: () => call('/api/canvas-video/profiles', 'GET'),
      acquireProfile: request => call('/api/canvas-video/profiles/acquire', 'POST', request),
      cleanupProfile: (id, confirm = false) => call('/api/canvas-video/profiles/' + encodeURIComponent(id) + '/cleanup', 'POST', { confirm }),
      getJob: (id, attempt) => call(jobPath(id), 'GET', null, attempt),
      event: (id, attempt, event) => call(jobPath(id) + '/events', 'POST', event, attempt),
      permit: (id, attempt, stage) => call(jobPath(id) + '/permit', 'POST', { stage }, attempt),
      reference,
      upload: (id, attempt, bytes, mime) => call(jobPath(id) + '/result', 'POST', bytes, attempt, mime || 'video/mp4'),
    };
  }
  return { createClient, normalizeBase };
});
