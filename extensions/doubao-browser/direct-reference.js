import { preparationError } from './preparation-errors.js'

// 只传元数据、256px 预览和单文件授权，不读取原图接口，不使用分块/IndexedDB。
export async function advanceDirectReference(job, initial, io) {
  let local = initial
  const index = local.referenceIndex || 0, ref = job.references[index]
  const path = `/jobs/${encodeURIComponent(job.id)}/references/${encodeURIComponent(ref.assetId)}`
  const save = async patch => {
    local = { ...local, ...patch }
    try { await io.save(local) } catch { throw preparationError('preparation_storage', 'save-checkpoint', index + 1) }
  }
  const progress = step => io.progress({ step, referenceNumber: index + 1 })
  const page = async (command, extra = {}) => {
    if (!io.pageConfirmsActive) await io.confirmActive()
    const result = await io.page(command, { job, canvasURL: local.canvasSessionURL, nodeId: local.canvasNodeId, index, meta: local.directReference.meta, ticketId: local.directReference.ticket?.id, ...extra })
    if (!result?.ok) throw preparationError(result?.code || 'direct_reference_adapter', `direct-${command}`, index + 1)
    return result
  }
  const native = async (command, extra = {}) => {
    if (!io.pageConfirmsActive) await io.confirmActive()
    const result = await io.native(command, { job, canvasURL: local.canvasSessionURL, nodeId: local.canvasNodeId, index, meta: local.directReference.meta, bindings: local.nativeReferences || [], ...extra })
    if (!result?.ok) throw preparationError(result?.code || 'direct_reference_adapter', 'direct-bind', index + 1)
    return result
  }
  const saveBinding = async binding => {
    const bindings = [...(local.nativeReferences || [])]
    if (bindings.length < index || binding.assetId !== ref.assetId || binding.sha256 !== ref.sha256) throw preparationError('uncertain', 'direct-bind', index + 1)
    bindings[index] = binding
    await save({ nativeReferences: bindings })
    await io.checkReference(index, local)
  }
  try {
    if (!local.directReference) {
      await progress('direct-metadata')
      const meta = await io.api(`${path}/metadata`, undefined, 'GET')
      await save({ directReference: { index, assetId: ref.assetId, meta } })
    }
    const direct = local.directReference
    if (direct.index !== index || direct.assetId !== ref.assetId) throw preparationError('uncertain', 'direct-metadata', index + 1)
    if (job.referenceMode === 'canvas-v1') {
      if (direct.meta.sha256 !== ref.sha256) throw preparationError('uncertain', 'direct-metadata', index + 1)
      const found = await native('find-image')
      if (found.binding) {
        if (io.transferOnly) {
          await save({ directReference: { ...local.directReference, ready: true, binding: found.binding } })
          return local
        }
        await saveBinding(found.binding)
        await save({ referenceIndex: index + 1, directReference: null, uploadIntent: null })
        await io.release?.({ job, canvasURL: local.canvasSessionURL, nodeId: local.canvasNodeId, index, meta: direct.meta })
        return local
      }
    }
    if (!direct.ready) {
      // The batch-wide owner is durable, including while an upload response is
      // unknown. Followers observe the original canvas image instead of uploading.
      if (io.claimReference && !await io.claimReference(index, local)) {
        await progress('shared-reference')
        return local
      }
      await progress('direct-prepare')
      // 页面刷新后只恢复同一授权和对象，绝不另开一次上传。
      const prepared = await page('prepare', { savedTicket: direct.ticket })
      if (!direct.ticket) await save({ directReference: { ...direct, ticket: prepared.ticket } })
      await progress('direct-upload')
      await io.confirmActive()
      let status = await io.api(`${path}/direct-upload`, undefined, 'GET')
      const ticket = local.directReference.ticket
      if (status.phase === 'none') {
        const { id, url, authorization, sha256 } = ticket
        status = await io.api(`${path}/direct-upload`, { id, url, authorization, sha256 }, 'PUT')
      }
      if (status.id !== ticket.id || status.sha256 !== direct.meta.sha256) throw preparationError('uncertain', 'direct-upload', index + 1)
      if (['waiting', 'uploading'].includes(status.phase)) return local
      if (!['uploaded', 'uncertain'].includes(status.phase)) throw preparationError('direct_reference_upload', 'direct-upload', index + 1)
      // 上传回执丢失时只尝试确认原对象。确认失败即暂停，不再次传图。
      await progress('direct-commit')
      await page('commit')
      const registered = job.referenceMode === 'canvas-v1' ? await page('register') : null
      await save({ directReference: { ...local.directReference, ready: true, resource: registered?.resource } })
    }
    if (io.transferOnly) return local
    await progress('direct-bind')
    if (job.referenceMode === 'canvas-v1') {
      if (!local.directReference.nativePlan) {
        const planned = await native('plan-image', { resource: local.directReference.resource })
        await save({ directReference: { ...local.directReference, nativePlan: planned.plan } })
      }
      const bound = await native('bind-image', { plan: local.directReference.nativePlan })
      await saveBinding(bound.binding)
    } else {
      await page('bind')
      await io.checkReference(index, local)
    }
    await save({ referenceIndex: index + 1, directReference: null, uploadIntent: null })
    await io.release?.({ job, canvasURL: local.canvasSessionURL, nodeId: local.canvasNodeId, index, meta: direct.meta, ticketId: direct.ticket?.id })
    return local
  } catch (error) {
    if (error.code === 60045) throw error
    if (!error.step) throw preparationError('direct_reference_upload', 'direct-upload', index + 1)
    throw error
  }
}
