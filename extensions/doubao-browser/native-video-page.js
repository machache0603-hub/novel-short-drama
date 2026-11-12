// 按节点直接准备草稿。新节点无需打开输入框；已挂载的输入引擎同步原生状态。
export async function nativeVideoPage(command, payload) {
  const fail = code => { throw Error(code) }
  let checkingParameters = false
  try {
    const api = globalThis.__mojianNativeVideoV1, { job, nodeId } = payload
    if (!api) fail('node_component_unavailable')
    const scope = await api.node(payload), read = () => api.component(scope.read(), nodeId)
    let ctx = read()
    if (ctx.item.title !== job.title) fail('node_draft_conflict')
    checkingParameters = true
    const actions = api.parameters(ctx, job)
    checkingParameters = false
    if (typeof ctx.controller.updateGeneratorRatio !== 'function') fail('node_component_unavailable')
    if (command === 'inspect') return { ok: true, nativeDraft: true, mountedInput: !!api.input(ctx, nodeId) }
    if (!['configure', 'prepare-native-draft', 'verify-native-draft'].includes(command)) fail('parameters')
    const configure = command === 'configure'
    const bindings = payload.bindings || [], references = []
    if (!configure) {
      if (bindings.length !== job.references.length) fail('uncertain')
      for (const [i, binding] of bindings.entries()) {
        const ref = job.references[i]
        if (!ref || binding.assetId !== ref.assetId || binding.sha256 !== ref.sha256 || binding.ownerHash !== scope.ownerHash || binding.canvasId !== ctx.canvasId) fail('uncertain')
        const shared = await api.hash(JSON.stringify(['batch', scope.ownerHash, ctx.canvasId, job.batch.id, ref.assetId, ref.sha256]))
        const legacy = await api.hash(JSON.stringify([job.id, job.attempt || 0, nodeId, i, ref.assetId, ref.sha256]))
        if (![shared, legacy].includes(binding.marker)) fail('uncertain')
        ctx = read()
        const matches = Object.values(ctx.projection.document.itemsById).filter(n => n.ext?.mojian_reference_v1 === binding.marker), item = matches[0]
        let source
        try { source = JSON.parse(item?.ext?.mojian_reference_source_v1) } catch { fail('uncertain') }
        if (matches.length !== 1 || item.id !== binding.itemId || item.kind !== 'image' || item.status !== 'ready' || item.asset?.kind !== 'image' || item.asset.status !== 'success' || item.asset.uri !== binding.uri || source.uri !== binding.uri || source.sha256 !== binding.sha256 || source.ownerHash !== scope.ownerHash || Number(item.asset.meta?.naturalWidth) !== binding.width || Number(item.asset.meta?.naturalHeight) !== binding.height) fail('uncertain')
        references.push({ itemId: item.id, kind: 'image', uri: binding.uri, title: item.title || ref.name || `参考图${i+1}`, previewUrl: item.asset.imageMeta?.thumb?.url || item.asset.imageMeta?.preview?.url, width: binding.width, height: binding.height })
      }
      if (new Set(references.map(r => r.itemId)).size !== references.length) fail('uncertain')
    }
    const byAsset = new Map(job.references.map((ref, i) => [ref.assetId, references[i]]))
    let expected
    if (!configure) {
      if (!Array.isArray(job.promptParts) || !job.promptParts.length || job.promptParts.length > 10000) fail('uncertain')
      const parts = job.promptParts.map(p => {
        if (p.assetId && !p.text && byAsset.get(p.assetId)) return { assetId: p.assetId }
        if (typeof p.text === 'string' && !p.assetId) return { text: p.text.replace(/\r\n?/g, '\n') }
        fail('uncertain')
      })
      const missing = job.references.filter(ref => !parts.some(p => p.assetId === ref.assetId))
      if (missing.length) parts.unshift(...missing.flatMap(ref => [{ assetId: ref.assetId }, { text: ' ' }]), { text: '\n' })
      const content = [{ type: 'paragraph', content: [] }]
      let prompt = ''
      for (const part of parts) {
        if (part.assetId) {
          const ref = byAsset.get(part.assetId), order = references.indexOf(ref) + 1
          content.at(-1).content.push({ type: 'canvasReferenceChip', attrs: { referenceId: null, targetId: ref.itemId, targetType: 'item', order, state: 'retained', displayName: ref.title, mediaKind: 'image', thumbnailUrl: ref.previewUrl || null, attachmentType: null, attachmentResourceId: null } })
          prompt += `{{canvas_ref:${encodeURIComponent(ref.itemId)}}}`
        } else {
          prompt += part.text
          part.text.split('\n').forEach((text, i) => { if (i) content.push({ type: 'paragraph', content: [] }); if (text) content.at(-1).content.push({ type: 'text', text }) })
        }
      }
      expected = { prompt, editorV2Document: { document: { type: 'doc', content }, textMirror: prompt }, references, attachments: [], actionValues: actions, suppressInitialFocus: true }
    }
    const sameRefs = (a, b) => a.length === b.length && a.every((r,i) => r.itemId === b[i].itemId && r.uri === b[i].uri && r.kind === b[i].kind)
    const blank = draft => !draft?.prompt?.trim() && api.emptyDocument(draft?.editorV2Document?.document)
    const refsOnly = doc => !!doc && doc.type === 'doc' && (doc.content || []).every(p => p.type === 'paragraph' && (p.content || []).every(n => n.type === 'text' ? !n.text.trim() : n.type === 'canvasReferenceChip' && references.some(r => r.itemId === n.attrs?.targetId)))
    const matches = draft => draft && draft.prompt === expected.prompt && api.signature(draft.editorV2Document?.document) === api.signature(expected.editorV2Document.document) && sameRefs(draft.references || [], references) && api.sameParameters(draft.actionValues, actions) && !(draft.attachments || []).length
    const check = current => {
      if (current.item.title !== job.title) fail('node_draft_conflict')
      const draft = current.service.drafts.get(nodeId), engine = api.input(current, nodeId)
      if ((draft?.attachments || []).length) fail('node_draft_conflict')
      if (configure) {
        if (!blank(draft) && !api.sameParameters(draft?.actionValues, actions)) fail('node_draft_conflict')
      } else {
        if ((draft?.references || []).some(r => !references.some(w => w.itemId === r.itemId && w.uri === r.uri))) fail('node_draft_conflict')
        const onlyRefs = refsOnly(draft?.editorV2Document?.document) && !(draft.prompt || '').replace(/\{\{canvas_ref:[^}]+\}\}/g,'').trim()
        if (!blank(draft) && !onlyRefs && !matches(draft)) fail('node_draft_conflict')
        for (const binding of bindings) {
          const item = current.projection.document.itemsById[binding.itemId]
          let source
          try { source = JSON.parse(item?.ext?.mojian_reference_source_v1) } catch { fail('uncertain') }
          if (item?.asset?.uri !== binding.uri || item.asset.status !== 'success' || item.ext?.mojian_reference_v1 !== binding.marker || source.sha256 !== binding.sha256 || source.ownerHash !== binding.ownerHash || source.uri !== binding.uri || Number(item.asset.meta?.naturalWidth) !== binding.width || Number(item.asset.meta?.naturalHeight) !== binding.height) fail('uncertain')
        }
      }
      if (engine) {
        const doc = engine.editorRuntime.getDocument(), values = engine.runtime.stores.input.getState().actionValue
        if (!api.emptyDocument(doc) && (!configure && api.signature(doc) !== api.signature(expected.editorV2Document.document) && !refsOnly(doc) || !api.sameParameters(values, actions))) fail('node_draft_conflict')
      }
      return { draft, engine }
    }
    ctx = read()
    check(ctx)
    if (command !== 'verify-native-draft') {
      // 先确认原节点落盘；等待期间重新核对，绝不覆盖用户刚写入的不同正文。
      await ctx.service.ensureItemPersisted()
      ctx = read()
      const { draft, engine } = check(ctx)
      const next = configure ? { prompt: '', references: [], attachments: [], ...draft, actionValues: actions, suppressInitialFocus: true } : { ...draft, ...expected }
      if (!configure) delete next.editorValue
      ctx.service.drafts.save(nodeId, next)
      if (engine) engine.editorRuntime.runProgrammaticUpdate(() => {
        engine.runtime.stores.input.setState({ actionValue: actions })
        if (!configure) engine.editorRuntime.setDocument(expected.editorV2Document)
      })
      if (engine && !configure) next.editorValue = engine.runtime.stores.input.getState().editorValue
      // 同步节点尺寸使用原生变换，不移动其他节点或改变画布视角。
      ctx.controller.updateGeneratorRatio(job.params.aspectRatio)
      ctx.service.drafts.save(nodeId, next)
    }
    const verify = () => {
      const current = read(), { draft, engine } = check(current)
      if (!api.sameParameters(draft?.actionValues, actions) || !configure && !matches(draft)) fail('node_draft_conflict')
      if (engine && (!api.sameParameters(engine.runtime.stores.input.getState().actionValue, actions) || !configure && api.signature(engine.editorRuntime.getDocument()) !== api.signature(expected.editorV2Document.document))) fail('node_draft_conflict')
      return { current, draft }
    }
    const verified = verify()
    if (configure) return { ok: true, nativeDraft: true }
    const fingerprint = await api.fingerprint(verified.draft, verified.current.item.title)
    verify()
    return { ok: true, nativeDraft: true, fingerprint }
  } catch (error) {
    const codes = ['login','verification','page_changed','controls_not_ready','node_creation_unconfirmed','node_component_unavailable','node_draft_conflict','parameters','model_access','uncertain']
    return { ok: false, code: codes.includes(error.message) ? error.message : 'node_component_unavailable', ...(checkingParameters && error.message === 'node_component_unavailable' ? { reason: 'video_parameters_not_ready' } : {}), step: command === 'configure' ? 'configure' : 'prepare-native-draft' }
  }
}
