import { advanceDirectReference } from './direct-reference.js'
import { preparationError } from './preparation-errors.js'

// 两个独立文件上传槽，页面写入仍按原参考顺序执行；所有迟到写入先合并再持久化。
export async function advanceBatchReferences(job, initial, io) {
  if (!job.batch || job.referenceMode !== 'canvas-v1') return advanceDirectReference(job, initial, io)
  let local = { ...initial, referenceTransfers: { ...initial.referenceTransfers } }
  const first = local.referenceIndex || 0
  if (local.directReference) local.referenceTransfers[first] ||= local.directReference
  let saves = Promise.resolve(), pages = Promise.resolve()
  const serialPage = (command, payload) => {
    const result = pages.then(() => io.page(command, payload))
    pages = result.catch(() => {})
    return result
  }
  const persist = change => {
    const result = saves.then(async () => {
      const next = change(local)
      await io.save(next)
      local = next
    })
    // 持久化失败关闭本轮全部写入，不能让后一个槽掩盖失败。
    saves = result
    return result
  }
  const slot = index => ({ ...local, referenceIndex: index, directReference: local.referenceTransfers[index] || null })
  const saveSlot = (index, value) => persist(current => ({ ...current, directReference: null,
    referenceTransfers: { ...current.referenceTransfers, [index]: value.directReference } }))
  const indexes = [first, first + 1].filter(i => i < job.references.length)
  const results = await Promise.allSettled(indexes.map(index => advanceDirectReference(job, slot(index), {
    ...io, transferOnly: true, page: serialPage,
    save: value => saveSlot(index, value),
    progress: p => index === first ? io.progress(p) : Promise.resolve(),
  })))
  const failure = results.find(r => r.status === 'rejected')
  if (failure) throw failure.reason
  if (!local.referenceTransfers[first]?.ready) return local
  await io.confirmActive()
  // 按原次序绑定引用，使用最新累计的 bindings，避免完成顺序改变 @ 的次序。
  await advanceDirectReference(job, slot(first), {
    ...io, page: serialPage,
    save: value => persist(current => {
      if (current.jobId !== initial.jobId || (current.attempt || 0) !== (initial.attempt || 0)) throw preparationError('uncertain', 'direct-bind', first + 1)
      const transfers = { ...current.referenceTransfers, [first]: value.directReference }
      if (value.referenceIndex > first) delete transfers[first]
      return { ...current, nativeReferences: value.nativeReferences, referenceIndex: value.referenceIndex, uploadIntent: value.uploadIntent, directReference: null, referenceTransfers: transfers }
    }),
  })
  return local
}
