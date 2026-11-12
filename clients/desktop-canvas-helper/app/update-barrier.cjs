'use strict';
const { pendingJobs } = require('./storage.cjs');

// Freeze new claims synchronously, then inspect durable identity. A late claim
// still belongs to its original task and must finish through the normal runner.
function createUpdateBarrier({ freeze, activity, readConnection, currentConnection, getJob }) {
  const busy = () => {
    const state = activity();
    if (state.active) return 'task_active';
    if (state.claimInFlight) return 'claim_in_flight';
    if (state.pairInFlight) return 'pairing_in_flight';
    return null;
  };
  return async function installBlocker() {
    freeze();
    let reason = busy();
    if (reason) return reason;
    let saved;
    try { saved = await readConnection(); } catch { return 'storage_unknown'; }
    if (!saved || typeof saved !== 'object') return 'storage_unknown';
    reason = busy();
    if (reason) return reason;
    const current = currentConnection();
    if (['token', 'baseUrl', 'deviceId'].some(key => (saved[key] || '') !== (current[key] || ''))) return 'connection_unknown';
    let jobs;
    try { jobs = pendingJobs(saved); if (JSON.stringify(jobs) !== JSON.stringify(pendingJobs(current))) return 'storage_unknown'; }
    catch { return 'storage_unknown'; }
    if (saved.scheduler?.claim || current.scheduler?.claim) return 'claim_in_flight';
    for (const pending of jobs) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(pending.id || '') || !Number.isSafeInteger(pending.attempt) || pending.attempt < 1) return 'storage_unknown';
    let job;
    try { job = await getJob(pending.id, pending.attempt); } catch { return 'state_unknown'; }
    reason = busy();
    if (reason) return reason;
    if (!job || job.id !== pending.id || job.attempt !== pending.attempt) return 'state_unknown';
    if (['attention', 'review'].includes(job.phase)) return 'pending_review';
    if (job.reclaimable === false) return 'pending_review';
    if (!['done', 'failed', 'stopped'].includes(job.phase)) return 'pending_task';
    }
    return null;
  };
}
module.exports = { createUpdateBarrier };
