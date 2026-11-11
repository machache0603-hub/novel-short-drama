// 批次准备共用的原生契约。安装只提供方法，不创建节点、不写草稿、不提交生成。
export function installNativeVideoRuntime() {
  if (globalThis.__mojianNativeVideoV1?.version === '0.1.38') return
  const fail = code => { throw Error(code) }
  const fiberOf = el => el?.[Object.keys(el).find(k => k.startsWith('__reactFiber$'))]
  const hash = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('')
  function canvas(payload) {
    if (location.href !== payload.canvasURL || !/^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(payload.canvasURL)) fail('page_changed')
    const { accountOf } = globalThis.__mojianPageRuntimeV1.get(), account = accountOf()
    if (!account) fail('login')
    const read = () => {
      if (location.href !== payload.canvasURL || accountOf() !== account) fail('page_changed')
      if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(e => e.getClientRects().length)) fail('verification')
      const surfaces = [...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(e => e.getClientRects().length)
      if (surfaces.length !== 1) fail('controls_not_ready')
      const surface = surfaces[0], environments = new Set()
      for (let f = fiberOf(surface), depth = 0; f && depth < 22; f = f.return, depth++) {
        for (let d = f.dependencies?.firstContext; d; d = d.next) {
          const v = d.memoizedValue
          if (v?.runtime?.itemCreation?.create && v.binding?.getProjectionState) environments.add(v)
        }
      }
      if (environments.size !== 1) fail('controls_not_ready')
      const env = [...environments][0], projection = env.binding.getProjectionState(), status = env.runtime.getStatus()
      if (projection.key.canvasId !== env.runtime.key.canvasId || projection.status.phase !== 'ready' || projection.status.readonly || status.phase !== 'ready' || !status.active || status.readonly || !projection.document?.itemsById) fail('controls_not_ready')
      return { env, projection, surface, canvasId: projection.key.canvasId }
    }
    return { account, read }
  }
  async function node(payload) {
    const { job, nodeId } = payload
    if (!job?.batch || job.referenceMode !== 'canvas-v1' || job.retryOf || !job.id || !nodeId || job.submissionStarted || job.sessionUrl || job.target && (job.target.nodeId !== nodeId || job.target.canvasUrl !== payload.canvasURL)) fail('uncertain')
    const scope = canvas(payload), initial = scope.read(), ownerHash = await hash(String(scope.account))
    const marker = await hash(JSON.stringify([ownerHash, initial.canvasId, job.id, job.attempt || 0]))
    const read = () => {
      const ctx = scope.read(), item = ctx.projection.document.itemsById[nodeId]
      if (ctx.env.binding !== initial.env.binding || ctx.canvasId !== initial.canvasId) fail('page_changed')
      if (!item || item.kind !== 'video' || item.editor !== true || item.ext?.mojian_video_v1 !== marker || Object.values(ctx.projection.document.itemsById).filter(n => n.ext?.mojian_video_v1 === marker).length !== 1) fail('node_creation_unconfirmed')
      if (item.asset && (item.asset.kind !== 'video' || item.asset.status !== 'init' || item.asset.uri)) fail('uncertain')
      return { ...ctx, item, ownerHash, marker }
    }
    read()
    return { read, ownerHash }
  }
  function component(ctx, nodeId) {
    const nodes = [...ctx.surface.querySelectorAll('.react-flow__node[data-id]')].filter(e => e.dataset.id === nodeId)
    if (nodes.length !== 1) fail('node_component_unavailable')
    const resource = nodes[0].querySelector('[data-canvas-open-resource-id]'), candidates = new Set()
    if (resource?.dataset.canvasOpenResourceId !== `video:${nodeId}`) fail('node_component_unavailable')
    for (let f = fiberOf(resource), depth = 0; f && depth < 24; f = f.return, depth++) {
      const p = f.memoizedProps
      if (p?.node?.data?.entityId === nodeId && p.controller?.generator === true && p.services?.drafts) candidates.add(p)
    }
    if (candidates.size !== 1) fail('node_component_unavailable')
    const props = [...candidates][0], service = props.services, controller = props.controller
    if (service.canvasId !== ctx.canvasId || !props.node.canEdit || typeof service.drafts.get !== 'function' || typeof service.drafts.save !== 'function' || typeof service.drafts.getPhase !== 'function' || typeof service.ensureItemPersisted !== 'function') fail('node_component_unavailable')
    if (controller.submitInFlight || controller.phase !== 'idle' || service.drafts.getPhase(nodeId) !== 'idle' || service.drafts.get(nodeId)?.pendingRequest) fail('uncertain')
    const selection = service.referenceSelection?.getSnapshot?.()
    if (selection?.active && selection.generatorItemId === nodeId) fail('node_draft_conflict')
    return { ...ctx, service, controller, props }
  }
  // 已挂载的输入引擎有独立状态，必须同步；完全未挂载时直接使用节点草稿。
  function input(ctx, nodeId) {
    const composers = [...ctx.surface.querySelectorAll('[data-canvas-generation-composer="video"]')].filter(e => e.dataset.canvasGenerationItemId === nodeId)
    if (!composers.length) return null
    if (composers.length !== 1) fail('node_component_unavailable')
    const composer = composers[0], candidates = new Set()
    for (const el of [composer, ...composer.querySelectorAll('*')].slice(0,400)) {
      for (let f = fiberOf(el), depth = 0; f && depth < 55; f = f.return, depth++) {
        for (let d = f.dependencies?.firstContext; d; d = d.next) {
          const v = d.memoizedValue
          if (v?.runtime?.stores?.input?.getState && v.editorRuntime?.setDocument) candidates.add(v)
        }
      }
    }
    if (candidates.size !== 1) fail('node_component_unavailable')
    const engine = [...candidates][0], { runtime, editorRuntime } = engine
    if (runtime.identity?.inputId !== `canvas-generator:${ctx.canvasId}:${nodeId}` || runtime.identity.chatId !== ctx.service.conversationId || typeof runtime.stores.input.setState !== 'function' || typeof editorRuntime.getDocument !== 'function' || typeof editorRuntime.runProgrammaticUpdate !== 'function') fail('node_component_unavailable')
    return engine
  }
  function parameters(ctx, job) {
    const expected = { 'seedance-2.0': 'Seedance 2.0', 'seedance-2.0-fast': 'Seedance 2.0 Fast' }[job.model]
    if (!expected || ![5,10,15].includes(job.params?.durationSec) || !['16:9','9:16','1:1'].includes(job.params?.aspectRatio) || job.params.resolution !== '720p') fail('parameters')
    const snapshot = ctx.service.instructionSets?.getSnapshot?.({ conversationId: ctx.service.conversationId })
    if (snapshot?.status !== 'ready' || !snapshot.data?.video) fail('node_component_unavailable')
    const instruction = snapshot.data.video, selectors = [], groups = []
    let visited = 0
    const walk = (value, depth = 0) => {
      if (++visited > 1000 || depth > 12) fail('parameters')
      if (!value || typeof value !== 'object') return
      if (value.key === 'video-model' && Array.isArray(value.option_list)) selectors.push(value)
      if (value.configs && value.collaborated_dropdown_box_id !== undefined) groups.push(value)
      for (const [key, child] of Object.entries(value)) {
        if (key === 'template' && typeof child === 'string') { if (child.length > 1000000) fail('parameters'); try { walk(JSON.parse(child), depth + 1) } catch { fail('parameters') } }
        else if (child && typeof child === 'object' && !['configs','ext','extra','icon','dark_mode_icon','subscribe_config','tags'].includes(key)) walk(child, depth + 1)
      }
    }
    walk(instruction.instruction_conf?.instruction_item_list)
    if (selectors.length !== 1) fail('parameters')
    const selector = selectors[0], models = selector.option_list.filter(o => o.display_text === expected || o.selected_display_text === expected)
    if (models.length !== 1 || !models[0].option_key) fail('parameters')
    const model = models[0]
    if (model.subscribe_config?.need_upgrade || model.disabled || model.is_disabled) fail('model_access')
    const configs = groups.filter(g => String(g.collaborated_dropdown_box_id) === String(selector.id)).map(g => g.configs[String(model.id)]).filter(Boolean)
    if (configs.length !== 1 || configs[0].id !== model.option_key) fail('parameters')
    let options
    try { options = configs[0].selectors.map(s => JSON.parse(s.template)) } catch { fail('parameters') }
    const ratios = options.filter(s => s.key === 'video-ratio'), durations = options.filter(s => s.key === 'video-duration')
    if (ratios.length !== 1 || durations.length !== 1) fail('parameters')
    const ratio = (ratios[0].option_list || []).filter(o => o.option_key === job.params.aspectRatio), duration = durations[0], seconds = job.params.durationSec
    if (ratio.length !== 1 || ![duration.lower_bound,duration.upper_bound,duration.step_length].every(Number.isFinite) || duration.step_length <= 0 || seconds < duration.lower_bound || seconds > duration.upper_bound || (seconds-duration.lower_bound)%duration.step_length) fail('parameters')
    const metadata = option => ({ value: option.option_key, label: option.display_text, selectedLabel: option.selected_display_text || option.display_text, messageText: option.message_text || '', id: option.id, actionBarItemId: instruction.item_id, chatId: ctx.service.conversationId })
    return { 'video-model': model.option_key, 'video-ratio': job.params.aspectRatio, 'video-duration': String(seconds),
      __input_action_control_values__: { 'video-model': metadata(model), 'video-ratio': metadata(ratio[0]), 'video-duration': { ...metadata({ id: seconds, option_key: String(seconds), display_text: `${seconds}s`, message_text: `${seconds}s` }), submitKey: 'video-duration' } } }
  }
  const sameParameters = (a, b) => ['video-model','video-ratio','video-duration'].every(k => a?.[k] === b[k] && ['value','id','actionBarItemId','chatId','submitKey'].every(f => a.__input_action_control_values__?.[k]?.[f] === b.__input_action_control_values__?.[k]?.[f]))
  const signature = doc => {
    const walk = n => {
      if (!n || typeof n !== 'object') return ['invalid']
      if (n.type === 'text') return ['text', n.text]
      if (n.type === 'canvasReferenceChip') return ['ref', n.attrs?.targetId, n.attrs?.targetType, n.attrs?.state, n.attrs?.mediaKind]
      const children = []
      for (const child of n.content || []) { const v = walk(child), previous = children.at(-1); if (v[0] === 'text' && previous?.[0] === 'text') previous[1] += v[1]; else children.push(v) }
      return [n.type, children]
    }
    return JSON.stringify(walk(doc))
  }
  const emptyDocument = doc => !doc || doc.type === 'doc' && (doc.content || []).every(p => p.type === 'paragraph' && (p.content || []).every(n => n.type === 'text' && !n.text.trim()))
  const fingerprint = (draft, title) => hash(JSON.stringify([title, draft.prompt, signature(draft.editorV2Document?.document),
    ['video-model','video-ratio','video-duration'].map(k => [draft.actionValues?.[k], ...['value','id','actionBarItemId','chatId','submitKey'].map(f => draft.actionValues?.__input_action_control_values__?.[k]?.[f])]),
    (draft.references || []).map(r => [r.itemId,r.kind,r.uri,r.width,r.height]), draft.attachments || []]))
  globalThis.__mojianNativeVideoV1 = { version: '0.1.38', canvas, node, component, input, parameters, sameParameters, signature, emptyDocument, fingerprint, hash }
}
