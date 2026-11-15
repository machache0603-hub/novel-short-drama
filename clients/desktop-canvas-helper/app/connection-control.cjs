'use strict';
const { validateBaseUrl } = require('./storage.cjs');
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const failure = code => Object.assign(Error(code), { code });

// A maintenance fence invalidates delayed starts and waits for their original
// server responses before issuing stop. It never retries a write or claim.
function createStartFence(){
  let generation=0;const pending=new Set();
  return {
    get busy(){return pending.size>0;},
    freeze(){generation++;},
    async settle(){while(pending.size)await Promise.allSettled([...pending]);},
    run(operation){
      const original=generation,assertCurrent=()=>{if(original!==generation)throw failure('update_installing');};
      const promise=Promise.resolve().then(()=>{assertCurrent();return operation(assertCurrent);});pending.add(promise);
      promise.then(()=>pending.delete(promise),()=>pending.delete(promise));return promise;
    },
  };
}

// A device token authorizes only its original connection. No website session,
// pairing code, Cookie or token is ever included in returned diagnostics.
function createConnectionControl(connection, { fetch = globalThis.fetch, version = '' } = {}) {
  const base = validateBaseUrl(connection.baseUrl);
  if (!validId(connection.deviceId) || typeof connection.token !== 'string' || !connection.token) throw failure('connection_unknown');
  const call = async action => {
    let response;
    try {
      response = await fetch(base + '/api/canvas-video/connection' + (action ? '/' + action : ''), {
        method:action ? 'POST' : 'GET', credentials:'omit', redirect:'error',
        headers:{ Accept:'application/json', Authorization:'Bearer ' + connection.token,
          ...(action ? {'Content-Type':'application/json'} : {}), ...(version ? {'X-Canvas-Client-Version':version} : {}) },
        body:action ? '{}' : undefined, signal:AbortSignal.timeout(30000)
      });
    } catch { throw failure('connection_unavailable'); }
    if (response.status === 404 || response.status === 405) throw failure('connection_control_unavailable');
    if (response.status === 401 || response.status === 403) throw failure('connection_expired');
    let packet;
    try { packet = await response.json(); } catch { throw failure('connection_unavailable'); }
    const value = packet?.data;
    if (!response.ok || packet?.code !== 0 || !value || value.deviceId !== connection.deviceId || !['active','paused','revoked'].includes(value.state) || !Array.isArray(value.pendingJobs) || !Number.isSafeInteger(value.unsettledJobCount) || value.unsettledJobCount < 0 || typeof value.canForget !== 'boolean') throw failure('connection_unavailable');
    return value;
  };
  return Object.freeze({ inspect:() => call(''), stop:() => call('stop'), start:() => call('start'), disconnect:() => call('disconnect') });
}

// Freeze before requesting the server fence. Never replay an old claim to find
// out whether it succeeded: stopping is separate from claiming or generation.
function createStopAndInstall({ freeze, connections, stop, abort, settle, preserve, archive, install, notify = () => {} }) {
  let running;
  return () => {
    if (running) return running;
    running = (async () => {
      freeze(); notify('正在停止本机关联任务并保留原记录…');
      const rows = await connections(), seen = new Map(), stopped = [];
      for (const row of rows) {
        const key = validateBaseUrl(row.connection.baseUrl) + ':' + row.connection.deviceId;
        if (seen.has(key)) {
          if (seen.get(key) !== row.connection.token) throw failure('connection_unknown');
          continue;
        }
        seen.set(key, row.connection.token);
        try {
          const result = await stop(row.connection);
          if (!['paused','revoked'].includes(result?.state) || result.deviceId !== row.connection.deviceId || !Array.isArray(result.pendingJobs) || result.pendingJobs.length || result.pendingJobCount > 0) throw failure('connection_unavailable');
          stopped.push({ ...row, result });
        } catch (error) {
          // Already replaced credentials cannot authorize a new write. Preserve
          // their dormant local records; never turn a network error into success.
          if (!(row.retained && error?.code === 'connection_expired')) throw error;
          stopped.push({ ...row, result:{deviceId:row.connection.deviceId,state:'expired',canForget:false} });
        }
      }
      await abort(); await settle();
      const saved = await preserve();
      if (typeof saved?.verify !== 'function') throw failure('storage_unknown');
      await saved.verify();
      await archive(stopped);
      notify('本机关联任务已停止，正在核验备份并安装；上游已受理的生成可能继续。');
      return install(stopped);
    })().finally(() => { running = undefined; });
    return running;
  };
}
module.exports = { createConnectionControl, createStopAndInstall, createStartFence };
