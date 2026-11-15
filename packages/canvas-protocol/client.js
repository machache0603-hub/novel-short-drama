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
    const referenceIdleMs = Number.isSafeInteger(options.referenceIdleMs) && options.referenceIdleMs > 0 ? options.referenceIdleMs : 60000;
    const referenceTotalMs = Number.isSafeInteger(options.referenceTotalMs) && options.referenceTotalMs > 0 ? options.referenceTotalMs : 900000;
    let token = options.token || '';
    // 仅本机诊断：封闭操作名与数字，不保存路径、请求体或凭据。
    const timings = new Map();
    const clock = () => globalThis.performance?.now() ?? Date.now();
    const metricKey = (id, attempt) => id + ':' + attempt;
    const measured = async (id, attempt, operation, request) => {
      const started = clock(); let failed = false;
      try { return await request(); } catch (error) { failed = true; throw error; }
      finally {
        const key = metricKey(id, attempt), metrics = timings.get(key) || {};
        const value = metrics[operation] ||= { count: 0, totalMs: 0, maxMs: 0, failures: 0 };
        const elapsed = Math.max(0, Math.round(clock() - started));
        value.count++; value.totalMs += elapsed; value.maxMs = Math.max(value.maxMs, elapsed); value.failures += Number(failed);
        timings.set(key, metrics);
      }
    };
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
    const reference = async (id, attempt, ref, downloadSignal = controller.signal) => {
      const maximum = ref?.kind === 'image' ? 20 * 1024 * 1024 : ref?.kind === 'video' ? 100 * 1024 * 1024 : 0;
      if (!maximum || !Number.isSafeInteger(ref.size) || ref.size < 1 || ref.size > maximum || !/^[a-f0-9]{64}$/.test(ref.sha256 || '')) throw error('reference_invalid');
      // 大文件按“是否仍在收到数据”判断超时：连续 idle 毫秒无新数据才中止，另有总时长上限防止无限挂起。
      const idle = new AbortController(); let idleTimer;
      const touch = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => idle.abort(), referenceIdleMs); };
      // EXE 内容缓存可传入共享下载的独立 signal；旧调用仍由本任务的 abort() 取消。
      const signal = AbortSignal.any([downloadSignal, idle.signal, AbortSignal.timeout(referenceTotalMs)]);
      let response;
      touch();
      try {
        try { response = await fetcher(base + jobPath(id) + '/references/' + encodeURIComponent(ref.assetId), { headers: { Authorization: 'Bearer ' + token, 'X-Canvas-Job-Attempt': String(attempt), ...(options.sessionId ? { 'X-Canvas-Session-ID': options.sessionId } : {}), ...(options.workerId ? { 'X-Canvas-Worker-ID': options.workerId } : {}), ...(options.referencesVersion === 1 ? { 'X-Canvas-References-Version': '1' } : {}), ...(/^\d+\.\d+\.\d+$/.test(options.version || '') ? { 'X-Canvas-Client-Version': options.version } : {}) }, credentials: 'omit', redirect: 'error', signal }); }
        catch { throw error('transport_timeout'); }
        touch();
        if (!response.ok || Number(response.headers.get('content-length') || ref.size) !== ref.size || response.headers.get('content-type')?.split(';')[0] !== ref.mime || !response.body) throw error('reference_invalid');
        const reader = response.body.getReader(), bytes=new Uint8Array(ref.size); let size = 0;
        // 中止时主动结束读取，避免底层连接不响应信号时一直挂起。
        let cancellation;
        const stop = () => cancellation ||= reader.cancel().catch(() => {});
        signal.addEventListener('abort', stop, { once: true });
        if (signal.aborted) stop();
        try {
          for (;;) {
            if (signal.aborted) throw error('transport_timeout');
            let chunk;
            try { chunk = await reader.read(); } catch { throw error('transport_timeout'); }
            if (signal.aborted) throw error('transport_timeout');
            const { done, value } = chunk; if (done) break; touch();
            if (size+value.length > ref.size) { await stop(); throw error('reference_invalid'); } bytes.set(value,size);size+=value.length;
          }
        } finally { signal.removeEventListener('abort', stop); try { await cancellation; } finally { reader.releaseLock(); } }
        if (size !== ref.size) throw error('reference_invalid');
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
        if (hash !== ref.sha256) throw error('reference_invalid');
        return bytes;
      } finally { clearTimeout(idleTimer); }
    };
    return {
      abort: () => controller.abort(),
      async pair(details) { const value = await call('/api/canvas-video/pair', 'POST', details); if (!value?.token || !value.deviceId) throw error('protocol_unavailable'); token = value.token; return value; },
      claim: () => call('/api/canvas-video/claim', 'POST'),
      claimNext: request => call('/api/canvas-video/claim-next', 'POST', request),
      profiles: () => call('/api/canvas-video/profiles', 'GET'),
      acquireProfile: request => call('/api/canvas-video/profiles/acquire', 'POST', request),
      cleanupProfile: (id, confirm = false) => call('/api/canvas-video/profiles/' + encodeURIComponent(id) + '/cleanup', 'POST', { confirm }),
      getJob: (id, attempt) => measured(id, attempt, 'getJob', () => call(jobPath(id), 'GET', null, attempt)),
      event: (id, attempt, event) => measured(id, attempt, 'events', () => call(jobPath(id) + '/events', 'POST', event, attempt)),
      permit: (id, attempt, stage) => measured(id, attempt, 'permit', () => call(jobPath(id) + '/permit', 'POST', { stage }, attempt)),
      reference: (id, attempt, ref, signal) => measured(id, attempt, 'reference', () => reference(id, attempt, ref, signal)),
      requestMetrics: (id, attempt) => structuredClone(timings.get(metricKey(id, attempt)) || {}),
      upload: (id, attempt, bytes, mime) => call(jobPath(id) + '/result', 'POST', bytes, attempt, mime || 'video/mp4'),
    };
  }
  return { createClient, normalizeBase };
});
