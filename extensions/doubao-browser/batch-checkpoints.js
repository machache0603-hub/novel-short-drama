// A claim can switch among prepared nodes. Keep each node's upload/submit
// intents atomically with the active checkpoint; never evict unfinished work.
export const checkpointKey = job => `${job?.id || job?.jobId}:${job?.attempt || 0}`
// Persist ownership metadata, not another copy of every prompt and payload.
// Full drafts are fetched for the active window and discarded after that round.
export function checkpointJob(job) {
  const { id, attempt, pool, phase, deviceId, workflowId, submissionStarted, sessionUrl, retryOf, canvasCache, target } = job
  const batch = job.batch && { id: job.batch.id, order: job.batch.order, resume: job.batch.resume, command: job.batch.command }
  return { id, attempt, pool, phase, deviceId, workflowId, submissionStarted, sessionUrl, retryOf, canvasCache, target, batch, references: job.references?.map(({ assetId, sha256 }) => ({ assetId, sha256 })) || [] }
}
// A cancelled batch may never be claimed again. Reconcile a bounded number of
// archived jobs so its finished checkpoints do not fill the next batch's slots.
export async function pruneBatchCheckpoints(snapshot, job, readJob) {
  const checkpoints = { ...snapshot.batchCheckpoints }
  const candidates = Object.entries(checkpoints)
    .filter(([, value]) => value.batchId !== job?.batch?.id && value.local?.jobId !== snapshot.currentJob?.id)
    .sort((a, b) => (a[1].checkedAt || 0) - (b[1].checkedAt || 0)).slice(0, 8)
  for (let offset = 0; offset < candidates.length; offset += 4) {
    await Promise.all(candidates.slice(offset, offset + 4).map(async ([key, value]) => {
      checkpoints[key] = { ...value, checkedAt: Date.now() }
      try {
        const state = await readJob({ id: value.local.jobId, attempt: value.local.attempt || 0 })
        if (state?.id === value.local.jobId && ['done', 'failed', 'stopped'].includes(state.phase)) delete checkpoints[key]
      } catch { /* No proof of completion: keep the original intent. */ }
    }))
  }
  return checkpoints
}
export function switchCheckpoint(snapshot, job, previousEnded = false) {
  const checkpoints = { ...snapshot.batchCheckpoints }
  const previous = snapshot.currentJob
  if (previous?.batch && snapshot.local?.jobId === previous.id) {
    const key = checkpointKey(previous)
    if (previousEnded) delete checkpoints[key]
    else checkpoints[key] = { ...checkpoints[key], job: checkpointJob(previous), local: snapshot.local, canvasCreation: snapshot.canvasCreation, batchId: previous.batch.id }
  }
  let local = snapshot.local, canvasCreation = snapshot.canvasCreation
  if (job && (local?.jobId !== job.id || (local.attempt || 0) !== (job.attempt || 0))) {
    const saved = checkpoints[checkpointKey(job)]
    local = saved?.local || { jobId: job.id, attempt: job.attempt }
    canvasCreation = saved?.canvasCreation || (job.batch ? null : snapshot.canvasCreation)
  }
  if (job?.batch) {
    const key = checkpointKey(job)
    if (!checkpoints[key] && Object.keys(checkpoints).length >= 128) throw Error('preparation_storage')
    checkpoints[key] = { ...checkpoints[key], job: checkpointJob(job), local, canvasCreation, batchId: job.batch.id }
    if ((local.batchResume || 0) < (job.batch.resume || 0) && !local.intent) {
      local = { ...local, batchResume: job.batch.resume, errorCode: '', errorStep: '', automaticRecovery: null }
      if (canvasCreation) canvasCreation = { ...canvasCreation, errorCode: '', errorStep: '', recovery: null }
    }
  }
  return { local, canvasCreation, batchCheckpoints: checkpoints, currentJob: job }
}
