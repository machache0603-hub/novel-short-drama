(function (root, factory) {
  const value = factory();
  if (typeof module === 'object' && module.exports) module.exports = value;
  else root.CanvasProtocolProgress = value;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  // 保留旧夹具与旧接入的读取兼容；新 EXE 和桥接使用服务端估算，不再创建观察页。

  // Self-contained MAIN-world reader. It never submits, retries, changes a
  // draft, or creates a canvas. Only the exact original native overlay counts.
  function pageProgress(command, input) {
    const unknown = { state: 'unavailable' };
    try {
      const cp = input?.checkpoint;
      const valid = value => typeof value === 'string' && /^[\w:-]{1,256}$/.test(value);
      const marker = input?.retrySource?.marker ?? input?.id + ':' + input?.attempt;
      if (!valid(marker)) return unknown;
      const titleId = input?.retrySource ? marker.slice(0, marker.lastIndexOf(':')) : input?.id;
      if (location.origin !== 'https://www.doubao.com' || !valid(input?.id) || !Number.isSafeInteger(input?.attempt) || input.attempt < 1) return unknown;
      const visible = el => !!el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[aria-hidden="true"],[inert]');
      const surfaces = [...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(visible);
      function authenticated() {
        if ([...document.querySelectorAll('button,[role="button"]')].some(el => visible(el) && /^(登录|登录豆包|立即登录)$/.test((el.getAttribute('aria-label') || el.innerText || '').trim()))) return false;
        const runtimes = new Set();
        for (const chunk of [...new Set([globalThis.__LOADABLE_LOADED_CHUNKS__, globalThis.rspackChunkapp_flow_chat].filter(Array.isArray))]) {
          let runtime;
          chunk.push([['mojian-progress-read-' + crypto.randomUUID()], {}, value => { runtime = value; }]);
          if (typeof runtime === 'function' && runtime.m) runtimes.add(runtime);
        }
        if (runtimes.size !== 1) return false;
        const runtime = [...runtimes][0], modules = Object.entries(runtime.m);
        if (modules.length > 20000) return false;
        const matches = modules.filter(([, fn]) => {
          const code = String(fn);
          return code.includes('.getState().userInfo') && code.includes('user_id_str') && code.includes('isUserInfoLoaded') && code.includes('.subscribe(');
        });
        if (!matches.length || matches.length > 16) return false;
        const accounts = new Set();
        for (const [id] of matches) {
          const exported = runtime(id);
          for (const fn of typeof exported === 'function' ? [exported] : Object.values(exported || {})) {
            if (typeof fn !== 'function' || fn.length !== 0) continue;
            const code = String(fn);
            if (!code.includes('.getState().userInfo') || !code.includes('user_id_str') || /setState|subscribe|useState|useEffect/.test(code)) continue;
            const account = fn();
            if (typeof account === 'string' && /^\d{1,64}$/.test(account) && account !== '0') accounts.add(account);
          }
        }
        return accounts.size === 1;
      }
      if (command === 'probe') {
        // Guest generation remains on the existing transport page. Opening a
        // guest conversation can trigger the provider's logout navigation.
        return { state: authenticated() ? 'can_open' : 'unavailable' };
      }
      if (!cp || cp.jobId !== input.id || cp.attempt !== input.attempt || cp.submission !== 'accepted' || ![cp.conversationId, cp.workspaceId, cp.itemId, cp.requestId, cp.taskIds?.canvas_id, cp.taskIds?.canvas_sub_id].every(valid) || location.pathname !== '/chat/' + cp.conversationId) return unknown;
      if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(visible)) return unknown;
      if (!surfaces.length && command === 'read') {
        if (!authenticated()) return unknown;
        const key = input.id + ':' + input.attempt;
        const previous = globalThis.__mojianCanvasProgressOpenV1;
        if (previous?.key === key) return unknown;
        const blocks = [...document.querySelectorAll('[data-plugin-identifier]')].filter(el => visible(el) && /^block_type:10030\s*\|\s*artifact_block\.resource_type:16$/.test(el.getAttribute('data-plugin-identifier')));
        const entries = blocks.flatMap(el => [...el.querySelectorAll('button,[role="button"]')]).filter(el => visible(el) && (el.innerText || '').includes(titleId) && !el.disabled && el.getAttribute('aria-disabled') !== 'true');
        if (blocks.length !== 1 || entries.length !== 1) return unknown;
        globalThis.__mojianCanvasProgressOpenV1 = { key };
        entries[0].click();
        return unknown;
      }
      if (command !== 'read' || surfaces.length !== 1) return unknown;
      const surface = surfaces[0], environments = new Set();
      for (let fiber = surface[Object.keys(surface).find(key => key.startsWith('__reactFiber$'))], depth = 0; fiber && depth < 30; fiber = fiber.return, depth++) {
        for (let dep = fiber.dependencies?.firstContext; dep; dep = dep.next) {
          const env = dep.memoizedValue;
          if (env?.runtime?.getStatus && env.binding?.getProjectionState) environments.add(env);
        }
      }
      if (environments.size !== 1) return unknown;
      const env = [...environments][0], projection = env.binding.getProjectionState();
      if (env.runtime.key?.canvasId !== cp.workspaceId || projection.key?.canvasId !== cp.workspaceId || projection.status?.phase !== 'ready') return unknown;
      const item = projection.document?.itemsById?.[cp.itemId];
      if (!item || item.id !== cp.itemId || item.kind !== 'video' || item.ext?.mojian_canvas_protocol_v1 !== marker) return unknown;
      const nodes = [...surface.querySelectorAll('.react-flow__node[data-id]')].filter(el => el.dataset.id === cp.itemId && visible(el));
      if (nodes.length !== 1) return unknown;
      const node = nodes[0], resources = [...node.querySelectorAll('[data-canvas-open-resource-id]')].filter(el => el.dataset.canvasOpenResourceId === 'video:' + cp.itemId);
      if (resources.length !== 1 || ['failed','error','ready','done','completed','succeeded'].includes(resources[0].dataset.canvasGenerationState) || [...node.querySelectorAll('video,video source')].some(el => el.currentSrc || el.src)) return unknown;
      const statuses = [...node.querySelectorAll('[data-canvas-loading-transition="loading"] [role="status"]')].filter(visible);
      if (statuses.length !== 1 || statuses[0].getAttribute('aria-label') !== '正在生成视频') return unknown;
      const loading = statuses[0], values = [...loading.innerText.matchAll(/(?<![\w.+-])(\d{1,3}(?:\.\d+)?)\s*[%％]/gu)].map(match => Number(match[1]));
      for (const bar of [...loading.querySelectorAll('[role="progressbar"],progress')].filter(visible)) {
        const raw = bar.getAttribute(bar.tagName === 'PROGRESS' ? 'value' : 'aria-valuenow');
        if (raw != null && raw.trim() !== '' && Number(bar.getAttribute('aria-valuemin') ?? 0) === 0 && Number(bar.getAttribute(bar.tagName === 'PROGRESS' ? 'max' : 'aria-valuemax') ?? 100) === 100) values.push(Number(raw));
      }
      if (!values.length || !values.every(value => Number.isFinite(value) && value >= 0 && value <= 100 && value === values[0])) return unknown;
      return { state: 'observed', generationPercent: values[0], workspaceId: cp.workspaceId, itemId: cp.itemId };
    } catch { return unknown; }
  }

  // A separate page cannot interrupt the pending writer. Opening is lazy and
  // best effort; neither a slow load nor missing UI delays document polling.
  function createObserver({ probe, open, read, close, now = Date.now }) {
    let source, opening, reading, disposed = false, nextProbe = 0;
    return {
      async sample(checkpoint) {
        if (disposed) return undefined;
        if (!source) {
          if (!opening && now() >= nextProbe) {
            nextProbe = now() + 15000;
            opening = (async () => {
              if ((await probe())?.state !== 'can_open' || disposed) return;
              const page = await open(checkpoint);
              if (disposed) await close(page); else source = page;
            })().catch(() => {}).finally(() => { opening = undefined; });
          }
          return undefined;
        }
        if (reading) return undefined;
        let timer;
        try {
          const pending = Promise.resolve().then(() => read(source, checkpoint));
          reading = pending;
          void pending.finally(() => { if (reading === pending) reading = undefined; }).catch(() => {});
          const result = await Promise.race([pending, new Promise(resolve => { timer = setTimeout(resolve, 1500); })]);
          if (!disposed && result?.state === 'observed' && result.workspaceId === checkpoint.workspaceId && result.itemId === checkpoint.itemId && typeof result.generationPercent === 'number' && Number.isFinite(result.generationPercent) && result.generationPercent >= 0 && result.generationPercent <= 100) return result.generationPercent;
        } catch { /* Missing progress never changes generation or submission. */ }
        finally { clearTimeout(timer); }
        return undefined;
      },
      async dispose() {
        disposed = true;
        if (source) { const page = source; source = undefined; await close(page).catch(() => {}); }
      },
    };
  }
  return { pageProgress, createObserver };
});
