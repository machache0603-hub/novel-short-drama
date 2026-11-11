// Runs in MAIN, scoped to one pending video composer. Uses the canvas's own
// item creation, draft store and ProseMirror schema; never submits generation.
export async function nativeReferencePage(command, payload) {
  const fail = (code = 'direct_reference_adapter') => { throw Error(code) }
  try {
    const { job, nodeId, canvasURL } = payload
    if (job?.referenceMode !== 'canvas-v1' || !nodeId || location.href !== canvasURL || !/^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(canvasURL)) fail('page_changed')
    const { require, accountOf } = globalThis.__mojianPageRuntimeV1.get()
    // Keep the same capability contract as direct-reference-page.js. The
    // registration service also resolves uploaded image URLs for the canvas.
    function resourceAPI() {
      const valid = value => value && typeof value.ResourceRegister === 'function' && typeof value.GetFileURL === 'function'
      const cache = globalThis.__mojianResourceAPIV1 ||= new WeakMap()
      const saved = cache.get(require)
      if (saved && require.m?.[saved.id] === saved.factory && valid(saved.api)) return saved.api
      const modules = Object.entries(require.m || {})
      if (modules.length > 20000) fail()
      const candidates = modules.filter(([, factory]) => {
        const source = Function.prototype.toString.call(factory)
        return source.includes('ResourceRegister') && source.includes('GetFileURL')
      })
      if (!candidates.length || candidates.length > 16) fail()
      const matches = new Map()
      for (const [id, factory] of candidates) {
        const exports = require(id), values = [exports, ...Object.values(exports || {})]
        if (values.length > 200) fail()
        for (const api of values) if (valid(api)) matches.set(api, { id, factory, api })
      }
      if (matches.size !== 1) fail()
      const resolved = [...matches.values()][0]
      cache.set(require, resolved)
      return resolved.api
    }
    const account = accountOf()
    if (!account) fail('login')
    const hash = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(v => v.toString(16).padStart(2, '0')).join('')
    const ownerHash = await hash(String(account))
    const visible = el => !!el?.getClientRects().length
    const fiberOf = el => el?.[Object.keys(el).find(k => k.startsWith('__reactFiber$'))]
    const state = globalThis.__mojianNativeReferencesV1 ||= { epochs: new WeakMap() }
    const extKey = 'mojian_reference_v1'
    const sourceKey = 'mojian_reference_source_v1'
    const nativeScope = payload.nativeDraft ? await globalThis.__mojianNativeVideoV1.node(payload) : null
    function context() {
      if (location.href !== canvasURL || accountOf() !== account) fail('page_changed')
      if (nativeScope) {
        const ctx = globalThis.__mojianNativeVideoV1.component(nativeScope.read(), nodeId)
        if (!state.epochs.has(ctx.env.binding)) state.epochs.set(ctx.env.binding, crypto.randomUUID())
        return { ...ctx, epoch: state.epochs.get(ctx.env.binding) }
      }
      const surfaces = [...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(visible)
      if (surfaces.length !== 1) fail('controls_not_ready')
      const surface = surfaces[0]
      const composers = [...surface.querySelectorAll('[data-canvas-generation-composer="video"]')].filter(el => el.dataset.canvasGenerationItemId === nodeId && visible(el))
      const nodes = [...surface.querySelectorAll('.react-flow__node[data-id]')].filter(el => el.dataset.id === nodeId)
      if (composers.length !== 1 || nodes.length !== 1) fail('editor_not_ready')
      const c = composers[0], resource = nodes[0].querySelector('[data-canvas-open-resource-id]')
      if (resource?.dataset.canvasOpenResourceId !== `video:${nodeId}` || resource.dataset.canvasGenerationState !== 'pending' || nodes[0].querySelector('video[src],source[src],[data-canvas-loading-transition="loading"]')) fail('uncertain')
      const editor = c.querySelector('[contenteditable="true"]')?.editor
      if (!editor?.schema?.nodes?.canvasReferenceChip || !editor.view?.dispatch || !editor.getJSON) fail()
      const services = new Map(), environments = new Set()
      for (let f = fiberOf(c), depth = 0; f && depth < 34; f = f.return, depth++) {
        const p = f.memoizedProps
        if (p?.services?.drafts && p.controller && (p.itemId === nodeId || p.node?.data?.entity?.id === nodeId)) services.set(p.services, p.controller)
      }
      for (let f = fiberOf(surface), depth = 0; f && depth < 22; f = f.return, depth++) {
        for (let d = f.dependencies?.firstContext; d; d = d.next) {
          const v = d.memoizedValue
          if (v?.runtime?.itemCreation?.create && v.binding?.getProjectionState) environments.add(v)
        }
      }
      if (services.size !== 1 || environments.size !== 1) fail()
      const [service, controller] = [...services][0], env = [...environments][0]
      const projection = env.binding.getProjectionState()
      if (service.canvasId !== env.runtime.key.canvasId || projection.key.canvasId !== service.canvasId || projection.status.phase !== 'ready' || projection.status.readonly || !projection.document?.itemsById?.[nodeId]) fail('page_changed')
      if (controller.submitInFlight || !['idle', 'preparing'].includes(controller.phase) || service.drafts.get(nodeId)?.pendingRequest) fail('uncertain')
      if (!state.epochs.has(env.binding)) state.epochs.set(env.binding, crypto.randomUUID())
      return { c, editor, service, controller, env, projection, epoch: state.epochs.get(env.binding) }
    }
    const legacyMarkerFor = (index, sha256) => hash(JSON.stringify([job.id, job.attempt || 0, nodeId, index, job.references[index]?.assetId, sha256]))
    // 仅同批、同豆包账号、同画布、同资产版本共享；旧任务已有标记仍可核验。
    const markerFor = (index, sha256) => job.batch ? hash(JSON.stringify(['batch', ownerHash, context().service.canvasId, job.batch.id, job.references[index]?.assetId, sha256])) : legacyMarkerFor(index, sha256)
    function findItem(ctx, marker) {
      const matches = Object.values(ctx.projection.document.itemsById).filter(item => item.ext?.[extKey] === marker)
      if (matches.length > 1) fail('uncertain')
      return matches[0]
    }
    function validateItem(item, binding) {
      if (!item || item.id !== binding.itemId || item.kind !== 'image' || item.status !== 'ready' || item.asset?.kind !== 'image' || item.asset.status !== 'success' || item.asset.uri !== binding.uri || item.ext?.[extKey] !== binding.marker || Number(item.asset.meta?.naturalWidth) !== binding.width || Number(item.asset.meta?.naturalHeight) !== binding.height) fail('uncertain')
      let source
      try { source = JSON.parse(item.ext[sourceKey]) } catch { fail('uncertain') }
      if (source.uri !== binding.uri || source.sha256 !== binding.sha256 || source.ownerHash !== binding.ownerHash) fail('uncertain')
    }
    function imageBinding(ctx, item, plan) {
      const binding = { itemId: item.id, canvasId: ctx.service.canvasId, ownerHash, marker: plan.marker, assetId: plan.assetId, sha256: plan.sha256, uri: plan.uri, width: plan.width, height: plan.height }
      validateItem(item, binding)
      return binding
    }
    const ctx = context()
    if (command === 'inspect') return { ok: true, canvasId: ctx.service.canvasId, nativeEditor: true, itemCreation: true }
    if (['find-image', 'plan-image', 'bind-image'].includes(command)) {
      const { index, meta } = payload, ref = job.references[index]
      if (!ref || !meta || ref.sha256 !== meta.sha256 || !/^[a-f0-9]{64}$/.test(meta.sha256) || !['image/jpeg', 'image/png', 'image/webp'].includes(meta.mime) || !Number.isInteger(meta.width) || !Number.isInteger(meta.height) || meta.width <= 0 || meta.height <= 0 || meta.width * meta.height > 40000000) fail('uncertain')
      const sharedMarker = await markerFor(index, meta.sha256), legacyMarker = await legacyMarkerFor(index, meta.sha256)
      let marker = command === 'bind-image' ? payload.plan?.marker : sharedMarker
      if (![sharedMarker, legacyMarker].includes(marker)) fail('uncertain')
      let current = context(), existing = findItem(current, marker)
      if (command === 'find-image') {
        if (!existing && legacyMarker !== marker) { marker = legacyMarker; existing = findItem(current, marker) }
        if (!existing) return { ok: true }
        const binding = imageBinding(current, existing, { marker, assetId: ref.assetId, sha256: meta.sha256, uri: existing.asset?.uri, width: meta.width, height: meta.height })
        await current.service.ensureItemPersisted()
        validateItem(findItem(context(), marker), binding)
        return { ok: true, binding }
      }
      if (command === 'plan-image') {
        const source = payload.resource
        if (!source?.uri || source.ownerHash !== ownerHash || !source.resourceId || source.sha256 !== meta.sha256) fail('uncertain')
        const plan = { marker, ownerHash, canvasId: current.service.canvasId, epoch: current.epoch, assetId: ref.assetId, sha256: meta.sha256, uri: source.uri, width: meta.width, height: meta.height }
        if (existing) return { ok: true, plan }
        if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(meta.preview) || meta.preview.length > 150000) fail()
        const result = await resourceAPI().GetFileURL({ uris: [source.uri], type: 'image', format: meta.mime.slice(6), expire_second: 3600 })
        const fileURL = result?.data?.file_urls?.[0]?.main_url || result?.data?.file_urls?.[0]?.back_url
        if (typeof fileURL !== 'string' || !fileURL.startsWith('https://')) fail('direct_reference_upload')
        current = context()
        const size = { width: meta.width, height: meta.height }
        const image = { uri: source.uri, url: fileURL, width: String(meta.width), height: String(meta.height), format: meta.mime.slice(6) }
        const preview = { ...image, url: meta.preview }
        const owner = current.projection.document.itemsById[nodeId], target = owner.transform
        let point = { x: target.x - meta.width - 160, y: target.y + index * (meta.height + 80) }, direction = 'backward'
        // 整批网格：参考图统一排在网格上方一行，底边对齐，从左向右找空位。
        let grid
        try { grid = job.batch?.layout === true ? JSON.parse(owner.ext?.mojian_cell_v1) : null } catch { grid = null }
        if (grid && Number.isFinite(grid.ox) && Number.isFinite(grid.oy)) { point = { x: grid.ox, y: grid.oy - 480 - meta.height }; direction = 'forward' }
        plan.request = { key: current.env.runtime.key, requestId: `mojian-reference:${marker}`, size, selectionMode: 'preserve', persistence: 'immediate',
          placement: { viewportCenter: point, viewportZoom: current.projection.viewport.zoom, intent: { anchor: { type: 'world-point', point, alignment: 'top-left' }, collision: { type: 'avoid-overlap', search: { type: 'axis', axis: 'horizontal', direction } }, scope: { type: 'root' } } },
          draft: { kind: 'image', title: ref.name || `参考图${index + 1}`, status: 'ready', createdBy: 'user', ext: { [extKey]: marker, [sourceKey]: JSON.stringify({ uri: source.uri, sha256: meta.sha256, ownerHash }) },
            asset: { id: source.uri, kind: 'image', uri: source.uri, status: 'success', generatedBy: 'user_post', meta: { naturalWidth: meta.width, naturalHeight: meta.height, mime: meta.mime }, ext: {}, imageMeta: { thumb: preview, preview, original: image, originalRaw: image, downloadUrl: fileURL } } } }
        return { ok: true, plan }
      }
      const plan = payload.plan
      if (!plan || plan.marker !== marker || plan.ownerHash !== ownerHash || plan.assetId !== ref.assetId || plan.sha256 !== meta.sha256 || plan.canvasId !== current.service.canvasId || plan.width !== meta.width || plan.height !== meta.height) fail('uncertain')
      if (!existing) {
        // Same runtime requestId is natively idempotent. After navigation only
        // reconcile the durable item marker; never repeat an unknown creation.
        if (plan.epoch !== current.epoch || !plan.request || plan.request.draft?.ext?.[extKey] !== marker || plan.request.draft.asset?.uri !== plan.uri) fail('uncertain')
        const result = current.env.runtime.itemCreation.create(plan.request)
        if (result?.status !== 'created' || !result.ref?.entityId) fail()
        existing = findItem(context(), marker)
        if (existing?.id !== result.ref.entityId) fail('uncertain')
      }
      const binding = imageBinding(context(), existing, plan)
      await context().service.ensureItemPersisted()
      validateItem(findItem(context(), marker), binding)
      return { ok: true, binding }
    }
    const bindings = payload.bindings || []
    async function verifyImages(count) {
      const current = context()
      if (!Number.isInteger(count) || count < 0 || count > job.references.length || bindings.length < count) fail('uncertain')
      const result = []
      for (let i = 0; i < count; i++) {
        const binding = bindings[i], ref = job.references[i]
        if (!binding || binding.assetId !== ref.assetId || binding.sha256 !== ref.sha256 || binding.ownerHash !== ownerHash || binding.canvasId !== current.service.canvasId || ![await markerFor(i, ref.sha256), await legacyMarkerFor(i, ref.sha256)].includes(binding.marker)) fail('uncertain')
        const item = findItem(context(), binding.marker)
        validateItem(item, binding)
        result.push({ itemId: item.id, kind: 'image', uri: binding.uri, title: item.title || ref.name || `参考图${i + 1}`, previewUrl: item.asset.imageMeta?.thumb?.url || item.asset.imageMeta?.preview?.url, width: binding.width, height: binding.height })
      }
      if (new Set(result.map(r => r.itemId)).size !== count) fail('uncertain')
      return result
    }
    if (command === 'verify-reference') {
      await verifyImages(payload.index + 1)
      return { ok: true }
    }
    if (!['prepare-prompt', 'verify-prompt', 'check-draft'].includes(command)) fail()
    if (nativeScope) fail('uncertain')
    const references = await verifyImages(job.references.length)
    const referenceByAsset = new Map(job.references.map((ref, i) => [ref.assetId, references[i]]))
    if (!Array.isArray(job.promptParts) || !job.promptParts.length || job.promptParts.length > 10000) fail('uncertain')
    const parts = job.promptParts.map(part => {
      if (part.assetId && !part.text && referenceByAsset.has(part.assetId)) return { assetId: part.assetId }
      if (typeof part.text === 'string' && !part.assetId) return { text: part.text.replace(/\r\n?/g, '\n') }
      fail('uncertain')
    })
    // Selected images without an inline mention still become actual references.
    const missing = job.references.filter(ref => !parts.some(p => p.assetId === ref.assetId))
    if (missing.length) parts.unshift(...missing.flatMap(ref => [{ assetId: ref.assetId }, { text: ' ' }]), { text: '\n' })
    const paragraphs = [{ type: 'paragraph', content: [] }]
    for (const part of parts) {
      if (part.assetId) {
        const ref = referenceByAsset.get(part.assetId), order = references.indexOf(ref) + 1
        paragraphs.at(-1).content.push({ type: 'canvasReferenceChip', attrs: { referenceId: null, targetId: ref.itemId, targetType: 'item', order, state: 'retained', displayName: ref.title, mediaKind: 'image', thumbnailUrl: ref.previewUrl || null, attachmentType: null, attachmentResourceId: null } })
      } else {
        const lines = part.text.split('\n')
        lines.forEach((text, i) => { if (i) paragraphs.push({ type: 'paragraph', content: [] }); if (text) paragraphs.at(-1).content.push({ type: 'text', text }) })
      }
    }
    const expected = { type: 'doc', content: paragraphs }
    const signature = doc => {
      const walk = n => {
        if (n.type === 'text') return ['text', n.text]
        if (n.type === 'canvasReferenceChip') return ['ref', n.attrs?.targetId, n.attrs?.targetType, n.attrs?.state, n.attrs?.mediaKind]
        const children = []
        for (const child of n.content || []) {
          const value = walk(child), previous = children.at(-1)
          // ProseMirror merges adjacent text nodes during normalization.
          if (value[0] === 'text' && previous?.[0] === 'text') previous[1] += value[1]
          else children.push(value)
        }
        return [n.type, children]
      }
      return JSON.stringify(walk(doc))
    }
    const blankOrRefs = doc => (doc.content || []).every(n => n.type === 'paragraph' && (n.content || []).every(x => x.type === 'text' ? !x.text.trim() : x.type === 'canvasReferenceChip' && references.some(r => r.itemId === x.attrs?.targetId)))
    const checkDraft = current => {
      const draft = current.service.drafts.get(nodeId), refs = draft?.references || []
      if ((draft?.attachments || []).length || current.c.querySelector('[data-testid="attachment-image-card"]') || refs.length !== references.length || refs.some((r, i) => r.itemId !== references[i].itemId || r.uri !== references[i].uri || r.kind !== 'image')) fail('uncertain')
      if (signature(current.editor.getJSON()) !== signature(expected) || !draft?.editorV2Document?.document || signature(draft.editorV2Document.document) !== signature(expected)) fail('uncertain')
      const serialized = current.editor.getText({ blockSeparator: '\n' })
      if (draft.prompt !== serialized || references.some(r => !serialized.includes(`{{canvas_ref:${encodeURIComponent(r.itemId)}}}`))) fail('uncertain')
    }
    if (command === 'prepare-prompt' || command === 'check-draft') {
      let current = context()
      const draft = current.service.drafts.get(nodeId) || {}
      if ((draft.attachments || []).length || (draft.references || []).some(r => !references.some(w => w.itemId === r.itemId && w.uri === r.uri)) || (!blankOrRefs(current.editor.getJSON()) && signature(current.editor.getJSON()) !== signature(expected))) fail('uncertain')
      if (command === 'check-draft') return { ok: true, empty: blankOrRefs(current.editor.getJSON()) }
      current.service.drafts.save(nodeId, { ...draft, references, attachments: [] })
      // Native reference effects must see the new list before editing its doc.
      await new Promise(resolve => setTimeout(resolve, 80))
      current = context()
      if (!blankOrRefs(current.editor.getJSON()) && signature(current.editor.getJSON()) !== signature(expected)) fail('uncertain')
      const document = current.editor.schema.nodeFromJSON(expected)
      const tr = current.editor.state.tr.replaceWith(0, current.editor.state.doc.content.size, document.content).setMeta('canvasReferenceChip:programmatic', true).setMeta('addToHistory', false)
      current.editor.view.dispatch(tr)
      // Dispatch updates the input engine; persist its native text mirror too.
      const text = current.editor.getText({ blockSeparator: '\n' })
      const updated = current.service.drafts.get(nodeId) || {}
      current.service.drafts.save(nodeId, { ...updated, prompt: text, editorV2Document: { document: current.editor.getJSON(), textMirror: text }, references, attachments: [] })
      await new Promise(resolve => setTimeout(resolve, 80))
    }
    checkDraft(context())
    await verifyImages(job.references.length)
    return { ok: true }
  } catch (error) {
    return { ok: false, code: ['node_component_unavailable', 'node_draft_conflict', 'node_creation_unconfirmed', 'verification', 'uncertain', 'page_changed', 'editor_not_ready', 'controls_not_ready', 'login', 'direct_reference_upload'].includes(error.message) ? error.message : 'direct_reference_adapter' }
  }
}
