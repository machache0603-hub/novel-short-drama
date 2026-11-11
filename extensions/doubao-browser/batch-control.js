import { checkpointKey } from './batch-checkpoints.js'
import { preparationError } from './preparation-errors.js'

// 整批同刻提交与原节点自动重试的后台编排。页面操作只经 batch-page.js 调用
// 画布组件方法；这里负责持久意图、服务端屏障回执和重试次数上报。
export const retryCodes = ['retry_unavailable', 'retry_stalled']
const HOLD_MS = 600000

// 新版服务端才下发同批名单；旧引用方式仍走原单项提交。
export const holdsSubmit = job => Array.isArray(job?.batch?.peers) && job.batch.command === 'submit' && !job.retryOf && (job.referenceMode === 'canvas-v1' || !job.references?.length)
export const holdFresh = (job, local, now = Date.now()) => !!local?.submitReady && now - local.submitReady < HOLD_MS && (local.submitResume || 0) === (job.batch?.resume || 0)

// 每个任务取最新派发的检查点；当前任务以实时 local 为准。
export function batchLocals(job, local, checkpoints) {
  const out = new Map()
  for (const [key, value] of Object.entries(checkpoints || {})) {
    if (value?.batchId !== job.batch.id || !value.local?.jobId) continue
    const previous = out.get(value.local.jobId)
    if (!previous || (value.local.attempt || 0) >= (previous.local.attempt || 0)) out.set(value.local.jobId, { key, local: value.local })
  }
  if (local?.jobId === job.id) out.set(job.id, { key: checkpointKey(job), local })
  return out
}
const entryOf = g => ({ jobId: g.local.jobId, attempt: g.local.attempt || 0, nodeId: g.local.canvasNodeId, ...(g.local.nativeDraftFingerprint ? { fingerprint: g.local.nativeDraftFingerprint } : {}), ...(g.local.retryBackoff ? { backoff: g.local.retryBackoff } : {}) })
const peerJob = (job, g) => ({ id: g.local.jobId, attempt: g.local.attempt || 0, pool: job.pool })
const canvasOf = local => local.canvasSessionURL || local.sessionURL

// 名单内全部就绪后，同一时刻调用各节点的提交方法；任何一步不确定都只观察原节点。
const submittingGroups = new Map()
export async function submitGroup(job, io) {
  const key = `${job.workflowId}:${job.deviceId}:${job.batch?.id}`
  if (submittingGroups.has(key)) return submittingGroups.get(key)
  const pending = submitGroupOnce(job, io)
  submittingGroups.set(key, pending)
  try { return await pending } finally { if (submittingGroups.get(key) === pending) submittingGroups.delete(key) }
}
async function submitGroupOnce(job, io) {
  const peers = job.batch?.peers || []
  if (!peers.includes(job.id)) return 'wait'
  const { local, batchCheckpoints } = await io.read()
  const locals = batchLocals(job, local, batchCheckpoints)
  const group = peers.map(id => locals.get(id))
  if (group.some(g => !g || !holdFresh(job, g.local) || g.local.intent || !g.local.canvasNodeId || g.local.canvasSessionURL !== local.canvasSessionURL || g.local.tabId !== local.tabId)) return 'wait'
  const canvasURL = local.canvasSessionURL
  const checked = await io.page(local.tabId, 'submit-check', { canvasURL, entries: group.map(entryOf) })
  if (!checked?.ok) {
    if (!checked?.blocked || checked.code === 'submit_unavailable') throw preparationError(['login', 'verification', 'page_changed'].includes(checked?.code) ? checked.code : 'controls_not_ready', 'submit-all')
    // 草稿丢失或节点忙：只让这些项重新核对，其余保持就绪。
    const blocked = new Set(checked.blocked.map(b => b.nodeId))
    await io.write(group.filter(g => blocked.has(g.local.canvasNodeId)).map(g => ({ ...g, local: { ...g.local, submitReady: 0 } })))
    return 'wait'
  }
  const states = await Promise.all(group.map(g => io.readJob(peerJob(job, g)).catch(() => null)))
  if (states.some((state, i) => state?.id !== group[i].local.jobId || state.phase !== 'preparing' || state.submissionStarted || state.batch?.command !== 'submit')) return 'wait'
  // 先持久保存全部提交意图，再向服务端申请发送许可。
  const startedAt = Date.now()
  const permit = job.batch.submitAll ? crypto.randomUUID() : undefined
  let current = group.map(g => ({ ...g, local: { ...g.local, intent: true, submissionStartedAt: startedAt, ...(permit ? { submitPermit: permit } : {}) } }))
  await io.write(current)
  let sending
  if (job.batch.submitAll) {
    try {
      const receipt = await io.authorize({ permit, entries: current.map(g => ({ id: g.local.jobId, attempt: g.local.attempt || 0, nodeId: g.local.canvasNodeId })) })
      // 许可重放、超时和回执丢失都不能据此再次调用组件。
      if (receipt?.dispatch !== true) return 'uncertain'
    } catch (error) {
      if (error?.code === 60045) {
        await io.write(current.map(g => ({ ...g, local: { ...g.local, intent: false, submitPermit: undefined, submissionStartedAt: null } })))
        return 'wait'
      }
      return 'uncertain'
    }
    sending = current
  } else {
    const permits = await Promise.allSettled(current.map(g => io.report(peerJob(job, g), 'submitting', { sessionUrl: canvasURL, target: { nodeId: g.local.canvasNodeId, canvasUrl: canvasURL } })))
    // 只有服务端明确拒绝才撤销意图；回执丢失的项保留意图，不参与本次发送。
    const refused = current.filter((_, i) => permits[i].status === 'rejected' && permits[i].reason?.code === 60045)
    if (refused.length) await io.write(refused.map(g => ({ ...g, local: { ...g.local, intent: false, submissionStartedAt: null } })))
    sending = current.filter((_, i) => permits[i].status === 'fulfilled')
  }
  if (!sending.length) return 'wait'
  const sent = await io.page(local.tabId, 'submit-all', { canvasURL, entries: sending.map(entryOf) })
  if (!sent?.ok) return 'uncertain'
  const accepted = new Set((sent.results || []).filter(r => r.accepted).map(r => r.nodeId))
  current = sending.map(g => ({ ...g, local: { ...g.local, sessionURL: canvasURL, videoStep: 'submitted', submitReceipt: (sent.results || []).find(r => r.nodeId === g.local.canvasNodeId) } }))
  await io.write(current)
  await Promise.allSettled(current.filter(g => accepted.has(g.local.canvasNodeId)).map(g => io.report(peerJob(job, g), 'accepted', { sessionUrl: canvasURL })))
  return 'sent'
}

// 每轮把服务端允许自动重试的名单同步给页面监视器，并上报累计重试次数。
export async function syncRetry(job, io) {
  const { local, batchCheckpoints, retryWatch } = await io.read()
  const ids = job?.batch?.retryJobs || []
  if (!job?.batch || !ids.length) {
    if (retryWatch) {
      await io.page(retryWatch.tabId, 'retry-sync', { canvasURL: retryWatch.canvasURL, batchId: retryWatch.batchId, entries: [] }).catch(() => {})
      await io.setWatch(null)
    }
    return null
  }
  const locals = batchLocals(job, local, batchCheckpoints)
  const group = ids.map(id => locals.get(id)).filter(g => g?.local.canvasNodeId && g.local.tabId && canvasOf(g.local))
  if (!group.length) return null
  const anchor = group.find(g => g.local.jobId === job.id) || group[0]
  const tabId = anchor.local.tabId, canvasURL = canvasOf(anchor.local)
  const members = group.filter(g => g.local.tabId === tabId && canvasOf(g.local) === canvasURL)
  const record = { tabId, canvasURL, batchId: job.batch.id }
  if (JSON.stringify(retryWatch) !== JSON.stringify(record)) await io.setWatch(record)
  const result = await io.page(tabId, 'retry-sync', { canvasURL, batchId: job.batch.id, left: job.batch.retryLeft || 1, retryEach: !!job.batch.retryEach, entries: members.map(entryOf) })
  if (!result?.ok) return null
  const changed = []
  for (const g of members) {
    const st = result.nodes?.[g.local.canvasNodeId]
    if (!st) continue
    // 页面刷新后监视器从 0 计数；累计值保存在检查点里，只增不减。
    const seen = g.local.retrySeen || 0, delta = st.retries >= seen ? st.retries - seen : st.retries
    if (!delta && st.retries === seen && (g.local.retryReported || 0) === (g.local.autoRetries || 0) && JSON.stringify(st.backoff) === JSON.stringify(g.local.retryBackoff)) continue
    const next = { ...g, local: { ...g.local, retrySeen: st.retries, autoRetries: (g.local.autoRetries || 0) + delta, retryBackoff: st.backoff } }
    if (next.local.autoRetries > (next.local.retryReported || 0)) {
      try { await io.report(peerJob(job, next), 'generating', { retries: next.local.autoRetries }); next.local.retryReported = next.local.autoRetries } catch { /* 下一轮按累计值补报 */ }
    }
    changed.push(next)
  }
  if (changed.length) await io.write(changed)
  return result.nodes || {}
}
