// Work canvas video nodes only. Never target the surrounding chat composer.
(() => {
  const prior = globalThis.mojianVideoNodeAdapter
  const version = '0.1.35'
  if (prior?.version === version) return
  if (prior?.listener) chrome.runtime.onMessage.removeListener(prior.listener)
  prior?.stopWatching?.()
  const created = prior?.created || new Map(), committed = prior?.committed || new Set()
  const staged = prior?.staged || new Map()
  let step = ''
  let watched
  const visible = el => !!el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const label = el => (el.getAttribute('aria-label') || el.title || el.innerText || '').trim()
  const one = list => { if (list.length !== 1) throw new Error('page_changed'); return list[0] }
  const normalized = text => text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim()
  const jobKey = job => job.pool ? `${job.id}:${job.attempt}` : job.id
  const surface = () => one([...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(visible))
  function guard(payload) {
    if (!/^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(location.href) || location.href !== payload.canvasURL) throw new Error('page_changed')
    if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(visible)) throw new Error('verification')
    if ([...document.querySelectorAll('button,[role="button"]')].some(el => visible(el) && /^(登录|登录豆包|立即登录)$/.test(label(el)))) throw new Error('login')
    return surface()
  }
  function waitFor(read, timeout = 20000) {
    return new Promise((resolve, reject) => {
      let observer, timer, interval
      const finish = (err, value) => { observer?.disconnect(); clearTimeout(timer); clearInterval(interval); err ? reject(err) : resolve(value) }
      const check = () => { try { const value = read(); if (value) finish(null, value) } catch { /* hydration */ } }
      observer = new MutationObserver(check); observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true })
      timer = setTimeout(() => finish(new Error('controls_not_ready')), timeout)
      interval = setInterval(check, 500); check()
    })
  }
  function hitPoint(el) {
    const r = el.getBoundingClientRect()
    // The canvas footer can cover the middle of the floating send button.
    // Use a genuinely exposed point inside this exact control, never its overlay.
    for (const [dx, dy] of [[.5,.5],[.15,.5],[.85,.5],[.5,.15],[.5,.85],[.08,.5],[.92,.5],[.15,.15],[.85,.85]]) {
      const x = r.x + r.width * dx, y = r.y + r.height * dy
      if (el.contains(document.elementFromPoint(x, y))) return { x, y }
    }
    return null
  }
  function menuSettled(menu) {
    if (!menu) return true
    // 等待原生菜单的入场动画和定位，避免点击正在移动的选项。
    return [menu, menu.parentElement].filter(Boolean).every(el => !el.getAnimations().some(animation =>
      animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime)))
  }
  async function click(target, beforeDispatch = () => {}) {
    const read = typeof target === 'function' ? target : () => target
    if (typeof target !== 'function' && (!visible(target) || target.disabled || target.getAttribute('aria-disabled') === 'true' || target.getAttribute('data-disabled') === 'true')) throw new Error('page_changed')
    const { el, point } = await waitFor(() => {
      const el = read()
      if (!visible(el) || el.disabled || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('data-disabled') === 'true') return null
      if (!menuSettled(el.closest('[role="menu"]'))) return null
      // Portal 菜单刚挂载时暂在屏幕外；此时 scrollIntoView 会触发页面滚动并关闭菜单。
      // 等原生 Popper 完成定位，只对非菜单控件执行滚动。
      if (!el.closest('[role="menu"]')) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const point = hitPoint(el)
      return point ? { el, point } : null
    })
    await beforeDispatch()
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const init = { bubbles: true, cancelable: true, button: 0, buttons: type.endsWith('down') ? 1 : 0, clientX: point.x, clientY: point.y }
      el.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { ...init, pointerType: 'mouse', pointerId: 1, isPrimary: true }) : new MouseEvent(type, init))
    }
  }
  const nodes = () => [...surface().querySelectorAll('.react-flow__node[data-id]')]
  const node = id => one(nodes().filter(el => el.dataset.id === id))
  const composer = id => one([...surface().querySelectorAll('[data-canvas-generation-composer="video"]')].filter(el => visible(el) && el.dataset.canvasGenerationItemId === id))
  const editor = c => one([...c.querySelectorAll('[contenteditable="true"],textarea')].filter(visible))
  function readEditor(c) {
    const el = editor(c)
    // innerText adds a second visual break for an empty DIV/P in Chromium.
    // Read paragraph boundaries explicitly so blank lines compare as authored.
    const read = parent => {
      let text = '', previousBlock = false
      const children = [...parent.childNodes].filter(n => n.nodeType !== Node.COMMENT_NODE && (n.nodeType !== Node.TEXT_NODE || n.textContent))
      children.forEach((n, index) => {
        const block = /^(DIV|P)$/.test(n.nodeName)
        if (n.nodeName === 'BR' && index === children.length - 1) return
        if (previousBlock || block && text && !text.endsWith('\n')) text += '\n'
        text += n.nodeType === Node.TEXT_NODE ? n.textContent : n.nodeName === 'BR' ? '\n' : read(n)
        previousBlock = block
      })
      return text
    }
    return normalized(el instanceof HTMLTextAreaElement ? el.value : read(el))
  }
  const cards = c => [...c.querySelectorAll('[data-testid="attachment-image-card"]')]
  const referenceName = (job, index) => `mojian-${job.id}-${index + 1}.${/jpeg/.test(job.references[index].mime) ? 'jpg' : /webp/.test(job.references[index].mime) ? 'webp' : 'png'}`
  async function select(payload) {
    guard(payload)
    try { composer(payload.nodeId) } catch {
      if (payload.job?.batch && !hitPoint(resource(payload.nodeId))) {
        const zoom = one([...surface().querySelectorAll('button[aria-label]')].filter(e => /^缩放，当前/.test(e.getAttribute('aria-label'))))
        const menu = await openMenu(zoom)
        await click(one([...menu.querySelectorAll('[role="menuitem"]')].filter(e => e.innerText.trim() === '显示全部元素')))
        await waitFor(() => hitPoint(resource(payload.nodeId)))
      }
      await click(resource(payload.nodeId))
    }
    let c = await waitFor(() => {
      const c = composer(payload.nodeId)
      return visible(editor(c)) ? c : null
    }).catch(() => { throw new Error('editor_not_ready') })
    if (overflowTrigger(c) && (!c.querySelector(modelSelector) || !c.querySelector(paramsSelector))) {
      // 侧边画布过窄时，外层聊天的焦点回收会关闭视频参数的 Portal 子菜单。
      // 优先使用当前画布自己的“全屏查看”（页面内布局），不激活/最大化浏览器窗口。
      for (let panel = surface().parentElement; panel && panel !== document.body; panel = panel.parentElement) {
        const buttons = [...panel.querySelectorAll('button[aria-label="全屏查看"]')].filter(visible)
        if (!buttons.length) continue
        if (buttons.length !== 1 || panel.querySelectorAll('[role="application"][aria-label="无限画布"]').length !== 1) throw new Error('page_changed')
        await click(buttons[0])
        c = await waitFor(() => {
          if (visible(buttons[0]) && buttons[0].getAttribute('aria-label') === '全屏查看') return null
          const current = composer(payload.nodeId)
          return visible(editor(current)) ? current : null
        })
        break
      }
    }
    return c
  }
  const resource = id => one([...node(id).querySelectorAll('[data-canvas-open-resource-id]')].filter(el => el.dataset.canvasOpenResourceId === `video:${id}`))
  const untouched = id => resource(id).dataset.canvasGenerationState === 'pending' && !node(id).querySelector('video[src],source[src]')
  const reviewRejected = id => !!node(id).querySelector('[role="status"][aria-label="审核不通过"],[role="status"][aria-label="审核未通过"]')
  function editable(payload) {
    const id = payload.nodeId, job = payload.job
    if (!untouched(id) || node(id).querySelector('[data-canvas-loading-transition="loading"]')) return false
    if (!job.retryOf) return !reviewRejected(id)
    return job.target?.nodeId === id && job.target.canvasUrl === payload.canvasURL && !!job.retryGenerationKey
  }
  async function retryNode(payload) {
    guard(payload)
    if (!payload.job.retryOf || !editable(payload)) throw new Error('uncertain')
    if (!hitPoint(resource(payload.nodeId))) {
      // Canvas panning is not DOM scrolling. Reveal the existing node using
      // the native fit action, without moving any canvas item.
      const zoom = one([...surface().querySelectorAll('button[aria-label]')].filter(e => /^缩放，当前/.test(e.getAttribute('aria-label'))))
      const menu = await openMenu(zoom)
      await click(one([...menu.querySelectorAll('[role="menuitem"]')].filter(e => e.innerText.trim() === '显示全部元素')))
      await waitFor(() => hitPoint(resource(payload.nodeId)))
    }
    await select(payload)
    return { ok: true }
  }
  function menuFor(button) {
    if (!button?.id) throw new Error('page_changed')
    return one([...document.querySelectorAll('[role="menu"]')].filter(el => visible(el) && el.dataset.state !== 'closed' &&
      (el.getAttribute('aria-labelledby')?.split(/\s+/).includes(button.id) || el.id && el.id === button.getAttribute('aria-controls'))))
  }
  const modelUpgrade = () => [...document.querySelectorAll('[data-testid="settings_modal"] iframe')].some(el => /\/member\/subscription(?:\?|$)/.test(el.getAttribute('src') || ''))
  async function openMenu(target) {
    const read = typeof target === 'function' ? target : () => target
    const opened = () => { const menu = menuFor(read()); return menuSettled(menu) ? menu : null }
    let existing
    try { existing = menuFor(read()) } catch { /* wait for exiting overlays */ }
    if (existing) return waitFor(opened)
    const ready = await waitFor(() => {
      if (modelUpgrade()) return 'upgrade'
      const button = read()
      if (!visible(button)) return false
      if (!menuSettled(button.closest('[role="menu"]'))) return false
      // 选项点击后的退出动画尚未结束时，立刻重开会被旧菜单的关闭回调再次收起。
      if ([...document.querySelectorAll('[role="menu"][data-state="closed"]')].some(menu => visible(menu) &&
        (menu.getAttribute('aria-labelledby')?.split(/\s+/).includes(button.id) || menu.id && menu.id === button.getAttribute('aria-controls')))) return false
      if (!button.closest('[role="menu"]')) button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      return hitPoint(button) ? button : null
    })
    if (ready === 'upgrade') throw new Error('model_access')
    const button = ready
    if (button.getAttribute('role') === 'menuitem' && button.getAttribute('aria-haspopup') === 'menu') {
      // 折叠工具栏内是 Radix 子菜单，按其键盘协议展开，不向外层输入框发送按键。
      button.focus()
      const key = getComputedStyle(button).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
      button.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, code: key }))
    } else await click(read)
    return waitFor(opened)
  }
  function closeMenu(menu) {
    menu.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape', code: 'Escape' }))
  }
  function expectedModel(job) {
    if (!['seedance-2.0', 'seedance-2.0-fast'].includes(job.model)) throw new Error('parameters')
    return job.model.endsWith('-fast') ? 'Seedance 2.0 Fast' : 'Seedance 2.0'
  }
  const modelSelector = '[data-input-engine-actionbar-control-key="video-model"]'
  const paramsSelector = '[data-creation-params-panel-id]'
  function controlRoots(c) {
    // Portal 菜单不在输入框 DOM 内，只沿本节点触发器的 ARIA 关联查找。
    if (!c.isConnected || composer(c.dataset.canvasGenerationItemId) !== c) throw new Error('page_changed')
    const roots = [c]
    for (let i = 0; i < roots.length; i++) {
      for (const trigger of roots[i].querySelectorAll('[aria-haspopup="menu"][id]')) {
        let menu
        try { menu = menuFor(trigger) } catch { continue }
        if (!roots.includes(menu)) roots.push(menu)
      }
    }
    return roots
  }
  function videoControl(c, selector) {
    const matches = [...new Set(controlRoots(c).flatMap(root => [...root.querySelectorAll(selector)]))].filter(visible)
    if (matches.length > 1) throw new Error('page_changed')
    return matches[0]
  }
  function overflowTrigger(c, hydrated = false) {
    const list = [...c.querySelectorAll('.bp5-overflow-list > button')].filter(el => visible(el) &&
      el.getAttribute('aria-hidden') !== 'true' && /^(?:更多(?:选项|设置|参数)?)?$/.test(label(el)) &&
      (el.getAttribute('aria-haspopup') === 'menu' || !hydrated && el.dataset.dbxName === 'button' && el.querySelector('svg')))
    if (list.length > 1) throw new Error('page_changed')
    return list[0]
  }
  async function ensureVideoControl(c, selector) {
    const read = () => modelUpgrade() ? 'upgrade' : videoControl(c, selector)
    let target = await waitFor(() => read() || overflowTrigger(c))
    if (target === 'upgrade') throw new Error('model_access')
    if (target.matches(selector)) return target
    if (!target.id || target.getAttribute('aria-haspopup') !== 'menu') {
      // 窄栏的省略按钮首次交互后才挂载真正的菜单触发器，不能在旧元素上重复点击。
      await click(target)
      target = await waitFor(() => read() || overflowTrigger(c, true))
      if (target === 'upgrade') throw new Error('model_access')
      if (target.matches(selector)) return target
    }
    await openMenu(() => overflowTrigger(c, true))
    const control = await waitFor(read)
    if (control === 'upgrade') throw new Error('model_access')
    return control
  }
  function controlText(el) {
    if (!el) return ''
    const copy = el.cloneNode(true)
    copy.querySelectorAll('[role="menu"]').forEach(menu => menu.remove())
    return copy.textContent.replace(/\s+/g, '')
  }
  async function closeControlMenus(c) {
    const menus = controlRoots(c).slice(1).reverse()
    for (const menu of menus) if (visible(menu) && menu.dataset.state !== 'closed') closeMenu(menu)
    if (menus.length) await waitFor(() => menus.every(menu => !visible(menu)))
    // Radix 在卸载后的帧/effect 中恢复输入焦点；仅让出一次微任务仍会抢回新菜单。
    // 短暂等待焦点回收，不激活标签页，也不在隐藏页面依赖 requestAnimationFrame。
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  async function verifyParams(c, job) {
    try {
      await ensureVideoControl(c, modelSelector)
      await ensureVideoControl(c, paramsSelector)
      const model = videoControl(c, modelSelector), params = videoControl(c, paramsSelector)
      if (controlText(model) !== `模型${expectedModel(job)}`.replace(/\s+/g, '') ||
        controlText(params) !== `${job.params.aspectRatio}·${job.params.durationSec}s` || job.params.resolution !== '720p') throw new Error('parameters')
    } finally { await closeControlMenus(c) }
    // Current webpage has no resolution selector. Preserve its native quality;
    // the transfer step checks the actual movie instead of inventing a control.
  }
  function verifyReferences(c, job, count) {
    const list = cards(c)
    if (list.length !== count) throw new Error('page_changed')
    for (let i = 0; i < count; i++) {
      const im = list[i].querySelector('img')
      if (!im || im.alt !== referenceName(job, i) || !im.complete || !im.naturalWidth || list[i].querySelector('[role="progressbar"],[aria-busy="true"]')) throw new Error('page_changed')
    }
    if (/上传中|正在上传|上传失败/.test(c.innerText)) throw new Error('page_changed')
  }
  async function checkCanvas(payload) { guard(payload); return { ok: true } }
  async function createNode(payload) {
    const s = guard(payload)
    if (payload.job.retryOf || payload.job.target || created.has(jobKey(payload.job))) throw new Error('uncertain')
    const old = new Set(nodes().map(el => el.dataset.id))
    const record = { phase: 'planned' }
    created.set(jobKey(payload.job), record)
    await click(() => one([...s.querySelectorAll('[data-canvas-bottom-toolbar] button[aria-label="视频生成"]')].filter(visible)), () => {
      record.phase = 'dispatched'
      payload.creationEvidence.dispatched = true
    })
    const c = await waitFor(() => {
      const list = [...s.querySelectorAll('[data-canvas-generation-composer="video"]')].filter(el => visible(el) && !old.has(el.dataset.canvasGenerationItemId))
      if (list.length !== 1) return null
      return list[0]
    })
    const id = c.dataset.canvasGenerationItemId
    created.set(jobKey(payload.job), id)
    // Checkpoint the owned node before waiting for its separate input engine.
    // A background tab can expose the node while leaving its editor hidden.
    // configure/select waits for that editor; resuming must use this same ID.
    await waitFor(() => untouched(id))
    return { ok: true, nodeId: id }
  }
  async function recoverNode(payload) {
    guard(payload)
    const record = created.get(jobKey(payload.job))
    if (record?.phase === 'planned') { created.delete(jobKey(payload.job)); return { ok: true, notCreated: true } }
    const id = typeof record === 'string' ? record : ''
    if (!id || !untouched(id)) throw new Error('node_creation_unconfirmed')
    return { ok: true, nodeId: id }
  }
  async function configure(payload) {
    step = 'select-video-node'
    const c = await select(payload), { job } = payload
    step = 'check-video-parameters'
    if (!editable(payload) || ![5, 10, 15].includes(job.params.durationSec) || !['16:9', '9:16', '1:1'].includes(job.params.aspectRatio) || job.params.resolution !== '720p') throw new Error('parameters')
    try {
      const model = await ensureVideoControl(c, modelSelector)
      const expected = expectedModel(job)
      if (controlText(model) !== `模型${expected}`.replace(/\s+/g, '')) {
        step = 'select-video-model'
        const modelControl = () => videoControl(c, modelSelector)
        const menu = await openMenu(modelControl)
        await click(() => one([...menuFor(modelControl()).querySelectorAll('[role="menuitem"]')].filter(el => [...el.querySelectorAll('span')].some(span => span.textContent.trim() === expected))))
        await waitFor(() => modelUpgrade() || !visible(menu))
        await closeControlMenus(c)
        await ensureVideoControl(c, modelSelector)
        const selected = await waitFor(() => modelUpgrade() ? 'upgrade' : controlText(videoControl(c, modelSelector)) === `模型${expected}`.replace(/\s+/g, '') ? 'selected' : '')
        if (selected === 'upgrade') throw new Error('model_access')
      }
      step = 'open-video-parameters'
      await ensureVideoControl(c, paramsSelector)
      const paramsControl = () => videoControl(c, paramsSelector)
      await openMenu(paramsControl)
      const parameterMenu = () => menuFor(paramsControl())
      step = 'select-video-ratio'
      await click(() => one([...parameterMenu().querySelectorAll('button')].filter(el => el.innerText.trim() === job.params.aspectRatio)))
      const section = () => one([...parameterMenu().querySelectorAll('section')].filter(el => el.innerText.includes('时长')))
      const slider = () => one([...section().querySelectorAll('[role="slider"]')])
      step = 'select-video-duration'
      // Derive the discrete slider bounds from visible labels, not pixel offsets.
      const values = [...section().innerText.matchAll(/(\d+)s/g)].map(m => Number(m[1]))
      const low = Math.min(...values), high = Math.max(...values)
      const min = Number(slider().getAttribute('aria-valuemin')), max = Number(slider().getAttribute('aria-valuemax'))
      if (!Number.isFinite(low) || high - low !== max - min || job.params.durationSec < low || job.params.durationSec > high) throw new Error('parameters')
      slider().focus()
      slider().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Home', code: 'Home' }))
      await waitFor(() => Number(slider().getAttribute('aria-valuenow')) === min)
      for (let i = low; i < job.params.durationSec; i++) {
        slider().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight', code: 'ArrowRight' }))
        await waitFor(() => Number(slider().getAttribute('aria-valuenow')) === min + i - low + 1)
      }
      await closeControlMenus(c)
      step = 'verify-video-parameters'
      await verifyParams(c, job)
      return { ok: true }
    } catch (error) {
      if (error.message === 'model_access') step = 'model-access'
      throw error
    } finally { await closeControlMenus(c) }
  }
  async function checkReference(payload) {
    step = 'select-video-node'
    const c = await select(payload)
    step = 'check-reference'
    await waitFor(() => { verifyReferences(c, payload.job, payload.index + 1); return true }, 90000).catch(() => { throw new Error('reference_upload') })
    return { ok: true }
  }
  function stageKey(payload) { return `${payload.job.id}:${payload.nodeId}:${payload.index}` }
  function stageFile(payload) {
    const value = staged.get(stageKey(payload))
    if (!value || value.key !== payload.file.key || value.size !== payload.file.size || value.mime !== payload.file.mime) throw new Error('reference_transfer')
    return value
  }
  async function stageReference(payload) {
    guard(payload)
    if (!editable(payload)) throw new Error('uncertain')
    const { file, index, job } = payload
    if (!job.references[index] || !file.staged || !Number.isInteger(file.size) || file.size < 1 || file.size > 30 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.mime)) throw new Error('reference_size')
    let value = staged.get(stageKey(payload))
    if (!value || value.key !== file.key || value.size !== file.size || value.mime !== file.mime) {
      staged.clear()
      value = { key: file.key, size: file.size, mime: file.mime, chunks: [], offset: 0 }
      staged.set(stageKey(payload), value)
    }
    return { ok: true, offset: value.offset }
  }
  async function appendReference(payload) {
    guard(payload)
    const value = stageFile(payload), { chunk } = payload
    if (!editable(payload) || !Number.isInteger(chunk.offset) || chunk.offset < 0 || chunk.offset >= value.size || typeof chunk.base64 !== 'string' || chunk.base64.length > 700000) throw new Error('reference_transfer')
    const bytes = Uint8Array.from(atob(chunk.base64), ch => ch.charCodeAt(0))
    if (!bytes.length || bytes.length !== chunk.bytes || bytes.length > 512 * 1024 || chunk.offset + bytes.length > value.size) throw new Error('reference_transfer')
    // A lost chunk acknowledgment can be replayed without appending it twice.
    if (chunk.offset < value.offset) {
      const old = value.chunks.find(c => c.offset === chunk.offset)?.bytes
      if (!old || old.length !== bytes.length || !old.every((v, i) => v === bytes[i])) throw new Error('reference_transfer')
    } else {
      if (chunk.offset !== value.offset) throw new Error('reference_transfer')
      value.chunks.push({ offset: chunk.offset, bytes }); value.offset += bytes.length
    }
    return { ok: true, offset: value.offset }
  }
  async function uploadReference(payload) {
    step = 'select-video-node'
    const c = await select(payload), { job, index, file } = payload
    if (!editable(payload)) throw new Error('uncertain')
    verifyReferences(c, job, index)
    let bytes
    if (file.staged) {
      const value = stageFile(payload)
      if (value.offset !== value.size) throw new Error('reference_transfer')
      bytes = value.chunks.map(c => c.bytes)
    } else {
      bytes = [Uint8Array.from(atob(file.base64), ch => ch.charCodeAt(0))]
    }
    step = 'open-reference-upload'
    const button = c.querySelector('[data-testid="upload_file_button"]')
    // The menu trigger is the observed wrapper; aria-labelledby points to it.
    const trigger = button.closest('[data-slot="dropdown-menu-trigger"]') || button
    const menu = await openMenu(trigger)
    const before = new Set(document.querySelectorAll('input[type="file"]'))
    await click(one([...menu.querySelectorAll('[role="menuitem"]')].filter(el => el.innerText.trim() === '上传文件')))
    const input = await waitFor(() => {
      const inputs = [...document.querySelectorAll('input[type="file"]')].filter(el => !before.has(el) && /image|\.png|\.jpg/.test(el.accept))
      return inputs.length === 1 ? inputs[0] : null
    })
    const transfer = new DataTransfer()
    transfer.items.add(new File(bytes, referenceName(job, index), { type: file.mime }))
    input.files = transfer.files
    payload.uploadEvidence.dispatched = true
    input.dispatchEvent(new Event('change', { bubbles: true }))
    const result = await checkReference(payload)
    staged.delete(stageKey(payload))
    return result
  }
  async function preparePrompt(payload) {
    const c = await select(payload), { job } = payload
    if (!editable(payload)) throw new Error('uncertain')
    verifyReferences(c, job, job.references.length); await verifyParams(c, job)
    const existing = readEditor(c)
    if (existing && existing !== normalized(job.prompt) && !job.retryOf) throw new Error('page_changed')
    if (existing !== normalized(job.prompt)) {
      const el = editor(c); el.focus()
      if (el instanceof HTMLTextAreaElement) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, job.prompt)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      } else {
        const range = document.createRange(); range.selectNodeContents(el)
        const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range)
        document.execCommand('insertText', false, job.prompt)
      }
    }
    await waitFor(() => readEditor(c) === normalized(job.prompt))
    return verify(payload)
  }
  async function prepareNative(payload) {
    if (payload.job?.referenceMode !== 'canvas-v1') throw new Error('uncertain')
    const c = await select(payload)
    if (!editable(payload)) throw new Error('uncertain')
    await verifyParams(c, payload.job)
    return { ok: true }
  }
  async function verifyNative(payload) {
    const result = await chrome.runtime.sendMessage({ type: 'verify-native-references', jobId: payload.job.id, nodeId: payload.nodeId, canvasURL: payload.canvasURL })
    if (!result?.ok) throw new Error(result?.code || 'page_changed')
  }
  async function verify(payload) {
    const c = await select(payload)
    if (!editable(payload) || committed.has(jobKey(payload.job))) throw new Error('uncertain')
    await verifyParams(c, payload.job)
    if (payload.job.referenceMode === 'canvas-v1') await verifyNative(payload)
    else {
      verifyReferences(c, payload.job, payload.job.references.length)
      if (readEditor(c) !== normalized(payload.job.prompt)) throw new Error('page_changed')
    }
    const send = c.querySelector('[data-testid="chat_input_send_button"]')
    // 只在本节点发送控件明确禁用时检查编辑器内的语义提示，不扫描正文或其他任务。
    if (send && (send.disabled || send.getAttribute('aria-disabled') === 'true' || send.getAttribute('data-disabled') === 'true')) {
      const alerts = [...c.querySelectorAll('[role="alert"],[role="status"]')].filter(el => visible(el) && !el.closest('[contenteditable],textarea,[data-testid="attachment-image-card"]'))
      if (alerts.some(el => quotaExhausted(el.getAttribute('aria-label') || el.innerText))) throw new Error('quota_exhausted')
    }
    if (!visible(send) || send.disabled || send.getAttribute('aria-disabled') === 'true' || send.getAttribute('data-disabled') === 'true') throw new Error('parameters')
    send.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    await waitFor(() => hitPoint(send))
    return { ok: true }
  }
  // 标题在独立 Portal 中，按节点身份寻找，不按坐标、序号或样式类名。
  const titleRoot = id => one([...surface().querySelectorAll('[data-canvas-node-title]')].filter(e => e.dataset.canvasNodeTitle === id))
  function titleRow(id) {
    const root = titleRoot(id)
    return one([...root.querySelectorAll('[title]')].filter(e => e.title === '双击编辑标题'))
  }
  function readTitle(id) {
    const row = titleRow(id), text = row.firstElementChild?.lastElementChild
    if (!text || text.querySelector('input') || text.matches('input')) throw Error('controls_not_ready')
    return text.textContent
  }
  async function readName(payload) {
    await select(payload)
    if (!payload.job.batch || !editable(payload)) throw Error('uncertain')
    const title = await waitFor(() => readTitle(payload.nodeId))
    return { ok: true, title }
  }
  async function verifyName(payload) {
    const result = await readName(payload)
    if (result.title !== payload.job.title) throw Error('uncertain')
    return { ok: true }
  }
  async function restoreBatchDraft(payload) {
    const c = await select(payload)
    if (!payload.job.batch || !editable(payload)) throw Error('uncertain')
    let empty
    if (payload.job.referenceMode === 'canvas-v1') {
      const result = await chrome.runtime.sendMessage({ type: 'verify-native-references', checkDraft: true, jobId: payload.job.id, nodeId: payload.nodeId, canvasURL: payload.canvasURL })
      if (!result?.ok) throw Error(result?.code || 'uncertain')
      empty = result.empty === true
    } else {
      const existing = readEditor(c)
      if (existing && existing !== normalized(payload.job.prompt)) throw Error('uncertain')
      verifyReferences(c, payload.job, payload.job.references.length)
      empty = !existing
    }
    // 换账号重开浏览器后，仅恢复已确认丢失的空草稿；非空稿保留用户参数。
    if (empty) await configure(payload)
    else await verifyParams(c, payload.job)
    return { ok: true }
  }
  async function renameNode(payload) {
    const { title } = await readName(payload)
    if (title === payload.job.title) return { ok: true }
    if (title !== payload.originalTitle || !payload.job.title?.trim()) throw Error('uncertain')
    // 使用网页原生标题编辑，保留豆包自身标题审核及版本冲突检查。
    titleRow(payload.nodeId).firstElementChild.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    const input = await waitFor(() => titleRoot(payload.nodeId).querySelector('input[aria-label="编辑素材标题"]'))
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, payload.job.title)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
    await waitFor(() => readTitle(payload.nodeId) === payload.job.title)
    return verifyName(payload)
  }
  function generationPercent(loading) {
    if (!visible(loading)) return undefined
    // Read only this node's generation status, never prompts, attachments,
    // other nodes, CSS widths or time estimates. Ambiguous values stay unknown.
    const values = [...loading.innerText.matchAll(/(?<![\w.+-])(\d{1,3}(?:\.\d+)?)\s*[%％]/gu)].map(match => Number(match[1]))
    const bars = [...loading.querySelectorAll('[role="progressbar"],progress')].filter(visible)
    for (const bar of bars) {
      const raw = bar.getAttribute(bar.tagName === 'PROGRESS' ? 'value' : 'aria-valuenow')
      const min = Number(bar.getAttribute('aria-valuemin') ?? 0)
      const max = Number(bar.getAttribute(bar.tagName === 'PROGRESS' ? 'max' : 'aria-valuemax') ?? 100)
      if (raw != null && raw.trim() !== '' && min === 0 && max === 100) values.push(Number(raw))
    }
    return values.length && values.every(value => Number.isFinite(value) && value >= 0 && value <= 100 && value === values[0]) ? values[0] : undefined
  }
  const quotaExhausted = text => /(?:今日|每日).{0,12}(?:次数|额度).{0,12}(?:用完|用尽|不足|已达上限)|(?:次数|额度)(?:已用完|已耗尽|不足)/u.test(text)
  function observe(payload) {
    guard(payload)
    const n = node(payload.nodeId), r = resource(payload.nodeId)
    const state = r.dataset.canvasGenerationState || ''
    // In the current canvas the resource stays "pending" while its loading
    // overlay explicitly reports generation. This status belongs to this node.
    const statuses = [...n.querySelectorAll('[data-canvas-loading-transition="loading"] [role="status"]')].filter(visible)
    const loading = statuses.length === 1 ? statuses[0] : undefined
    const generating = loading?.getAttribute('aria-label') === '正在生成视频' || ['generating', 'running', 'processing'].includes(state)
    const queued = /排队|等待生成/.test(loading?.getAttribute('aria-label') || '')
    const urls = [...new Set([...n.querySelectorAll('video,video source')].map(el => el.currentSrc || el.src).filter(Boolean))]
    if (urls.length > 1) throw new Error('uncertain')
    const version = r.dataset.canvasGenerationVersion || ''
    const contentRejected = reviewRejected(payload.nodeId)
    // 只认本节点的失败状态与语义错误提示；正文、其他节点和历史成片
    // 中出现“额度不足”不能把整个账号标为用完。
    const quotaRejected = !urls.length && (!generating && !queued || ['failed', 'error'].includes(state)) &&
      [...n.querySelectorAll('[role="alert"],[role="status"]')].some(el => visible(el) &&
        !el.closest('[contenteditable],textarea,[data-testid="attachment-image-card"]') && quotaExhausted(el.getAttribute('aria-label') || el.innerText))
    const failed = contentRejected || quotaRejected || ['failed', 'error'].includes(state) || /生成失败|无法生成|额度不足/.test(n.innerText)
    const accepted = generating || queued || failed || !!urls.length || ['queued', 'generating', 'running', 'processing', 'succeeded', 'completed', 'done', 'ready', 'failed', 'error'].includes(state)
    return { ok: true, accepted, generating, failed, generationVersion: version, generationPercent: generating && !failed && !urls.length ? generationPercent(loading) : undefined, failureReason: contentRejected ? 'content_review' : quotaRejected ? 'quota_exhausted' : '', videoURL: urls[0] || '', state, sessionURL: location.origin + location.pathname }
  }
  function stopWatching() {
    if (!watched) return
    clearTimeout(watched.timer)
    watched.nodeObserver.disconnect(); watched.mountObserver.disconnect()
    watched = undefined
  }
  function watchProgress(payload) {
    guard(payload)
    if (!payload.job?.id || typeof payload.watchKey !== 'string' || payload.watchKey.length > 100 || !payload.watchKey) throw new Error('page_changed')
    if (watched?.key === payload.watchKey && watched.id === payload.nodeId && watched.url === payload.canvasURL) return { ok: true }
    stopWatching()
    const watch = { key: payload.watchKey, id: payload.nodeId, url: payload.canvasURL, timer: undefined, target: undefined, last: '', sending: false }
    const schedule = () => {
      if (watched !== watch || watch.timer) return
      watch.timer = setTimeout(() => { watch.timer = undefined; void sample() }, 200)
    }
    const bind = () => {
      const target = node(payload.nodeId)
      if (target !== watch.target) {
        watch.nodeObserver.disconnect(); watch.target = target
        watch.nodeObserver.observe(target, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['aria-label','aria-valuenow','aria-valuemin','aria-valuemax','value','max','src','data-canvas-generation-version','data-canvas-generation-state','data-canvas-loading-transition','hidden','class','style'] })
      }
    }
    const sample = async () => {
      if (watched !== watch) return
      if (watch.sending) { schedule(); return }
      let observed
      try { bind(); observed = observe(payload) } catch { return } // hydration/remount: keep watching
      const signature = JSON.stringify(observed)
      if (signature === watch.last) return
      watch.sending = true
      try {
        const result = await chrome.runtime.sendMessage({ type: 'video-node-changed', jobId: payload.job.id, nodeId: payload.nodeId, watchKey: payload.watchKey })
        if (watched !== watch) return
        if (result?.stop) { stopWatching(); return }
        if (result?.accepted) watch.last = signature
      } catch { /* the 30s reconciliation rebinds after extension restarts */ }
      finally { watch.sending = false }
    }
    watch.nodeObserver = new MutationObserver(schedule)
    watch.mountObserver = new MutationObserver(() => { if (!watch.target?.isConnected) schedule() })
    watched = watch
    watch.mountObserver.observe(document.documentElement, { childList: true, subtree: true })
    try { bind(); watch.last = JSON.stringify(observe(payload)) } catch { /* wait for this node, never create another */ }
    return { ok: true }
  }
  function unwatchProgress(payload) {
    if (watched?.key === payload.watchKey) stopWatching()
    return { ok: true }
  }
  async function commit(payload) {
    await verify(payload)
    if (payload.job.batch) await verifyName(payload)
    const c = composer(payload.nodeId)
    // One and only one click, with no Enter fallback or auto retry.
    await click(c.querySelector('[data-testid="chat_input_send_button"]'), async () => {
      if (payload.job.referenceMode === 'canvas-v1') await verifyNative(payload)
      committed.add(jobKey(payload.job))
    })
    return { ok: true, accepted: false }
  }
  const handlers = { 'retry-node': retryNode, 'check-canvas': checkCanvas, 'create-node': createNode, 'recover-node': recoverNode, configure, 'stage-reference': stageReference, 'append-reference': appendReference, 'upload-reference': uploadReference, 'check-reference': checkReference, 'prepare-prompt': preparePrompt, verify, commit, observe, 'watch-progress': watchProgress, 'unwatch-progress': unwatchProgress }
  handlers['prepare-native'] = prepareNative
  handlers['read-name'] = readName
  handlers['rename-node'] = renameNode
  handlers['verify-name'] = verifyName
  handlers['restore-batch-draft'] = restoreBatchDraft
  const listener = (message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message.channel !== 'mojian-video-node-v1' || !handlers[message.command]) return false
    step = message.command
    const uploadEvidence = { dispatched: false }, creationEvidence = { dispatched: false }
    // 个人执行窗口不抢焦点；按实际控件是否就绪判断，不能用页面隐藏判失败。
    Promise.resolve().then(() => handlers[message.command]({ ...message.payload, uploadEvidence, creationEvidence })).then(reply).catch(error => {
      if (message.command === 'create-node' && !creationEvidence.dispatched && created.get(jobKey(message.payload.job))?.phase === 'planned') created.delete(jobKey(message.payload.job))
      reply({ ok: false, step, ...(message.command === 'upload-reference' ? { uploadDispatched: uploadEvidence.dispatched } : {}), ...(message.command === 'create-node' ? { nodeCreationDispatched: creationEvidence.dispatched } : {}), code: ['quota_exhausted', 'model_access', 'login', 'verification', 'parameters', 'uncertain', 'node_creation_unconfirmed', 'editor_not_ready', 'controls_not_ready', 'reference_transfer', 'reference_size', 'reference_upload'].includes(error.message) ? error.message : step === 'open-reference-upload' ? 'reference_upload' : 'page_changed' })
    })
    return true
  }
  globalThis.mojianVideoNodeAdapter = { version, listener, created, committed, staged, stopWatching }
  chrome.runtime.onMessage.addListener(listener)
})()
