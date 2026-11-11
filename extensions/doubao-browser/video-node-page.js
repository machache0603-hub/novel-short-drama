// 原生节点创建与视频发送分开：只创建空草稿，不调用生成接口。
export async function videoNodePage(command, payload) {
  if (payload.entries) {
    const entries = payload.entries, first = entries[0]
    if (!Array.isArray(entries) || !entries.length || entries.length > (first?.job?.batch?.submitAll ? 100 : 3) || !['plan-node', 'create-planned-node', 'recover-planned-node'].includes(command) || !first?.job?.batch?.id || entries.some(p => p.entries || p.canvasURL !== payload.canvasURL || p.job?.batch?.id !== first.job.batch.id || p.job.deviceId !== first.job.deviceId || p.job.workflowId !== first.job.workflowId || p.job.referenceMode !== 'canvas-v1' || !!p.job.batch.submitAll !== !!first.job.batch.submitAll) || new Set(entries.map(p => p.job.id)).size !== entries.length) return { ok: false, code: 'uncertain', nodeCreationDispatched: false }
    return { ok: true, results: await Promise.all(entries.map(entry => videoNodePage(command, entry))) }
  }
  let dispatched = false
  const fail = code => { throw Error(code) }
  try {
    const { job, canvasURL, plan } = payload
    if (!job?.id || job.retryOf || job.target || location.href !== canvasURL || !/^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(canvasURL)) fail('page_changed')
    const { accountOf } = globalThis.__mojianPageRuntimeV1.get()
    const account = accountOf()
    if (!account) fail('login')
    const hash = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(v => v.toString(16).padStart(2, '0')).join('')
    const ownerHash = await hash(String(account))
    const fiberOf = el => el?.[Object.keys(el).find(k => k.startsWith('__reactFiber$'))]
    const state = globalThis.__mojianVideoCreationV1 ||= { epochs: new WeakMap() }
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
      if (!state.epochs.has(env.binding)) state.epochs.set(env.binding, crypto.randomUUID())
      return { env, projection, epoch: state.epochs.get(env.binding) }
    }
    const ctx = context(), canvasId = ctx.env.runtime.key.canvasId
    const marker = await hash(JSON.stringify([ownerHash, canvasId, job.id, job.attempt || 0]))
    const find = () => {
      const matches = Object.values(context().projection.document.itemsById).filter(n => n.ext?.[markerKey] === marker)
      if (matches.length > 1) fail('node_creation_unconfirmed')
      const n = matches[0]
      if (n && (n.kind !== 'video' || !n.editor || n.createdBy !== 'ai' || !n.id || n.asset && (n.asset.kind !== 'video' || n.asset.status !== 'init' || n.asset.uri))) fail('node_creation_unconfirmed')
      return n
    }
    // 整批网格：按本站下发的行列，在现有内容下方用统一间距排列；原点写入节点标记，
    // 后续节点只读取同批标记，不受视口、手动拖动或创建顺序影响。
    const batchKey = 'mojian_batch_v1', cellKey = 'mojian_cell_v1'
    const cellOf = shape => shape === 'landscape' ? { width: 2560, height: 1440 } : shape === 'portrait' ? { width: 1440, height: 2560 } : { width: 2560, height: 2560 }
    async function planCell() {
      const b = job.batch
      if (b?.layout !== true) return null
      const row = b.row || 0, col = b.col || 0
      if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0 || row > 100 || col > 100) fail('controls_not_ready')
      const batchMark = await hash(JSON.stringify(['batch', ownerHash, canvasId, b.id]))
      const items = Object.values(context().projection.document.itemsById)
      let origin
      for (const n of items) {
        if (n.ext?.[batchKey] !== batchMark) continue
        try { const saved = JSON.parse(n.ext[cellKey]); if (Number.isFinite(saved.ox) && Number.isFinite(saved.oy)) { origin = { x: saved.ox, y: saved.oy }; break } } catch { /* 标记损坏的节点不参与定位 */ }
      }
      if (!origin) {
        const boxes = items.map(n => n.transform).filter(t => t && [t.x, t.y, t.width, t.height].every(Number.isFinite))
        origin = boxes.length ? { x: Math.min(...boxes.map(t => t.x)), y: Math.max(...boxes.map(t => t.y + t.height)) + 960 + (b.refs ? 4400 : 0) } : { x: 0, y: 0 }
      }
      return { batchMark, row, col, shape: b.shape || 'square', ox: origin.x, oy: origin.y }
    }
    const found = find()
    if (command === 'inspect') return { ok: true, canvasId, nativeCreation: true, found: !!found }
    if (command === 'plan-node') {
      if (found) return { ok: true, nodeId: found.id }
      const cell = await planCell()
      return { ok: true, plan: { marker, ownerHash, canvasId, epoch: ctx.epoch, requestId: `mojian-video:${marker}`, ...(cell ? { cell } : {}) } }
    }
    if (!['create-planned-node', 'recover-planned-node'].includes(command) || !plan || plan.marker !== marker || plan.ownerHash !== ownerHash || plan.canvasId !== canvasId || plan.requestId !== `mojian-video:${marker}`) fail('node_creation_unconfirmed')
    if (found) return { ok: true, nodeId: found.id }
    // 同一运行时的 requestId 幂等；刷新后只认持久标记，禁止重做未知创建。
    if (plan.epoch !== ctx.epoch) fail('node_creation_unconfirmed')
    const viewport = ctx.projection.viewport, size = ctx.env.binding.getViewportSize()
    if (!Number.isFinite(viewport.zoom) || viewport.zoom <= 0 || !Number.isFinite(size.width) || !Number.isFinite(size.height)) fail('controls_not_ready')
    const point = { x: (size.width / 2 - viewport.x) / viewport.zoom, y: (size.height / 2 - viewport.y) / viewport.zoom }
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) fail('controls_not_ready')
    const cell = plan.cell
    if (cell && (job.batch?.layout !== true || cell.row !== (job.batch.row || 0) || cell.col !== (job.batch.col || 0) || ![cell.ox, cell.oy].every(Number.isFinite) || typeof cell.batchMark !== 'string')) fail('node_creation_unconfirmed')
    let placed = point, collision = { type: 'avoid-overlap', search: { type: 'axis', axis: 'horizontal', direction: 'forward' } }, ext = { [markerKey]: marker }
    if (cell) {
      // 改画幅时网页以节点中心缩放，所以按单元格中心落点，最终仍居中在格内。
      const box = cellOf(cell.shape)
      placed = { x: cell.ox + cell.col * (box.width + 320) + box.width / 2, y: cell.oy + cell.row * (box.height + 480) + box.height / 2 }
      collision = { type: 'allow-overlap' }
      ext = { ...ext, [batchKey]: cell.batchMark, [cellKey]: JSON.stringify({ r: cell.row, c: cell.col, ox: cell.ox, oy: cell.oy, s: cell.shape }) }
    }
    const nativeDraft = job.batch?.layout === true && job.referenceMode === 'canvas-v1'
    const request = { key: ctx.env.runtime.key, requestId: plan.requestId, size: { width: 2048, height: 2048 }, selectionMode: nativeDraft ? 'preserve' : 'replace', persistence: 'immediate',
      placement: { viewportCenter: placed, viewportZoom: viewport.zoom, intent: { anchor: { type: 'world-point', point: placed, alignment: 'center' }, collision, scope: { type: 'root' } } },
      draft: { kind: 'video', editor: true, title: job.title || '视频', status: 'ready', createdBy: 'ai', asset: { id: '', kind: 'video', uri: '', status: 'init', ext: {} }, ext } }
    context()
    dispatched = true
    const result = ctx.env.runtime.itemCreation.create(request)
    const created = find()
    if (result?.status !== 'created' || !created || created.id !== result.ref?.entityId) fail('node_creation_unconfirmed')
    if (!nativeDraft) ctx.env.viewportRevealRequests?.request({ key: ctx.env.runtime.key, entityId: created.id, policy: { type: 'always-fit', zoom: 'fit', alignment: 'center', paddingScreenPx: { top: 80, right: 80, bottom: 280, left: 80 } } })
    return { ok: true, nodeId: created.id }
  } catch (error) {
    const codes = ['login', 'verification', 'page_changed', 'controls_not_ready', 'node_creation_unconfirmed']
    return { ok: false, code: codes.includes(error.message) ? error.message : dispatched ? 'node_creation_unconfirmed' : 'controls_not_ready', nodeCreationDispatched: dispatched }
  }
}
