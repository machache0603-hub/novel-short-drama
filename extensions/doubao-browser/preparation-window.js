import { checkpointKey, checkpointJob } from './batch-checkpoints.js'
import { preparationError, localPreparationCodes } from './preparation-errors.js'

export const preparationLimit = 3
const same = (a, b) => a?.id === b?.id && (a?.attempt || 0) === (b?.attempt || 0)
const localFor = (s, job) => same(s.currentJob, job) && s.local?.jobId === job.id ? s.local : s.batchCheckpoints?.[checkpointKey(job)]?.local
const eligible = job => (job?.batch?.command === 'prepare' || job?.batch?.submitAll && ['verify', 'submit'].includes(job.batch.command)) && job.phase === 'preparing' && !job.submissionStarted && !job.sessionUrl && !job.retryOf
const limitFor = job => job?.batch?.submitAll ? 100 : preparationLimit
const gateError = () => Object.assign(Error('batch_wait'), { code: 60045 })

export function serialQueue() {
  let tail = Promise.resolve()
  return task => { const result = tail.then(task); tail = result.catch(() => {}); return result }
}

// All peer writes merge against the latest storage snapshot. A task can update
// its own checkpoint without replacing another task's active popup state.
export function preparationScopes(storage, config, activeJobs) {
  const write = serialQueue()
  const activeKeys = activeJobs ? new Set(activeJobs.map(checkpointKey)) : null
  const checkConfig = snapshot => {
    if (snapshot.config?.token !== config.token || snapshot.config?.origin !== config.origin) throw gateError()
  }
  async function mutate(job, change) {
    return write(async () => {
      const snapshot = await storage.get(['config', 'local', 'currentJob', 'canvasCreation', 'batchCheckpoints', 'canvasURL'])
      checkConfig(snapshot)
      const checkpoints = { ...snapshot.batchCheckpoints }, key = checkpointKey(job), old = checkpoints[key]
      if (old && old.batchId !== job.batch.id || (old?.local?.batchResume || 0) > (job.batch.resume || 0)) throw gateError()
      if (!old && Object.keys(checkpoints).length >= 128) throw preparationError('preparation_storage', 'save-checkpoint')
      const active = same(snapshot.currentJob, job)
      const local = localFor(snapshot, job) || { jobId: job.id, attempt: job.attempt || 0 }
      const current = { local, canvasCreation: active ? snapshot.canvasCreation : old?.canvasCreation }
      const patch = await change(current, snapshot)
      let next = patch.local || local
      if (next.jobId !== job.id || (next.attempt || 0) !== (job.attempt || 0)) throw gateError()
      next = { ...next, referenceClaims: { ...local.referenceClaims, ...next.referenceClaims } }
      const canvasCreation = 'canvasCreation' in patch ? patch.canvasCreation : current.canvasCreation
      checkpoints[key] = { ...old, batchId: job.batch.id, job: checkpointJob({ ...job, ...patch.currentJob }), local: next, canvasCreation }
      const globals = 'canvasURL' in patch ? { canvasURL: patch.canvasURL } : {}
      await storage.set({ ...globals, batchCheckpoints: checkpoints, ...(active ? { local: next, canvasCreation, ...(patch.currentJob ? { currentJob: patch.currentJob } : {}) } : {}) })
      return checkpoints[key]
    })
  }
  const scope = job => ({
    async read() {
      const s = await storage.get(['config', 'local', 'currentJob', 'canvasCreation', 'batchCheckpoints', 'canvasURL'])
      checkConfig(s)
      const saved = s.batchCheckpoints?.[checkpointKey(job)]
      return { local: localFor(s, job), canvasCreation: same(s.currentJob, job) ? s.canvasCreation : saved?.canvasCreation, canvasURL: s.canvasURL }
    },
    set: patch => mutate(job, () => patch),
    save: local => mutate(job, () => ({ local })),
    async init() {
      return mutate(job, ({ local, canvasCreation }) => {
        if ((local.batchResume || 0) < (job.batch.resume || 0) && !local.intent) {
          local = { ...local, batchResume: job.batch.resume, errorCode: '', errorStep: '', automaticRecovery: null }
          if (canvasCreation) canvasCreation = { ...canvasCreation, errorCode: '', errorStep: '', recovery: null }
        }
        return { local, canvasCreation }
      })
    },
  })
  async function claimReference(job, local, index) {
    const ref = job.references[index], key = JSON.stringify([ref.assetId, ref.sha256])
    // Lowest reference index wins first. This prevents A/B and B/A tasks from
    // each waiting for an image owned by the other's later binding step.
    const owner = await write(async () => {
      const s = await storage.get(['config', 'local', 'currentJob', 'batchCheckpoints'])
      checkConfig(s)
      const records = Object.entries(s.batchCheckpoints || {}).filter(([, entry]) => entry.batchId === job.batch.id && entry.job?.workflowId === job.workflowId && entry.job?.deviceId === job.deviceId && (localFor(s, entry.job)?.canvasSessionURL || entry.job.canvasCache?.url) === local.canvasSessionURL)
      const owners = records.filter(([, entry]) => localFor(s, entry.job)?.referenceClaims?.[key])
      if (owners.length > 1) throw preparationError('uncertain', 'shared-reference', index + 1)
      if (owners.length) return owners[0][1].job
      const started = entry => {
        const own = localFor(s, entry.job)
        return [own?.directReference, ...Object.values(own?.referenceTransfers || {})].some(r => r?.assetId === ref.assetId && r.meta?.sha256 === ref.sha256 && (r.ticket || r.ready || r.nativePlan))
      }
      const candidates = records.flatMap(([id, entry]) => {
        const i = entry.job.references.findIndex(r => r.assetId === ref.assetId && r.sha256 === ref.sha256)
        return (started(entry) || (!activeKeys || activeKeys.has(id)) && eligible(entry.job)) && i >= 0 ? [{ id, entry, index: i, started: started(entry) }] : []
      }).sort((a, b) => Number(b.started) - Number(a.started) || a.index - b.index || a.entry.job.batch.order - b.entry.job.batch.order || a.id.localeCompare(b.id))
      if (!candidates.length) throw gateError()
      const selected = candidates[0], current = localFor(s, selected.entry.job)
      if (!current) throw preparationError('preparation_storage', 'shared-reference', index + 1)
      const next = { ...current, referenceClaims: { ...current.referenceClaims, [key]: true } }
      await storage.set({ batchCheckpoints: { ...s.batchCheckpoints, [selected.id]: { ...selected.entry, local: next } }, ...(same(s.currentJob, selected.entry.job) ? { local: next } : {}) })
      return selected.entry.job
    })
    return same(owner, job) ? null : owner
  }
  return { scope, claimReference }
}

export async function preparationJobs(job, readJob) {
  const peers = job.batch?.preparePeers
  if (!eligible(job) || !Array.isArray(peers) || !peers.some(p => same(p, job)) || !peers.length || peers.length > limitFor(job) || new Set(peers.map(p => p.id)).size !== peers.length) return []
  const jobs = await Promise.all(peers.map(p => readJob({ ...job, id: p.id, attempt: p.attempt || 0 })))
  const canvas = job.target?.canvasUrl || job.canvasCache?.url
  if (!canvas || jobs.some((peer, i) => !same(peer, peers[i]) || !eligible(peer) || peer.batch.command !== job.batch.command || !!peer.batch.submitAll !== !!job.batch.submitAll || peer.batch.id !== job.batch.id || peer.workflowId !== job.workflowId || peer.deviceId !== job.deviceId || (peer.batch.resume || 0) !== (job.batch.resume || 0) || (peer.target?.canvasUrl || peer.canvasCache?.url) !== canvas)) throw gateError()
  return jobs
}

export async function runPreparationWindow(jobs, io) {
  if (!jobs.length || jobs.length > limitFor(jobs[0])) throw gateError()
  for (const job of jobs) await io.init(job)
  let stopped = false
  const page = serialQueue()
  const guarded = async task => {
    control.check()
    try { return await task() }
    catch (error) {
      if (error.code !== 60045 && !localPreparationCodes.has(error.message)) stopped = true
      throw error
    }
  }
  const control = {
    stop: () => { stopped = true },
    check: () => { if (stopped) throw gateError() },
    page: task => page(() => guarded(task)),
    // 原生节点操作不改变选择、视角或共享输入框，可在三个不同节点上并行。
    native: guarded,
  }
  const results = await Promise.allSettled(jobs.map(job => io.advance(job, control)))
  const failed = results.find(r => r.status === 'rejected')
  if (failed) throw failed.reason
}
