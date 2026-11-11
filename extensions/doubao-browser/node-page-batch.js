// 将同一个准备窗口的原生创建调用合并；每项的创建意图仍由调用方先持久保存。
export function nodePageBatch(invoke, delay = 8) {
  const pending = new Map()
  return (tabId, command, payload) => new Promise((resolve, reject) => {
    const key = JSON.stringify([tabId, command, payload.canvasURL, payload.job.batch.id, payload.job.deviceId, payload.job.workflowId])
    let group = pending.get(key)
    const flush = async current => {
      if (pending.get(key) !== current) return
      pending.delete(key)
      clearTimeout(current.timer)
      try {
        const result = await invoke(tabId, command, { entries: current.calls.map(c => c.payload), canvasURL: payload.canvasURL })
        if (!Array.isArray(result?.results) || result.results.length !== current.calls.length) throw Error('page_connection')
        current.calls.forEach((call, i) => call.resolve(result.results[i]))
      } catch (error) { current.calls.forEach(call => call.reject(error)) }
    }
    if (!group) {
      group = { calls: [] }
      pending.set(key, group)
      group.timer = setTimeout(() => void flush(group), delay)
    }
    group.calls.push({ payload, resolve, reject })
    if (group.calls.length === (payload.job.batch.submitAll ? 100 : 3)) void flush(group)
  })
}
