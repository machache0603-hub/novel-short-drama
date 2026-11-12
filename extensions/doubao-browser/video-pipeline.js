import { preparationError, preparationCodes } from './preparation-errors.js'
// Durable, one-step-at-a-time orchestration. Only the node adapter can touch the
// provider page. Never recover an uncertain click by sending the request again.
export async function advanceVideoPreparation(job, initial, io) {
  let local = initial
  const save = async patch => {
    local = { ...local, ...patch }
    try { await io.save(local) } catch { throw preparationError('preparation_storage', 'save-checkpoint', local.videoStep === 'references' && local.referenceIndex < job.references.length ? local.referenceIndex + 1 : 0) }
  }
  const call = async (command, extra = {}) => {
    let result
    try { result = await io.call(command, { job, nodeId: local.canvasNodeId, canvasURL: local.canvasSessionURL, ...extra }) }
    catch (error) { if (error.code === 60045) throw error; if (!error.step) error.step = command; if (extra.index !== undefined) error.referenceNumber = extra.index + 1; if (!preparationCodes.has(error.message)) throw preparationError('page_connection', command, extra.index + 1 || 0); throw error }
    if (!result?.ok) { const error = new Error(result?.code || 'page_changed'); error.step = result?.step || command; error.reason = result?.reason; error.referenceNumber = extra.index + 1 || 0; error.safeToRetryUpload = result?.uploadDispatched === false; error.nodeCreationDispatched = result?.nodeCreationDispatched; throw error }
    return result
  }
  if (local.intent) return local
  // 整批同刻提交：本项核对通过后只登记就绪，由后台与同批其他项一起发出。
  if (io.holdSubmit && io.holdReady?.(local)) return local
  await io.confirmActive()
  if (!local.canvasNodeId) {
    if (job.retryOf) {
      if (!job.target?.nodeId || job.target.canvasUrl !== local.canvasSessionURL || !job.retryGenerationKey) throw preparationError('uncertain', 'retry-node')
      await save({ canvasNodeId: job.target.nodeId, videoStep: 'retry-node', referenceIndex: 0 })
      return local
    }
    if (job.target?.nodeId) {
      // Durable server receipt survives extension-local checkpoint loss.
      // Reconcile the owned node; never fall back to creating another one.
      if (job.target.canvasUrl !== local.canvasSessionURL) throw preparationError('uncertain', 'recover-node')
      await save({ canvasNodeId: job.target.nodeId, videoStep: 'parameters', referenceIndex: 0 })
      return local
    }
    if (local.nodeCreateIntent) {
      const recovered = await call(local.nodePlan ? 'recover-planned-node' : 'recover-node', { plan: local.nodePlan })
      if (recovered.notCreated) { await save({ nodeCreateIntent: false }); return local }
      await save({ canvasNodeId: recovered.nodeId, videoStep: 'parameters', referenceIndex: 0 })
      return local
    }
    await call('check-canvas')
    if (io.plannedNodes) {
      const planned = await call('plan-node')
      if (planned.nodeId) { await save({ canvasNodeId: planned.nodeId, videoStep: 'parameters', referenceIndex: 0 }); return local }
      if (!planned.plan) throw preparationError('controls_not_ready', 'plan-node')
      await save({ nodePlan: planned.plan })
    }
    await save({ nodeCreateIntent: true })
    let created
    try { created = await call(local.nodePlan ? 'create-planned-node' : 'create-node', { plan: local.nodePlan }) }
    catch (error) {
      // 只有收到明确的“尚未执行创建”回执才撤销意图，通信超时不清空。
      if (error.nodeCreationDispatched === false) await save({ nodeCreateIntent: false, nodePlan: null })
      throw error
    }
    await save({ canvasNodeId: created.nodeId, videoStep: 'parameters', referenceIndex: 0 })
    return local
  }
  if (!local.targetReported) {
    await io.report('preparing', { target: { nodeId: local.canvasNodeId, canvasUrl: local.canvasSessionURL } })
    await save({ targetReported: true })
  }
  if (local.videoStep === 'retry-node') {
    await io.confirmActive()
    const restored = await io.restoreRetryNode({ job, nodeId: local.canvasNodeId, canvasURL: local.canvasSessionURL })
    if (!restored?.ok) throw preparationError(restored?.code || 'page_changed', 'retry-node')
    await call('retry-node')
    await save({ videoStep: 'parameters', retryPrepared: true })
    return local
  }
  if (job.retryOf) {
    const verified = await io.verifyRetryNode({ job, nodeId: local.canvasNodeId, canvasURL: local.canvasSessionURL })
    if (!verified?.ok) throw preparationError(verified?.code || 'uncertain', 'retry-node')
  }
  if (local.videoStep === 'parameters') {
    await call('configure')
    await save({ videoStep: 'references' })
    if (!io.nativeDraft) return local
  }
  if (local.videoStep === 'references') {
    const index = local.referenceIndex || 0
    if (index >= job.references.length) { await save({ videoStep: 'prompt' }); return local }
    if (io.directReference && local.uploadIntent !== index) return io.directReference(local)
    if (local.uploadIntent === index) {
      await call('check-reference', { index })
    } else {
      let file
      try { file = await io.readReference(job.references[index], index) }
      catch (error) { error.step ||= 'read-reference'; error.referenceNumber = index + 1; throw error }
      if (!file) return local
      if (io.stageReference) {
        await io.progress?.({ step: 'transfer-reference', referenceNumber: index + 1 })
        await io.stageReference(index, file, call)
      }
      await io.confirmActive()
      await io.progress?.({ step: 'upload-reference', referenceNumber: index + 1 })
      await save({ uploadIntent: index })
      try { await call('upload-reference', { index, file }) }
      catch (error) {
        // Only an explicit pre-dispatch response permits another upload.
        // Missing responses retain intent and only inspect existing previews.
        if (error.safeToRetryUpload) await save({ uploadIntent: null })
        throw error
      }
    }
    await save({ referenceIndex: index + 1, uploadIntent: null })
    await io.releaseReference?.()
    return local
  }
  if (io.nativeDraft && ['prompt', 'submit'].includes(local.videoStep)) {
    const prepared = await call('prepare-native-draft')
    if (!/^[a-f0-9]{64}$/.test(prepared.fingerprint || '')) throw preparationError('node_draft_conflict', 'prepare-native-draft')
    await save({ videoStep: 'submit', nameVerified: true, nativeDraftFingerprint: prepared.fingerprint })
  } else if (local.videoStep === 'prompt') {
    await call('prepare-prompt')
    await save({ videoStep: 'submit' })
    return local
  }
  if (local.videoStep !== 'submit') throw new Error('page_changed')
  if (job.batch && !local.nameVerified) {
    if (!local.nameIntent) {
      const previous = await call('read-name')
      await save({ nameIntent: true, originalTitle: previous.title })
    }
    await call('rename-node', { originalTitle: local.originalTitle })
    await save({ nameVerified: true })
    return local
  }
  // A page refresh can discard the provider's input draft after our prompt
  // checkpoint. Rebuild only an empty or identical draft before recording intent.
  if (!io.nativeDraft) {
    if (job.batch) await call('restore-batch-draft')
    if (job.referenceMode === 'canvas-v1' || job.batch) await call('prepare-prompt')
    if (job.batch) await call('verify-name')
    await call('verify')
  }
  await io.confirmActive()
  if (job.batch) {
    if (job.batch.command === 'prepare') { await io.report('prepared'); return local }
    if (job.batch.command === 'verify') { await io.report('verified'); return local }
    if (job.batch.command !== 'submit') return local
    if (io.holdSubmit) {
      await io.holdSubmit(local)
      await save({ submitReady: Date.now(), submitResume: job.batch.resume || 0 })
      return local
    }
  }
  if (job.retryOf) {
    const verified = await io.verifyRetryNode({ job, nodeId: local.canvasNodeId, canvasURL: local.canvasSessionURL })
    if (!verified?.ok) throw preparationError(verified?.code || 'uncertain', 'retry-node')
  }
  // Both sides record intent before the single click. A lost acknowledgment
  // pauses observation of this exact node; it cannot return to preparation.
  await save({ intent: true, submissionStartedAt: Date.now() })
  try { await io.report('submitting', { sessionUrl: local.canvasSessionURL, target: { nodeId: local.canvasNodeId, canvasUrl: local.canvasSessionURL } }) }
  catch (error) {
    // Only a definite server-side barrier rejection proves the click has not
    // been authorized. Lost responses retain intent and reconcile the node.
    if (job.batch && error.code === 60045) await save({ intent: false, submissionStartedAt: null })
    throw error
  }
  const receipt = await call('commit')
  await save({ sessionURL: local.canvasSessionURL, videoStep: 'submitted' })
  if (receipt.accepted) await io.report('accepted', { sessionUrl: local.canvasSessionURL })
  return local
}
