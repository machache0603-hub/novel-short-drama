// Restore the native input draft of one rejected video. This does not submit,
// change the remote review result, or create a canvas/video node.
export async function videoRetryPage(command, payload) {
  try {
    const { job, nodeId, canvasURL } = payload
    if (location.href !== canvasURL || !/^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(canvasURL)) throw Error('uncertain')
    if (command !== 'inspect' && (!job?.retryOf || job.target?.nodeId !== nodeId || job.target?.canvasUrl !== canvasURL)) throw Error('uncertain')
    const surfaces = [...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(e => e.getClientRects().length)
    if (surfaces.length !== 1) throw Error('page_changed')
    const nodes = [...surfaces[0].querySelectorAll('.react-flow__node[data-id]')].filter(e => e.dataset.id === nodeId)
    if (nodes.length !== 1) throw Error('uncertain')
    const node = nodes[0], resource = node.querySelector('[data-canvas-open-resource-id]')
    if (resource?.dataset.canvasOpenResourceId !== `video:${nodeId}`) throw Error('uncertain')
    let fiber = resource[Object.keys(resource).find(k => k.startsWith('__reactFiber$'))]
    const candidates = new Set()
    for (let depth = 0; fiber && depth < 24; depth++, fiber = fiber.return) {
      const props = fiber.memoizedProps
      if (props?.node?.data?.entityId === nodeId && props.controller?.generator === true && props.services?.drafts) candidates.add(props)
    }
    if (candidates.size !== 1) throw Error('page_changed')
    const props = [...candidates][0], asset = props.node.data.entity.asset
    if (typeof asset?.id !== 'string' || !asset.id) throw Error('uncertain')
    // The native asset receipt identifies a generation. Item version alone is
    // insufficient: dragging/resizing a node also changes that version.
    const task = asset.generationTask
    const bytes = new TextEncoder().encode(JSON.stringify([asset.id, task?.creationTaskId, task?.extras?.canvas_id, task?.extras?.canvas_sub_id]))
    const generationKey = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join('')
    const rejected = !!node.querySelector('[role="status"][aria-label="审核不通过"],[role="status"][aria-label="审核未通过"]')
    if (command === 'inspect') return { ok: true, generationKey, generationVersion: resource.dataset.canvasGenerationVersion || '', rejected }
    if (generationKey !== job.retryGenerationKey || resource.dataset.canvasGenerationState !== 'pending' || node.querySelector('video[src],source[src],[data-canvas-loading-transition="loading"]') || props.controller.phase !== 'idle' || props.controller.submitInFlight || !props.node.canEdit) throw Error('uncertain')
    if (command === 'verify') return { ok: true }
    if (command !== 'restore') throw Error('page_changed')
    const key = `${job.id}:${job.attempt || 0}:${nodeId}`
    const restored = globalThis.__mojianReviewRetries ||= new Set()
    if (restored.has(key)) return { ok: true }
    if (!rejected) throw Error('uncertain')
    const drafts = props.services.drafts
    if (!['get', 'save', 'getSubmission', 'captureSubmission', 'restoreSubmission', 'getAttachmentSnapshotOwner'].every(k => typeof drafts[k] === 'function')) throw Error('page_changed')
    const owner = drafts.getAttachmentSnapshotOwner(nodeId)
    if (typeof owner?.write !== 'function') throw Error('page_changed')
    // Native submission snapshots disappear on page reload. Rebuild only the
    // input snapshot; parameters, images and prompt are then prepared normally.
    drafts.save(nodeId, { prompt: '', actionValues: {}, references: [], attachments: [] })
    if (!drafts.get(nodeId)) throw Error('page_changed')
    owner.write([])
    drafts.captureSubmission(nodeId)
    if (!drafts.getSubmission(nodeId) || !drafts.restoreSubmission(nodeId)) throw Error('page_changed')
    restored.add(key)
    return { ok: true }
  } catch (error) { return { ok: false, code: error.message === 'uncertain' ? 'uncertain' : 'page_changed', step: 'retry-node' } }
}
