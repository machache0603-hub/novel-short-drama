// 在 MAIN 世界运行。整批提交与失败重试只调用画布视频节点自身的组件方法
// （controller.submit / controller.retry），不派发鼠标或键盘事件；
// 找不到唯一、可核验的组件时返回明确错误，由后台暂停，不退回模拟点击。
export async function batchPage(command, payload) {
  const fail = code => { throw Error(code) }
  let dispatched = false
  try {
    const { canvasURL } = payload
    if (location.href !== canvasURL || !/^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(canvasURL)) fail('page_changed')
    const { accountOf } = globalThis.__mojianPageRuntimeV1.get()
    const account = accountOf()
    if (!account) fail('login')
    const hash = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(v => v.toString(16).padStart(2, '0')).join('')
    const ownerHash = await hash(String(account))
    const fiberOf = el => el?.[Object.keys(el).find(k => k.startsWith('__reactFiber$'))]
    const markerKey = 'mojian_video_v1'
    function context() {
      if (location.href !== canvasURL || accountOf() !== account) fail('page_changed')
      if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(e => e.getClientRects().length)) fail('verification')
      const surfaces = [...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(e => e.getClientRects().length)
      if (surfaces.length !== 1) fail('controls_not_ready')
      const environments = new Set()
      for (let f = fiberOf(surfaces[0]), depth = 0; f && depth < 22; f = f.return, depth++) {
        for (let d = f.dependencies?.firstContext; d; d = d.next) {
          const v = d.memoizedValue
          if (v?.runtime?.itemCreation?.create && v.binding?.getProjectionState) environments.add(v)
        }
      }
      if (environments.size !== 1) fail('controls_not_ready')
      const env = [...environments][0], projection = env.binding.getProjectionState(), status = env.runtime.getStatus()
      if (projection.key.canvasId !== env.runtime.key.canvasId || projection.status.phase !== 'ready' || projection.status.readonly || status.phase !== 'ready' || !status.active || status.readonly || !projection.document?.itemsById) fail('controls_not_ready')
      return { surface: surfaces[0], env, projection, canvasId: env.runtime.key.canvasId }
    }
    // 每个视频节点各有一份 controller；只接受绑定到本节点的唯一生成器。
    function component(ctx, nodeId) {
      const nodes = [...ctx.surface.querySelectorAll('.react-flow__node[data-id]')].filter(e => e.dataset.id === nodeId)
      if (nodes.length !== 1) return null
      const resource = nodes[0].querySelector('[data-canvas-open-resource-id]')
      if (resource?.dataset.canvasOpenResourceId !== `video:${nodeId}`) return null
      const candidates = new Set()
      for (let f = fiberOf(resource), depth = 0; f && depth < 24; depth++, f = f.return) {
        const p = f.memoizedProps
        if (p?.node?.data?.entityId === nodeId && p.controller?.generator === true && p.services?.drafts) candidates.add(p)
      }
      if (candidates.size !== 1) return null
      const props = [...candidates][0]
      if (props.services.canvasId !== ctx.canvasId || !props.node.canEdit) return null
      return props
    }
    const markerOf = (ctx, entry) => hash(JSON.stringify([ownerHash, ctx.canvasId, entry.jobId, entry.attempt || 0]))
    const validEntries = list => Array.isArray(list) && list.length <= 128 && list.every(e => e && typeof e.jobId === 'string' && typeof e.nodeId === 'string' && e.jobId && e.nodeId) && new Set(list.map(e => e.nodeId)).size === list.length
    const draftOf = (props, nodeId) => {
      const draft = props.services.drafts.get(nodeId)
      if (!draft || draft.pendingRequest) return null
      const references = draft.references || [], attachments = draft.attachments || []
      if (!(typeof draft.prompt === 'string' && draft.prompt.trim()) && !references.length && !attachments.length) return null
      return { prompt: draft.prompt || '', editorValue: draft.editorValue, editorV2Document: draft.editorV2Document?.document, attachments, instructionValues: draft.actionValues || {} }
    }

    if (command === 'submit-check' || command === 'submit-all') {
      const entries = payload.entries
      if (!validEntries(entries) || !entries.length) fail('uncertain')
      const ctx = context(), ready = [], blocked = []
      for (const entry of entries) {
        const item = ctx.projection.document.itemsById[entry.nodeId], props = component(ctx, entry.nodeId)
        // 必须是本任务创建、尚未生成过的空白视频草稿。
        const owned = item?.kind === 'video' && item.editor === true && item.ext?.[markerKey] === await markerOf(ctx, entry) && (!item.asset || item.asset.status === 'init' && !item.asset.uri)
        const usable = props && typeof props.controller.submit === 'function' && props.controller.phase === 'idle' && !props.controller.submitInFlight && !props.controller.generationBlockReason && props.services.drafts.getPhase(entry.nodeId) === 'idle'
        const submit = owned && usable ? draftOf(props, entry.nodeId) : null
        if (submit && entry.fingerprint) {
          const api = globalThis.__mojianNativeVideoV1, draft = props.services.drafts.get(entry.nodeId)
          const matching = api && /^[a-f0-9]{64}$/.test(entry.fingerprint) && await api.fingerprint(draft, item.title) === entry.fingerprint
          const refsMatch = (draft.references || []).every(ref => {
            const image = context().projection.document.itemsById[ref.itemId]
            return image?.kind === 'image' && image.asset?.status === 'success' && image.asset.uri === ref.uri && Number(image.asset.meta?.naturalWidth) === ref.width && Number(image.asset.meta?.naturalHeight) === ref.height
          })
          let inputMatches = false
          if (matching) {
            const input = api.input({ ...ctx, service: props.services }, entry.nodeId)
            inputMatches = !input || api.signature(input.editorRuntime.getDocument()) === api.signature(draft.editorV2Document?.document) && api.sameParameters(input.runtime.stores.input.getState().actionValue, draft.actionValues)
          }
          if (!matching || !refsMatch || !inputMatches) { blocked.push({ nodeId: entry.nodeId, reason: 'draft' }); continue }
        }
        if (submit) ready.push({ entry, props, submit, draft: props.services.drafts.get(entry.nodeId), item })
        else blocked.push({ nodeId: entry.nodeId, reason: !owned ? 'node' : !props || typeof props.controller.submit !== 'function' ? 'component' : !usable ? 'busy' : 'draft' })
      }
      if (blocked.length) return { ok: false, code: blocked.some(b => b.reason === 'component') ? 'submit_unavailable' : 'controls_not_ready', dispatched: false, blocked }
      // 哈希计算会让出执行权；提交前再核对引用身份，迟到编辑不能混入本次发送。
      const fresh = context()
      for (const row of ready) {
        if (row.entry.fingerprint && (fresh.projection.document.itemsById[row.entry.nodeId] !== row.item || row.props.services.drafts.get(row.entry.nodeId) !== row.draft || component(fresh, row.entry.nodeId)?.controller !== row.props.controller)) blocked.push({ nodeId: row.entry.nodeId, reason: 'draft' })
      }
      if (blocked.length) return { ok: false, code: 'controls_not_ready', dispatched: false, blocked }
      if (command === 'submit-check') return { ok: true }
      // 同一个任务内连续调用全部节点的提交方法，不等待前一个受理。
      context()
      dispatched = true
      const started = ready.map(({ entry, props, submit }) => {
        let pending
        try { pending = Promise.resolve(props.controller.submit(submit, { bindCancel: () => undefined }, 'create')) } catch (error) { pending = Promise.reject(error) }
        const result = { nodeId: entry.nodeId, accepted: false, settled: false, reason: 'pending' }
        // 组件返回 void 不能证明豆包受理；只读取该原节点的新生成状态。
        pending.then(() => { result.settled = true; result.reason = 'no_receipt' }, error => {
          result.settled = true; result.reason = 'component_rejected'
          const code = error?.code ?? error?.response?.data?.code
          if (typeof code === 'number' && Number.isSafeInteger(code) || typeof code === 'string' && /^\d{1,12}$/.test(code)) result.upstreamCode = String(code)
        })
        return result
      })
      const deadline = Date.now() + 40000
      do {
        await Promise.resolve()
        let observed
        try { observed = context() } catch { break }
        for (const result of started) {
          const asset = observed.projection.document.itemsById[result.nodeId]?.asset
          const task = asset?.generationTask
          // init / pendingRequest / 单纯的 Promise 完成都不算受理。
          if (asset && ['generating', 'running', 'reviewing', 'success', 'fail'].includes(asset.status) && (task?.creationTaskId || task?.extras?.canvas_sub_id || asset.uri)) result.accepted = true
        }
        if (started.every(r => r.accepted || r.settled) || Date.now() >= deadline) break
        await new Promise(resolve => setTimeout(resolve, 100))
      } while (true)
      return { ok: true, dispatched: true, results: started.map(({ nodeId, accepted, reason, upstreamCode }) => ({ nodeId, accepted, ...(!accepted ? { reason, ...(upstreamCode ? { upstreamCode } : {}) } : {}) })) }
    }

    if (command !== 'retry-sync') fail('page_changed')
    const entries = payload.entries || []
    if (!validEntries(entries) || typeof payload.batchId !== 'string') fail('uncertain')
    const key = `${canvasURL}:${payload.batchId}`
    const previous = globalThis.__mojianBatchRetryV1
    const stop = watch => { try { watch?.unsubscribe?.() } catch { /* 页面已卸载订阅 */ } clearInterval(watch?.timer) }
    if (!entries.length) {
      if (previous) { stop(previous); globalThis.__mojianBatchRetryV1 = undefined }
      return { ok: true, nodes: {} }
    }
    const ctx = context()
    let watch = previous
    if (!watch || watch.key !== key || watch.binding !== ctx.env.binding) {
      stop(previous)
      watch = { key, binding: ctx.env.binding, states: new Map(), won: new Set(), closed: false, entries: [], left: 0 }
      globalThis.__mojianBatchRetryV1 = watch
    }
    const states = new Map()
    for (const entry of entries) {
      const marker = await markerOf(ctx, entry)
      const old = watch.states.get(entry.nodeId)
      const saved = entry.backoff || {}
      states.set(entry.nodeId, old && old.marker === marker ? old : { marker, retries: 0, lastKey: '', lastAt: 0, idle: 0, misses: 0, stalled: false, unavailable: false, manual: false, kind: '', failures: Math.max(0, Math.min(1000000, Number(saved.failures) || 0)), nextAt: Math.max(0, Math.min(Date.now() + 120000, Number(saved.nextAt) || 0)) })
    }
    watch.states = states
    watch.entries = entries.map(e => e.nodeId)
    watch.left = Number.isInteger(payload.left) && payload.left > 0 ? payload.left : 1
    watch.retryEach = payload.retryEach === true
    // 后台每轮续期；扩展被停用或失联后，页面内的重试自行停止。
    watch.expires = Date.now() + 90000
    // 后台确认过的成片已不在名单内；只统计仍在名单内、尚未上报的本地成片。
    for (const id of [...watch.won]) if (!states.has(id)) watch.won.delete(id)
    const delays = [8000, 15000, 30000, 60000, 120000, 120000]
    watch.check = () => {
      if (globalThis.__mojianBatchRetryV1 !== watch) return
      if (Date.now() > watch.expires) { stop(watch); globalThis.__mojianBatchRetryV1 = undefined; return }
      let current
      try { current = context() } catch { return }
      if (current.env.binding !== watch.binding) return
      const now = Date.now()
      for (const [nodeId, st] of watch.states) {
        const item = current.projection.document.itemsById[nodeId], asset = item?.asset
        if (item?.ext?.[markerKey] !== st.marker || item.kind !== 'video') { st.kind = 'missing'; continue }
        if (asset?.status === 'success' && asset.uri) { st.kind = 'success'; watch.won.add(nodeId); continue }
        if (asset?.status !== 'fail') { st.kind = 'running'; st.idle = 0; st.misses = 0; continue }
        st.kind = 'failed'
      }
      // 画布上的成片数达到目标后，本批所有节点立即停止重试。
      if (!watch.retryEach && watch.won.size >= watch.left) watch.closed = true
      if (watch.closed) return
      for (const [nodeId, st] of watch.states) {
        if (st.kind !== 'failed' || st.stalled || st.unavailable || st.manual) continue
        // 新一次失败的生成 ID 变化也不能跳过退避；页面刷新后沿用检查点。
        if (now < st.nextAt) continue
        const item = current.projection.document.itemsById[nodeId], task = item.asset.generationTask
        const code = String(task?.code ?? '')
        if (code !== '3' && code !== '2') { st.manual = true; continue }
        const taskKey = JSON.stringify([item.asset.id, task?.creationTaskId, task?.extras?.canvas_sub_id])
        const props = component(current, nodeId)
        if (!props || typeof props.controller.retry !== 'function' || typeof props.controller.submit !== 'function') {
          // 节点重新挂载期间组件暂时缺失；持续缺失才判定不可用。
          if (++st.misses >= 10) st.unavailable = true
          continue
        }
        st.misses = 0
        if (props.controller.phase !== 'idle' || props.controller.submitInFlight || props.services.drafts.getPhase(nodeId) !== 'idle') continue
        if (st.lastKey === taskKey) {
          // 上次调用后豆包仍停在同一次失败：按退避再试，多次无效后交回人工。
          if (now - st.lastAt < delays[Math.min(st.idle, delays.length - 1)]) continue
          if (++st.idle >= delays.length) { st.stalled = true; continue }
        } else st.idle = 0
        try {
          if (code === '3') {
            if (props.controller.canRetry !== true) { st.unavailable = true; continue }
            Promise.resolve(props.controller.retry()).catch(() => { /* 原节点继续观察，退避后再核对 */ })
          } else {
            // 审核不通过没有原生重试：仅在本次页面仍保留原提交稿时，按原稿重新提交。
            const drafts = props.services.drafts, saved = drafts.getSubmission(nodeId)
            if (!saved || !saved.editing && !drafts.restoreSubmission(nodeId)) { st.manual = true; continue }
            const submit = draftOf(props, nodeId)
            if (!submit) { st.manual = true; continue }
            Promise.resolve(props.controller.submit(submit, { bindCancel: () => undefined }, 'create')).catch(() => undefined)
          }
          st.retries++; st.lastKey = taskKey; st.lastAt = now
          st.nextAt = now + delays[Math.min(st.failures++, delays.length - 1)]
        } catch { st.unavailable = true }
      }
    }
    if (!watch.unsubscribe && !watch.timer) {
      let queued = false
      const wake = event => {
        if (event && ['viewport', 'viewport-settled', 'preview'].includes(event.reason) || queued) return
        queued = true
        queueMicrotask(() => { queued = false; try { watch.check() } catch { /* 下次事件或定时核对 */ } })
      }
      try { watch.unsubscribe = ctx.env.binding.subscribeProjection(wake) } catch { watch.unsubscribe = undefined }
      watch.timer = setInterval(() => { try { watch.check() } catch { /* 页面重绘中 */ } }, 1000)
    }
    watch.check()
    const nodes = {}
    for (const [nodeId, st] of watch.states) nodes[nodeId] = { retries: st.retries, kind: st.kind, stalled: st.stalled, unavailable: st.unavailable, manual: st.manual, backoff: { failures: st.failures, nextAt: st.nextAt } }
    return { ok: true, closed: watch.closed, nodes }
  } catch (error) {
    const codes = ['login', 'verification', 'page_changed', 'controls_not_ready', 'uncertain', 'submit_unavailable']
    return { ok: false, code: codes.includes(error.message) ? error.message : 'controls_not_ready', dispatched }
  }
}
