// 同一批次的并发检查共享一次快照；缓存仅短时使用，最终发送仍申请原子许可。
export function createBatchReader(fetchSnapshot, readSingle, now = Date.now) {
  let saved, pending
  const keyOf = (config, job) => JSON.stringify([config.origin, config.token, job?.batch?.id, job?.workflowId, job?.deviceId])
  async function snapshot(config, job, force = false) {
    const key = keyOf(config, job)
    if (!force && saved?.key === key && now() - saved.at < 1000) return saved.value
    if (pending?.key === key) return pending.promise
    const current = { key }
    current.promise = fetchSnapshot(config, job).then(value => {
      if (!Array.isArray(value?.jobs) || value.jobs.length > 100) throw Error('batch_snapshot')
      if (pending === current) saved = { key, at: now(), value }
      return value
    }).finally(() => { if (pending === current) pending = null })
    pending = current
    return current.promise
  }
  return {
    snapshot,
    async read(config, anchor, peer = anchor) {
      if (!anchor?.batch?.submitAll) return readSingle(config, peer)
      const value = await snapshot(config, anchor)
      const job = value.jobs.find(j => j.id === peer.id && (j.attempt || 0) === (peer.attempt || 0))
      if (!job) throw Object.assign(Error('batch_wait'), { code: 60045 })
      return job
    },
    invalidate() { saved = null },
  }
}
