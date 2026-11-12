(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CanvasTaskScheduler = api;
})(globalThis, function () {
  'use strict';
  const key = job => job.id + ':' + job.attempt;
  const valid = job => /^[A-Za-z0-9_-]{1,128}$/.test(job?.id || '') && Number.isSafeInteger(job.attempt) && job.attempt > 0;
  const releasable = job => job?.reclaimable === true;
  function pendingJobs(connection) {
    const jobs = Object.values(connection?.scheduler?.pending || {});
    if (connection?.pendingJob && !jobs.some(job => key(job) === key(connection.pendingJob))) jobs.push(connection.pendingJob);
    if (jobs.some(job => !valid(job))) throw Error('local_storage_unavailable');
    return jobs;
  }
  function createRegistry({ read, write, randomId = () => crypto.randomUUID() }) {
    let queue = Promise.resolve();
    const change = action => {
      const operation = queue.then(async () => {
        const connection = await read();
        const scheduler = connection.scheduler ||= { sessionId: randomId(), workerId: randomId(), pending: {} };
        if (!/^[A-Za-z0-9_-]{16,80}$/.test(scheduler.sessionId || '') || !/^[A-Za-z0-9_-]{16,80}$/.test(scheduler.workerId || '') || !scheduler.pending || typeof scheduler.pending !== 'object' || Array.isArray(scheduler.pending)) throw Error('local_storage_unavailable');
        for (const job of pendingJobs(connection)) scheduler.pending[key(job)] = job;
        const result = await action(connection, scheduler);
        await write(connection);
        return result;
      });
      queue = operation.catch(() => {});
      return operation;
    };
    return {
      change,
      initialize: () => change((_c, s) => structuredClone(s)),
      intent: active => change((_c, s) => {
        s.claim ||= randomId();
        return { requestId: s.claim, sessionId: s.sessionId, workerId: s.workerId, active: [...active].map(value => value.split(':')[0]) };
      }),
      received: (job, session) => change((_c, s) => {
        if (job) {
          if (!valid(job) || job.sessionId !== s.sessionId) throw Error('identity_mismatch');
          s.pending[key(job)] = { id: job.id, attempt: job.attempt, sessionId: s.sessionId };
        }
        delete s.claim;
        if (session) { s.attempts = Math.max(s.attempts || 0, session.attempts || 0); s.retired = s.retired || session.retired === true; }
      }),
      submitted: job => change((_c,s) => {
        s.submissions ||= {};
        if (!valid(job) || job.sessionId !== s.sessionId) throw Error('identity_mismatch');
        if (!s.submissions[key(job)]) {
          s.submissions[key(job)] = true;
          s.attempts = Math.min(2,(s.attempts || 0)+1);
          s.retired = s.retired || s.attempts >= 2;
        }
      }),
      release: job => change((c, s) => {
        if (!valid(job) || !releasable(job)) return false;
        delete s.pending[key(job)];
        if (c.pendingJob && key(c.pendingJob) === key(job)) delete c.pendingJob;
        return true;
      }),
      replaceConnection: value => change(c => Object.assign(c, value)),
    };
  }

  // 领取只等待本地持久绑定，不等待视频完成。每项独立执行并保留原会话。
  function createRunner({ registry, claim, run, enabled, reconcile = async () => {}, onState = () => {}, capacity = 2 }) {
    if (capacity !== 2) throw Error('invalid_capacity');
    const active = new Map();
    let claiming = false;
    return {
      active,
      get claiming() { return claiming; },
      async tick() {
        if (claiming || !enabled()) return;
        claiming = true;
        try {
          await reconcile();
          while (active.size < capacity && enabled()) {
            const intent = await registry.intent(active.keys());
            const result = await claim(intent);
            const job = result?.job || null;
            await registry.received(job, result?.session);
            onState({ activeCount: active.size, session: result?.session });
            if (!job) break;
            const identity = key(job);
            if (active.has(identity)) break;
            const state = { job, controller: new AbortController() };
            active.set(identity, state);
            // 捕获单项失败，不能让一个任务中断其他任务或领取循环。
            state.promise = Promise.resolve().then(() => run(job, state)).catch(() => {}).finally(() => {
              active.delete(identity);
              onState({ activeCount: active.size });
            });
            onState({ activeCount: active.size });
          }
        } finally { claiming = false; }
      },
      abort() { for (const state of active.values()) state.controller.abort(); },
    };
  }

  function createGate(limit) {
    let count = 0;
    const waiting = [];
    return async function gate(action) {
      if (count >= limit) await new Promise(resolve => waiting.push(resolve));
      else count++;
      try { return await action(); }
      finally { const next = waiting.shift(); if (next) next(); else count--; }
    };
  }
  // 迟到的完成回执或重启后的已保存任务不再被领取，单独核对并回收本地资源。
  async function reconcileJobs({ connection, active, getJob, cleanup, registry }) {
    for (const pending of pendingJobs(connection)) {
      if (active.has(key(pending))) continue;
      try {
        const latest = await getJob(pending);
        if (!latest || latest.id !== pending.id || latest.attempt !== pending.attempt || !releasable(latest)) continue;
        await cleanup(pending,latest);
        await registry.release(latest);
      } catch { /* 核对或回收失败保留原登记，下次只读重试。 */ }
    }
  }
  return { key, pendingJobs, releasable, createRegistry, createRunner, createGate, reconcileJobs };
});
