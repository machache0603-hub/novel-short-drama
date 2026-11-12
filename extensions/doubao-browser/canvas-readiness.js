// 两层只读结果合并；DOM 外壳不能替代原生状态，未知会话不能当作失效。
export async function verifyCanvasReadiness(result, sessionURL, io) {
  const runtime = await io.runtime(sessionURL)
  if (runtime?.ok === false) return runtime
  const checked = await io.session({ sessionURL, detailed: true, checkChain: !runtime?.ready, confirmUnready: !runtime?.ready })
  if (checked?.unavailable || checked?.ok === false) return checked
  if (result.noCanvasEntry && checked?.readable) return { ok: true, notCanvas: true, reason: 'canvas_runtime_not_ready' }
  if (runtime?.ready && checked?.valid) return runtime
  return { ...result, ready: false, waiting: true, reason: checked?.reason || runtime?.reason || 'canvas_runtime_not_ready' }
}

// MAIN 世界只读探针：页面外壳、真实画布运行时和节点参数分别核验。
export async function canvasReadinessPage(payload) {
  const waiting = reason => ({ ok: true, waiting: true, reason })
  const visible = e => !!e?.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
  try {
    if (location.href !== payload.sessionURL) return { ok: false, code: 'page_changed' }
    if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(visible)) return { ok: false, code: 'verification' }
    if ([...document.querySelectorAll('button,[role="button"]')].some(e => visible(e) && /^(登录|登录豆包|立即登录)$/.test((e.getAttribute('aria-label') || e.innerText || '').trim()))) return { ok: false, code: 'login' }
    const rt = globalThis.__mojianPageRuntimeV1?.get()
    if (!rt?.accountOf?.()) return waiting('session_probe_unavailable')
    const native = globalThis.__mojianNativeVideoV1
    if (!native) return waiting('canvas_runtime_not_ready')
    const scope = native.canvas({ canvasURL: payload.sessionURL }), ctx = scope.read()
    const documentId = globalThis.__mojianCanvasDocumentV1 ||= crypto.randomUUID()
    const accountHash = await native.hash(String(scope.account))
    const current = scope.read()
    if (current.env.binding !== ctx.env.binding || current.canvasId !== ctx.canvasId) return { ok: false, code: 'page_changed' }
    if (payload.nodeId) {
      const node = native.component(ctx, payload.nodeId)
      try { native.parameters(node, payload.job) }
      catch (error) {
        if (error.message === 'node_component_unavailable') return { ...waiting('video_parameters_not_ready'), documentId, canvasId: ctx.canvasId, accountHash }
        throw error
      }
    }
    return { ok: true, ready: true, sessionURL: payload.sessionURL, documentId, canvasId: ctx.canvasId, accountHash }
  } catch (error) {
    if (['login', 'verification', 'page_changed', 'parameters', 'model_access', 'uncertain', 'node_draft_conflict'].includes(error.message)) return { ok: false, code: error.message }
    return waiting(error.message === 'direct_reference_adapter' ? 'session_probe_unavailable' : 'canvas_runtime_not_ready')
  }
}

// 刷新前独立核验；找不到唯一状态、人工草稿或未决动作时拒绝刷新。
export async function canvasRefreshSafetyPage(payload) {
  const visible = e => !!e?.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
  try {
    if (location.href !== payload.url || !/^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(payload.url)) return { safe: false }
    if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(visible)) return { safe: false }
    if ([...document.querySelectorAll('button,[role="button"]')].some(e => visible(e) && /^(登录|登录豆包|立即登录)$/.test((e.getAttribute('aria-label') || e.innerText || '').trim()))) return { safe: false }
    if (globalThis.__mojianBatchRetryV1) return { safe: false }
    const documentId = globalThis.__mojianCanvasDocumentV1 ||= crypto.randomUUID()
    const outer = [...document.querySelectorAll('textarea,[contenteditable="true"]')].filter(e => visible(e) && !e.closest('[role="application"][aria-label="无限画布"]'))
    if (outer.some(e => (e.value || e.textContent || '').trim())) return { safe: false }
    const surfaces = [...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(visible)
    if (!surfaces.length) return { safe: !payload.nodes.length, documentId }
    const api = globalThis.__mojianNativeVideoV1
    if (!api) return { safe: false }
    const ctx = api.canvas({ canvasURL: payload.url }).read()
    const allowed = new Set(payload.nodes.map(n => n.nodeId))
    if (payload.nodes.some(n => !ctx.projection.document.itemsById[n.nodeId])) return { safe: false }
    for (const item of Object.values(ctx.projection.document.itemsById)) {
      if (item.kind !== 'video') continue
      if (['pending', 'generating', 'processing', 'running'].includes(item.asset?.status) || ['pending', 'generating', 'processing'].includes(item.status)) return { safe: false }
      if (!allowed.has(item.id)) { if (item.editor === true) return { safe: false }; continue }
      const node = api.component(ctx, item.id), saved = payload.nodes.find(n => n.nodeId === item.id)
      const draft = node.service.drafts.get(item.id)
      // 已写入的任务草稿须有持久指纹；不能丢弃人工更改或未确认的写入。
      if (draft?.prompt?.trim() || draft?.references?.length || draft?.attachments?.length) {
        if (!saved.fingerprint || await api.fingerprint(draft, item.title) !== saved.fingerprint) return { safe: false }
      }
      const engine = api.input(node, item.id)
      if (engine && !api.emptyDocument(engine.editorRuntime.getDocument()) && !saved.fingerprint) return { safe: false }
      if (engine && saved.fingerprint && api.signature(engine.editorRuntime.getDocument()) !== api.signature(draft?.editorV2Document?.document)) return { safe: false }
    }
    return { safe: true, canvasId: ctx.canvasId, documentId }
  } catch { return { safe: false } }
}
