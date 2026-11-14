import { advanceDirectReference } from './direct-reference.js'
import { preparationError } from './preparation-errors.js'

// 同项全部原图并发直传；页面操作与原顺序绑定仍串行，晚到写入先合并再保存。
export async function advanceBatchReferences(job, initial, io) {
  if (job.referenceMode !== 'canvas-v1') return advanceDirectReference(job, initial, io)
  let local = { ...initial, referenceTransfers: { ...initial.referenceTransfers } }
  const first = local.referenceIndex || 0
  if (local.directReference) local.referenceTransfers[first] ||= local.directReference
  let saves = Promise.resolve(), pages = Promise.resolve(), firstFailure
  const serialPage = method => (command, payload) => {
    const result = pages.then(() => io[method](command, payload))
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
  const indexes = job.references.map((_,index)=>index).slice(first)
  await Promise.all(indexes.map(index => advanceDirectReference(job, slot(index), {
    ...io, transferOnly: true, page: serialPage('page'), native:serialPage('native'),
    beforeUpload:()=>{if(firstFailure)throw firstFailure},
    save: value => saveSlot(index, value),
    progress: p => index === first ? io.progress(p) : Promise.resolve(),
  }).catch(error=>{firstFailure ||= error})))
  if (firstFailure) throw firstFailure
  // 按原次序绑定引用，使用最新累计的 bindings，避免完成顺序改变 @ 的次序。
  while(local.referenceTransfers[local.referenceIndex||0]?.ready){
  const index=local.referenceIndex||0
  await io.confirmActive()
  await advanceDirectReference(job, slot(index), {
    ...io, page: serialPage('page'), native:serialPage('native'),
    save: value => persist(current => {
      if (current.jobId !== initial.jobId || (current.attempt || 0) !== (initial.attempt || 0)) throw preparationError('uncertain', 'direct-bind', index + 1)
      const transfers = { ...current.referenceTransfers, [index]: value.directReference }
      if (value.referenceIndex > index) delete transfers[index]
      return { ...current, nativeReferences: value.nativeReferences, referenceIndex: value.referenceIndex, uploadIntent: value.uploadIntent, directReference: null, referenceTransfers: transfers }
    }),
  })
  }
  return local
}
