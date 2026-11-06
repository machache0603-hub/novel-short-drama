// Durable, one-step-at-a-time orchestration. Only the node adapter can touch the
// provider page. Never recover an uncertain click by sending the request again.
export async function advanceVideoPreparation(job, initial, io) {
  let local = initial
  const save = async patch => { local = { ...local, ...patch }; await io.save(local) }
  const call = async (command, extra = {}) => {
    const result = await io.call(command, { job, nodeId: local.canvasNodeId, canvasURL: local.canvasSessionURL, ...extra })
    if (!result?.ok) { const error = new Error(result?.code || 'page_changed'); error.step = result?.step || command; throw error }
    return result
  }
  if (local.intent) return local
  await io.confirmActive()
  if (!local.canvasNodeId) {
    if (local.nodeCreateIntent) {
      const recovered = await call('recover-node')
      await save({ canvasNodeId: recovered.nodeId, videoStep: 'parameters', referenceIndex: 0 })
      return local
    }
    await call('check-canvas')
    await save({ nodeCreateIntent: true })
    const created = await call('create-node')
    await save({ canvasNodeId: created.nodeId, videoStep: 'parameters', referenceIndex: 0 })
    return local
  }
  if (local.videoStep === 'parameters') {
    await call('configure')
    await save({ videoStep: 'references' })
    return local
  }
  if (local.videoStep === 'references') {
    const index = local.referenceIndex || 0
    if (index >= job.references.length) { await save({ videoStep: 'prompt' }); return local }
    if (local.uploadIntent === index) {
      await call('check-reference', { index })
    } else {
      const file = await io.readReference(job.references[index], index)
      await io.confirmActive()
      await save({ uploadIntent: index })
      await call('upload-reference', { index, file })
    }
    await save({ referenceIndex: index + 1, uploadIntent: null })
    return local
  }
  if (local.videoStep === 'prompt') {
    await call('prepare-prompt')
    await save({ videoStep: 'submit' })
    return local
  }
  if (local.videoStep !== 'submit') throw new Error('page_changed')
  await call('verify')
  await io.confirmActive()
  // Both sides record intent before the single click. A lost acknowledgment
  // pauses observation of this exact node; it cannot return to preparation.
  await save({ intent: true, submissionStartedAt: Date.now() })
  await io.report('submitting', { sessionUrl: local.canvasSessionURL })
  const receipt = await call('commit')
  await save({ sessionURL: local.canvasSessionURL, videoStep: 'submitted' })
  if (receipt.accepted) await io.report('accepted', { sessionUrl: local.canvasSessionURL })
  return local
}
