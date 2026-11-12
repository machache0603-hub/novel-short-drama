import { RECOVERY_LIMIT_MS } from './automatic-recovery.js'
import { canvasReason, canvasDiagnostic } from './canvas-diagnostics.js'

export const CANVAS_REFRESH_AFTER_MS = 15000
const terminal = phase => ['done', 'failed', 'stopped'].includes(phase)
const identity = job => `${job.id}:${job.attempt || 0}`
const urlOf = entry => entry.local?.canvasSessionURL || entry.job?.target?.canvasUrl || entry.canvasCreation?.sessionURL || entry.canvasCreation?.preferredURL || entry.job?.canvasCache?.url
const waiting = () => Object.assign(Error('batch_wait'), { code: 60045 })
export function canvasEntries(snapshot) {
  const entries = new Map(Object.values(snapshot.batchCheckpoints || {}).filter(e => e.job?.id && e.local?.jobId === e.job.id).map(e => [identity(e.job), e]))
  if (snapshot.currentJob?.id && snapshot.local?.jobId === snapshot.currentJob.id) entries.set(identity(snapshot.currentJob), { job: snapshot.currentJob, local: snapshot.local, canvasCreation: snapshot.canvasCreation })
  return [...entries.values()]
}
export function pendingCanvasEffect(entry) {
  const { job, local = {}, canvasCreation: creation } = entry
  if (job.submissionStarted || job.sessionUrl || local.intent || local.sessionURL || local.transferring || local.transfer?.state === 'active') return true
  if (local.canvasNodeId && (!local.targetReported || job.target?.nodeId !== local.canvasNodeId || job.target?.canvasUrl !== local.canvasSessionURL)) return true
  if (job.target && !local.canvasNodeId) return true
  if (local.nodeCreateIntent && (!local.canvasNodeId || !local.targetReported || job.target?.nodeId !== local.canvasNodeId)) return true
  if ((creation?.selectIntent || creation?.submitIntent) && !creation.completedAt && !(local.canvasNodeId && local.targetReported && job.target?.nodeId === local.canvasNodeId)) return true
  if (Number.isInteger(local.uploadIntent) && local.uploadIntent >= (local.referenceIndex || 0)) return true
  const references = [local.directReference, ...Object.values(local.referenceTransfers || {})].filter(Boolean)
  if (references.some(r => r.ticket && !r.ready || r.nativePlan && !r.binding && !(local.nativeReferences || []).some(b => b.assetId === r.assetId))) return true
  return false
}

// 同页操作计数保留原始 Promise；外层 pageReply 超时不能冒充写操作已结束。
export function createCanvasRecovery(storage, io = {}) {
  const now = io.now || Date.now, active = new Map(), epochs = new Map(), frozen = new Set()
  let writes = Promise.resolve(), processing = null
  const mutate = task => { const next = writes.then(task); writes = next.catch(() => {}); return next }
  const keyOf = (job, local, url) => JSON.stringify([job.deviceId || '', job.batch?.id || job.id, job.batch ? 0 : job.attempt || 0, local.tabId, url])
  const keys = ['config', 'currentJob', 'local', 'canvasCreation', 'batchCheckpoints', 'canvasRecoveries']
  function track(tabId, effect, invoke) {
    if (frozen.has(tabId)) return Promise.reject(waiting())
    const epoch = epochs.get(tabId) || 0, operations = active.get(tabId) || new Set(), token = { effect }
    active.set(tabId, operations); operations.add(token)
    const promise = Promise.resolve().then(invoke)
    return promise.then(result => { if ((epochs.get(tabId) || 0) !== epoch) throw waiting(); return result }).finally(() => { operations.delete(token); if (!operations.size) active.delete(tabId) })
  }
  async function note(job, local, failure, creation) {
    const reason = canvasReason(failure), url = local.canvasSessionURL || creation?.sessionURL || creation?.candidates?.[0] || job.target?.canvasUrl || job.canvasCache?.url
    if (!reason || !Number.isInteger(local.tabId) || !/^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(url || '') || job.phase !== 'preparing' || job.retryOf) return {}
    return mutate(async () => {
      const s = await storage.get(keys), records = { ...s.canvasRecoveries }, key = keyOf(job, local, url)
      // 只回收已确认结束的旧故障，不淘汰仍有任务的恢复记录。
      const entries = canvasEntries(s)
      for (const [k, r] of Object.entries(records)) if (!entries.some(e => identity(e.job) === r.owner && !terminal(e.job.phase))) delete records[k]
      const old = records[key], previous = old?.healthy ? null : old
      if (!previous && Object.keys(records).length >= 32) throw Error('preparation_storage')
      const record = { ...previous, key, owner: previous?.owner || identity(job), jobId: previous?.jobId || job.id, attempt: previous?.attempt ?? job.attempt ?? 0, pool: !!job.pool, deviceId: job.deviceId || '', origin: s.config?.origin,
        url, tabId: local.tabId, startedAt: previous?.startedAt ?? now(), failures: (previous?.failures || 0) + 1, reloadCount: previous?.reloadCount || 0, reason,
        status: previous?.status || 'waiting', healthy: false }
      records[key] = record
      await storage.set({ canvasRecoveries: records })
      return canvasDiagnostic(record.blocked ? 'refresh_blocked' : reason, record.reloadCount)
    })
  }
  async function progress(job, local) {
    return mutate(async () => {
      const { canvasRecoveries } = await storage.get(['canvasRecoveries']), records = { ...canvasRecoveries }
      let changed = false
      for (const [key, r] of Object.entries(records)) if (r.owner === identity(job) && r.reloadCount && !r.healthy && local.videoStep !== 'parameters' && local.videoStep !== undefined && !local.automaticRecovery && !local.errorCode) { records[key] = { ...r, healthy: true }; changed = true }
      if (changed) await storage.set({ canvasRecoveries: records })
    })
  }
  async function processOnce() {
    await writes
    const s = await storage.get(keys)
    for (const record of Object.values(s.canvasRecoveries || {})) {
      if (record.healthy || record.status !== 'waiting' || record.reloadCount || record.failures < 2 || now() - record.startedAt < CANVAS_REFRESH_AFTER_MS || now() - record.startedAt >= RECOVERY_LIMIT_MS || record.origin !== s.config?.origin) continue
      frozen.add(record.tabId)
      try {
        if ([...(active.get(record.tabId) || [])].some(o => o.effect !== 'read')) continue
        const snapshot = await storage.get(keys), entries = canvasEntries(snapshot).filter(e => (e.job.deviceId || '') === record.deviceId && urlOf(e) === record.url)
        const owner = entries.find(e => identity(e.job) === record.owner)
        if (!owner || owner.job.phase !== 'preparing' || owner.local.errorCode || owner.canvasCreation?.errorCode) continue
        const current = await Promise.all(entries.map(e => io.readJob(e.job)))
        if (current.some((j, i) => !j || identity(j) !== identity(entries[i].job) || j.deviceId !== entries[i].job.deviceId)) continue
        const peers = entries.map((e, i) => ({ ...e, job: current[i] }))
        if (peers.some(e => !['preparing', 'prepared', 'verified'].includes(e.job.phase) || e.job.retryOf || pendingCanvasEffect(e))) { await blocked(record); continue }
        if (peers.some(e => e.job.batch?.command === 'wait' && e.job.phase === 'preparing')) continue
        const tab = await io.getTab(record.tabId)
        if (tab?.url !== record.url || tab.status !== 'complete') continue
        const nodes = peers.filter(e => e.local.canvasNodeId).map(e => ({ nodeId: e.local.canvasNodeId, fingerprint: e.local.nativeDraftFingerprint }))
        const safety = await io.inspect(record.tabId, { url: record.url, nodes })
        if (!safety?.safe) { await blocked(record); continue }
        // 外部取消/暂停及迟到回执须在最后一次快照再次核验。
        const latest = await storage.get(keys)
        const latestEntries = canvasEntries(latest).filter(e => (e.job.deviceId || '') === record.deviceId && urlOf(e) === record.url)
        if (latest.config?.token !== snapshot.config?.token || latestEntries.length !== entries.length || latestEntries.some(e => pendingCanvasEffect(e) || e.local.errorCode || e.canvasCreation?.errorCode)) continue
        const confirmed = await Promise.all(peers.map(e => io.readJob(e.job)))
        if (confirmed.some((j, i) => !j || identity(j) !== identity(peers[i].job) || j.phase !== peers[i].job.phase || j.submissionStarted || j.sessionUrl || j.batch?.command !== peers[i].job.batch?.command || (j.batch?.resume || 0) !== (peers[i].job.batch?.resume || 0))) continue
        const finalSafety = await io.inspect(record.tabId, { url: record.url, nodes })
        if (!finalSafety?.safe || finalSafety.documentId !== safety.documentId || finalSafety.canvasId !== safety.canvasId) { await blocked(record); continue }
        await mutate(async () => {
          const fresh = await storage.get(keys), records = { ...fresh.canvasRecoveries }, saved = records[record.key]
          if (!saved || saved.reloadCount || saved.healthy) throw waiting()
          await storage.set({ canvasRecoveries: { ...records, [record.key]: { ...saved, blocked: false, reloadCount: 1, status: 'reloading', reloadedAt: now() } } })
        })
        epochs.set(record.tabId, (epochs.get(record.tabId) || 0) + 1)
        // 刷新意图已持久化，回执丢失或工作器重启不能再刷新一次。
        await io.reload(record.tabId)
        await mutate(async () => {
          const fresh = await storage.get(keys), records = { ...fresh.canvasRecoveries }
          records[record.key] = { ...records[record.key], status: 'checking' }
          await storage.set({ canvasRecoveries: records })
        })
      } catch { /* 保留恢复意图与预算；原任务在下一轮继续核验或明确暂停。 */ }
      finally { frozen.delete(record.tabId) }
    }
  }
  async function blocked(record) {
    await mutate(async () => {
      const { canvasRecoveries } = await storage.get(['canvasRecoveries']), r = canvasRecoveries?.[record.key]
      if (r) await storage.set({ canvasRecoveries: { ...canvasRecoveries, [record.key]: { ...r, blocked: true } } })
    })
  }
  return { track, note, progress, process() { if (!processing) processing = processOnce().finally(() => { processing = null }); return processing } }
}
