// Isolated-world adapter for Work -> Skills -> Create canvas. This module never
// uploads media, sets video parameters or submits a video prompt.
(() => {
  if (globalThis.mojianCanvasAdapter) return
  globalThis.mojianCanvasAdapter = true
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const visible = el => !!el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const text = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || '').trim()
  const compact = value => (value || '').replace(/\s+/g, '')
  const controls = container => [...container.querySelectorAll('button,[role="button"],[role="tab"],[role="menuitem"],[role="option"],a[href]')].filter(visible)
  const one = values => { if (values.length !== 1) throw new Error('page_changed'); return values[0] }
  // This exact landing query is added by Doubao after a successful login.
  // It identifies a home page, never a canvas receipt or a conversation URL.
  const home = () => ['/', '/chat', '/chat/'].includes(location.pathname) && (!location.search || location.search === '?from_login=1') && !location.hash
  const currentSession = () => /^\/chat\/\d+$/.test(location.pathname) && !location.search && !location.hash ? location.origin + location.pathname : ''
  function root() {
    const roots = [...document.querySelectorAll('#input-engine-container')].filter(el => visible(el) && !el.closest('[role="application"][aria-label="无限画布"]'))
    if (roots.length) return one(roots)
    // The alternate composer uses the observed chat_input_input textarea.
    // Scope to its closest toolbar, never the whole page or conversation.
    const input = one([...document.querySelectorAll('textarea[data-testid="chat_input_input"]')].filter(visible))
    for (let el = input.parentElement; el && el !== document.body; el = el.parentElement) {
      if (['upload_file_button', 'chat_input_action_mode', 'chat_input_action_model'].every(id => [...el.querySelectorAll(`[data-testid="${id}"]`)].some(visible))) {
        if (el.querySelector('[data-testid="send_message"],[data-testid="receive_message"],[data-message-author-role]')) break
        return el
      }
    }
    throw new Error('page_changed')
  }
  const editor = () => one([...root().querySelectorAll('textarea,[contenteditable="true"]')].filter(visible))
  const editorText = el => {
    if (el instanceof HTMLTextAreaElement) return el.value
    // The Skills search placeholder is a ProseMirror widget, not user input.
    const copy = el.cloneNode(true)
    copy.querySelectorAll('[aria-hidden="true"],.input-engine-search-inline-hint').forEach(node => node.remove())
    return copy.textContent || ''
  }
  const messages = selector => {
    const found = [...document.querySelectorAll(selector)].filter(el => visible(el) && !el.closest('[role="application"][aria-label="无限画布"]'))
    // Some versions put both message markers on nested wrappers of one message.
    // Count actual messages, never the wrapper and its child twice.
    return found.filter(el => !found.some(parent => parent !== el && parent.contains(el)))
  }
  const userMessages = () => messages('[data-testid="send_message"],[data-message-author-role="user"]')
  const replies = () => messages('[data-testid="receive_message"],[data-message-author-role="assistant"]')
  let acted = false
  let step = ''
  function guard(payload) {
    if (location.origin !== 'https://www.doubao.com' || !(home() || currentSession())) throw new Error('page_changed')
    if (payload.sessionURL && location.href !== payload.sessionURL) throw new Error('canvas_uncertain')
    if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(visible)) throw new Error('verification')
    if (controls(document).some(el => /^(登录|登录豆包|立即登录)$/.test(text(el)))) throw new Error('login')
  }
  function click(el, consequential = false) {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('data-disabled') === 'true' || el.getAttribute('target') === '_blank') throw new Error('page_changed')
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const rect = el.getBoundingClientRect()
    if (!el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) throw new Error('page_changed')
    if (consequential) acted = true
    // Current Work menus select on mouse/pointer down; click() alone does not
    // open Radix menus or activate the Create canvas suggestion.
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const init = { bubbles: true, cancelable: true, button: 0, buttons: type.endsWith('down') ? 1 : 0, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 }
      el.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { ...init, pointerType: 'mouse', pointerId: 1, isPrimary: true }) : new MouseEvent(type, init))
    }
  }
  const outsideConversation = el => !el.closest('nav,[data-testid="send_message"],[data-testid="receive_message"],[data-message-author-role],[contenteditable="true"],[role="application"][aria-label="无限画布"]')
  const availableSkillElement = el => visible(el) && outsideConversation(el) && !el.closest('[aria-hidden="true"],[inert]')
  const accessibleLabel = el => el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ').trim()
  function skillMenu(allowUnlabelled = false) {
    // Modern Skills is a named region, older versions use a listbox/menu.
    // Never search the conversation, navigation, or another canvas for actions.
    const explicit = [...document.querySelectorAll('[data-skill-panel-root],[data-testid="skill-panel-v2"],[role="region"],[role="dialog"]')]
      .filter(el => availableSkillElement(el) && (el.hasAttribute('data-skill-panel-root') || el.dataset.testid === 'skill-panel-v2' || /^(技能|全部技能|技能列表)$/.test(accessibleLabel(el))))
    const candidates = explicit.length ? explicit : [...document.querySelectorAll('[role="listbox"],[role="menu"]')].filter(el => availableSkillElement(el) && (allowUnlabelled || skillEntry(el)))
    const roots = candidates.filter(el => !candidates.some(other => other !== el && other.contains(el)))
    if (roots.length > 1) throw new Error('canvas_uncertain')
    return roots[0] || null
  }
  function hasCanvasSkillKey(el) {
    if (el.dataset.testid === 'chat_input_suggestion_create-canvas') return true
    for (const attribute of ['data-skill-panel-item-id', 'data-suggestion-key']) {
      try {
        const key = JSON.parse(el.getAttribute(attribute) || 'null')
        if (Array.isArray(key) && key[0] === 'input' && key.at(-1) === 'create-canvas') return true
      } catch { /* Labels remain the fallback when the key format changes. */ }
    }
    return false
  }
  const canvasTitle = /^(?:创建(?:新|空白)?画布|新建(?:空白)?画布)$/
  function skillEntry(menu = skillMenu()) {
    if (!menu) return null
    const items = [...menu.querySelectorAll('button,[role="button"],[role="menuitem"],[role="option"],[data-skill-panel-action="item"],[data-suggestion-action="item"],[data-testid="chat_input_suggestion_create-canvas"]')].filter(availableSkillElement)
    const keyed = items.filter(hasCanvasSkillKey)
    const named = items.filter(el => canvasTitle.test(text(el)) || /^(?:创建(?:新|空白)?画布|新建(?:空白)?画布)\s/.test(text(el)) || canvasTitle.test(text(el.querySelector('[title]') || el)))
    // A stable built-in skill identity wins over descriptions and similar names
    // such as 画板. Duplicate candidates are never resolved by screen position.
    let matches = keyed.length ? keyed : named
    if (!matches.length) matches = [...menu.querySelectorAll('span,div')].filter(el => availableSkillElement(el) && !el.children.length && canvasTitle.test(text(el)) && !el.closest('h1,h2,h3,h4,[role="heading"],button,[role="button"],[role="menuitem"],[role="option"],[data-skill-panel-action="item"],[data-suggestion-action="item"]'))
    matches = [...new Set(matches)].filter(el => !matches.some(other => other !== el && other.contains(el)))
    if (matches.length > 1) throw new Error('canvas_uncertain')
    return matches[0] || null
  }
  function collapsedSkillGroups(menu) {
    return controls(menu).filter(el => availableSkillElement(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && el.getAttribute('data-disabled') !== 'true' && el.getAttribute('aria-expanded') !== 'true'
      && /^(?:查看全部|显示全部|展开全部|更多技能|全部技能|展开)(?:\s*[（(]\d+[）)])?$/.test(text(el))
      && (el.matches('[data-skill-panel-action="more"],[data-suggestion-action="more"]') || el.hasAttribute('aria-controls') || el.getAttribute('aria-expanded') === 'false'))
  }
  function groupIdentity(el) {
    const group = el.closest('[data-skill-panel-group-id],[data-suggestion-group],section,[role="group"],[role="region"]')
    return group?.getAttribute('data-skill-panel-group-id') || group?.getAttribute('data-suggestion-group') || (group && (accessibleLabel(group) || group.querySelector('h2,h3,h4,[role="heading"]')?.textContent?.trim())) || el.getAttribute('aria-controls') || el
  }
  async function revealCanvasSkill(payload, openedSkills) {
    const deadline = Date.now() + 12000
    const expanded = new Set()
    const scanned = new WeakMap()
    let actions = 0
    while (Date.now() < deadline) {
      guard(payload)
      requireEmpty()
      const menu = skillMenu(openedSkills)
      if (menu) {
        if (skillEntry(menu)) return
        const more = collapsedSkillGroups(menu).find(el => !expanded.has(groupIdentity(el)))
        if (more && actions < 32) {
          expanded.add(groupIdentity(more))
          click(more)
          actions++
          // Re-read after expansion/hydration. Do not retain stale row indexes
          // or toggle the same group back closed after a React re-render.
          await pause(200)
          continue
        }
        // Some panels virtualize their rows. Scan only the skill panel, never
        // the message list or page, and retain progress across async mounts.
        const scrollers = [menu, ...menu.querySelectorAll('*')].filter(el => el.clientHeight > 80 && el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))
        const scroller = scrollers.find(el => !scanned.get(el)?.done)
        if (scroller && actions < 32) {
          const progress = scanned.get(scroller)
          const top = progress ? Math.min(progress.top + scroller.clientHeight * .75, scroller.scrollHeight - scroller.clientHeight) : 0
          scroller.scrollTo({ top, behavior: 'instant' })
          scanned.set(scroller, { top, done: top >= scroller.scrollHeight - scroller.clientHeight - 2 })
          actions++
        }
      }
      await pause(200)
    }
    throw new Error('page_changed')
  }
  function selectedSkill() {
    const menu = skillMenu()
    return [...root().querySelectorAll('[contenteditable="false"],[data-testid],button,[role="button"]')].some(el => visible(el) && !menu?.contains(el) && !el.closest('[role="menu"],[role="listbox"]') && (canvasTitle.test(text(el)) || text(el) === '/create-canvas'))
  }
  const withoutSkill = value => value.replace('/create-canvas', '').replace(/创建(?:新|空白)?画布|新建(?:空白)?画布/, '')
  function requireEmpty() {
    if (userMessages().length || editorText(editor()).trim() || [...root().querySelectorAll('img')].some(el => visible(el) && !el.closest('[aria-hidden="true"]') && el.getBoundingClientRect().width > 32)) throw new Error('page_changed')
  }
  async function waitFor(read, payload) {
    const deadline = Date.now() + 8000
    while (Date.now() < deadline) {
      guard(payload)
      try { const value = read(); if (value) return value } catch { /* Wait for UI hydration only. */ }
      await pause(200)
    }
    throw new Error('page_changed')
  }
  async function prepareWork(payload) {
    guard(payload)
    if (!home() && location.href !== payload.initialURL) throw new Error('page_changed')
    step = 'composer'
    await waitFor(editor, payload)
    requireEmpty()
    const findSkills = () => {
      const exact = [...root().querySelectorAll('[data-testid="general-agent-skill-button"]')].filter(visible)
      return one(exact.length ? exact : controls(root()).filter(el => text(el) === '技能'))
    }
    let skills
    try { skills = findSkills() } catch { /* The Work composer may not be open yet. */ }
    if (!skills) {
      step = 'work-entry'
      const start = controls(document).filter(el => /^新工作任务(?:\s|$)/.test(text(el)))
      const work = start.length ? start : controls(document).filter(el => text(el) === '工作')
      click(one(work))
      step = 'skills-button'
      skills = await waitFor(findSkills, payload)
      requireEmpty()
    }
    step = 'skills-menu'
    // Retrying preparation must not close an already-open skill panel.
    const openedSkills = !skillMenu()
    if (openedSkills) click(skills)
    step = 'canvas-skill'
    await revealCanvasSkill(payload, openedSkills)
    return { ok: true, pageURL: location.href }
  }
  async function selectCanvas(payload) {
    guard(payload)
    if (location.href !== payload.initialURL) throw new Error('page_changed')
    requireEmpty()
    const entry = skillEntry()
    if (!entry) throw new Error('page_changed')
    click(entry, true)
    return { ok: true }
  }
  function draftOwned(payload) {
    const value = compact(editorText(editor()))
    const remaining = withoutSkill(value.replace(compact(payload.request), ''))
    return remaining === '' && value.includes(compact(payload.request))
  }
  async function prepareSubmit(payload) {
    guard(payload)
    if (location.href !== payload.initialURL || userMessages().length || !selectedSkill()) throw new Error('canvas_uncertain')
    const el = editor()
    if (!draftOwned(payload)) {
      if (withoutSkill(compact(editorText(el)))) throw new Error('page_changed')
      el.focus()
      if (el instanceof HTMLTextAreaElement) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, payload.request)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      } else {
        // Preserve the selected skill chip; append only to this blank draft.
        const range = document.createRange(); range.selectNodeContents(el); range.collapse(false)
        const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range)
        document.execCommand('insertText', false, payload.request)
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: payload.request }))
      }
      await pause(200)
    }
    if (!draftOwned(payload) || !selectedSkill()) throw new Error('page_changed')
    return { ok: true, draft: editorText(el) }
  }
  function submitCanvas(payload) {
    guard(payload)
    if (location.href !== payload.initialURL || userMessages().length || !selectedSkill() || !draftOwned(payload) || editorText(editor()) !== payload.draft) throw new Error('canvas_uncertain')
    const exact = root().querySelector('#flow-end-msg-send')
    const send = visible(exact) ? exact : one(controls(root()).filter(el => /^(发送|发送消息|提交)$/.test(text(el))))
    click(send, true)
    return { ok: true }
  }
  function creationScope(payload) {
    const messages = userMessages()
    if (messages.length > 1) throw new Error('canvas_uncertain')
    if (!messages.length) return false
    // The built-in suggestion sends “创建新画布” immediately, with a timestamp
    // outside the message body. Do not treat the timestamp as prompt content.
    const body = messages[0].querySelector('[data-testid="message_text_content"]') || messages[0]
    const copy = body.cloneNode(true)
    copy.querySelectorAll('time,button,[role="button"],[aria-hidden="true"]').forEach(el => el.remove())
    const value = compact(copy.textContent)
    const request = compact(payload.request)
    const candidates = ['创建画布', '创建新画布', '创建空白画布', '新建画布', '新建空白画布', '/create-canvas', request].filter(Boolean)
    // Message shells, text and the conversation URL can mount in different
    // frames. Incomplete evidence is a read-only wait, not a conflicting task.
    if (!value || candidates.some(candidate => candidate.startsWith(value) && candidate !== value)) return false
    if (!candidates.includes(value) && !(request && withoutSkill(value) === request)) throw new Error('canvas_uncertain')
    return !!currentSession()
  }
  function renderedCanvas() {
    const apps = [...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(visible)
    if (apps.length > 1) throw new Error('canvas_uncertain')
    if (apps.length) {
      const generate = apps[0].querySelector('[data-canvas-bottom-toolbar="true"] button[aria-label="视频生成"]')
      return visible(generate) && !generate.disabled && generate.getAttribute('aria-disabled') !== 'true' && generate.getAttribute('data-disabled') !== 'true' && !generate.closest('[aria-busy="true"]')
    }
    const surfaces = [...document.querySelectorAll('canvas,.react-flow,[role="region"][aria-label*="画布"]')].filter(el => visible(el) && el.getBoundingClientRect().width > 200 && el.getBoundingClientRect().height > 120)
    if (surfaces.length && /画布/.test(document.body.innerText) && !surfaces.some(el => el.closest('[aria-busy="true"]'))) return true
    // A frame alone (or a changed conversation ID) does not prove readiness.
    for (const frame of [...document.querySelectorAll('iframe')].filter(visible)) {
      try {
        const doc = frame.contentDocument
        if (doc?.readyState === 'complete' && /画布/.test(frame.title + doc.body.innerText) && [...doc.querySelectorAll('canvas,.react-flow')].some(el => el.getBoundingClientRect().width > 200 && el.getBoundingClientRect().height > 120)) return true
      } catch { /* Cross-origin canvas contents require separate adaptation. */ }
    }
    return false
  }
  const openEntries = () => replies().flatMap(el => controls(el)).filter(el => /^(打开|进入|查看)画布$/.test(text(el)))
  const canvasArtifact = el => {
    const block = el?.closest('[data-plugin-identifier]')
    return block && /^block_type:10030\s*\|\s*artifact_block\.resource_type:16$/.test(block.getAttribute('data-plugin-identifier')) ? block : null
  }
  const existingEntries = () => [...new Set(replies().flatMap(el => controls(el)).filter(el => canvasArtifact(el) || /^(打开|进入|查看)画布$/.test(text(el)) || /^新画布\s+创建时间[:：]/.test(text(el))))]
  let scrollRestore
  function restoreConversationScroll() {
    const saved = scrollRestore
    scrollRestore = null
    if (saved?.url === currentSession() && saved.element.isConnected) saved.element.scrollTo({ top: saved.top, behavior: 'instant' })
  }
  function conversationScroller() {
    // 只沿当前会话消息寻找滚动容器，不滚动侧栏、输入框或画布。
    const scrollers = new Set()
    for (const message of [...userMessages(), ...replies()]) {
      for (let el = message.parentElement; el && el !== document.body; el = el.parentElement) {
        if (el.closest('[role="application"][aria-label="无限画布"]')) break
        if (el.clientHeight > 120 && el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY)) { scrollers.add(el); break }
      }
    }
    return scrollers.size === 1 ? [...scrollers][0] : null
  }
  const pageBusy = () => [...document.querySelectorAll('[data-streaming="true"],[aria-busy="true"]')].some(visible)
  async function settleConversation(element) {
    // 虚拟列表在滚动后的下一轮渲染才挂载旧消息；等待短暂稳定而非立即判空。
    await new Promise(resolve => {
      let quiet
      const finish = () => { clearTimeout(quiet); clearTimeout(limit); observer.disconnect(); resolve() }
      const changed = () => { clearTimeout(quiet); quiet = setTimeout(finish, 200) }
      const observer = new MutationObserver(changed)
      const limit = setTimeout(finish, 1200)
      observer.observe(element, { childList: true, subtree: true }); changed()
    })
  }
  async function findExistingEntry(payload) {
    let entries = existingEntries()
    if (entries.length) return { entries, complete: true }
    const scroller = conversationScroller()
    if (!scroller) return { entries, complete: true }
    scrollRestore = { url: currentSession(), element: scroller, top: scroller.scrollTop }
    const deadline = Date.now() + 8000
    let top = 0, complete = false
    try {
      for (let count = 0; count < 32 && Date.now() < deadline; count++) {
        guard(payload)
        if (!scroller.isConnected) break
        const previousHeight = scroller.scrollHeight
        scroller.scrollTo({ top, behavior: 'instant' })
        await settleConversation(scroller)
        guard(payload)
        entries = existingEntries()
        if (entries.length) return { entries, complete: true }
        if (pageBusy()) break
        // 旧消息/图片异步补载会改变高度并触发页面自身滚动锚定；不能把跳到底部
        // 当成完整遍历。重新从头核验，稳定到目标位置后才推进扫描。
        const expected = Math.min(top, Math.max(0, scroller.scrollHeight - scroller.clientHeight))
        if (scroller.scrollHeight !== previousHeight || Math.abs(scroller.scrollTop - expected) > 2) { top = 0; continue }
        const next = scroller.scrollTop + Math.max(100, scroller.clientHeight * .75)
        if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) { complete = true; break }
        if (next <= top) break
        top = next
      }
      return { entries: [], complete }
    } finally {
      if (!entries.length) restoreConversationScroll()
    }
  }
  async function probeCanvas(payload) {
    guard({})
    if (home()) return { ok: true, unavailable: true }
    if (location.href !== payload.sessionURL) throw new Error('page_changed')
    const surfaces = [...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(visible)
    if (surfaces.length > 1) throw new Error('page_changed')
    if (surfaces.length) {
      const surface = surfaces[0]
      const generate = surface.querySelector('[data-canvas-bottom-toolbar="true"] button[aria-label="视频生成"]')
      if (visible(generate) && !generate.disabled && generate.getAttribute('data-disabled') !== 'true' && !generate.closest('[aria-busy="true"]')) {
        restoreConversationScroll()
        return { ok: true, ready: true, sessionURL: currentSession() }
      }
      return { ok: true, waiting: true, checkSession: true, reason: 'canvas_runtime_not_ready' }
    }
    if (payload.inspectOnly) return { ok: true, needsReveal: true }
    // 已失效会话也会永久残留 aria-busy。空会话先查只读元数据，不能被
    // 加载标记挡住；明确不存在才跳过缓存，网络/未知响应仍继续等待。
    // 已挂载的消息、画布或嵌入页面仍走原控件核验，不推断其失效。
    if (!userMessages().length && !replies().length && document.readyState === 'complete' &&
      ![...document.querySelectorAll('canvas,.react-flow,iframe')].some(visible)) {
      const message = document.body.innerText
      if (message.length < 1000 && /未找到页面/.test(message) && /页面不存在/.test(message)) return { ok: true, unavailable: true }
      return { ok: true, waiting: true, checkSession: true }
    }
    if (!existingEntries().length && (pageBusy() || [...document.querySelectorAll('canvas,.react-flow,iframe')].some(visible))) return { ok: true, waiting: true, checkSession: true, reason: 'canvas_runtime_not_ready' }
    const { entries, complete } = await findExistingEntry(payload)
    if (entries.length > 1) { restoreConversationScroll(); throw new Error('canvas_uncertain') }
    if (entries.length === 1) return { ok: true, openCanvas: true, entryId: canvasArtifact(entries[0])?.getAttribute('data-block-id') || '' }
    if (!complete) return { ok: true, waiting: true }
    // 资源卡片先挂载身份壳，按钮随后才加载。已有画布资源不能被误判成
    // 普通对话而跳过；保持只读等待，后续仍打开同一 block ID。
    if (replies().some(reply => [...reply.querySelectorAll('[data-plugin-identifier]')].some(el => visible(el) && canvasArtifact(el)))) return { ok: true, waiting: true }
    // An ordinary, fully loaded conversation is not a canvas. Inspect only its
    // structure; do not return message contents or send anything into its draft.
    if (userMessages().length && replies().length && !document.querySelector('[role="application"][aria-label="无限画布"]')) {
      try { editor() } catch { return { ok: true, waiting: true } }
      return payload.knownCanvas ? { ok: true, waiting: true, checkSession: true, noCanvasEntry: true, reason: 'canvas_runtime_not_ready' } : { ok: true, notCanvas: true }
    }
    const pageText = document.body.innerText
    if (!userMessages().length && !replies().length && pageText.length < 1000 && /未找到页面/.test(pageText) && /页面不存在/.test(pageText)) return { ok: true, unavailable: true }
    // 失效会话可能只显示侧栏，没有错误文字和输入框；先只读核验会话，
    // 空白或加载中的页面本身不能证明画布不存在。
    return { ok: true, waiting: true, checkSession: !userMessages().length && !replies().length && document.readyState === 'complete' }
  }
  function discoverCanvases() {
    guard({})
    // Inspect currently available account navigation, never private APIs,
    // cookies or browser history. Candidate conversations are verified later.
    const nav = document.querySelector('[data-testid="flow_chat_sidebar"]') || document.querySelector('nav')
    if (!visible(nav) || nav.querySelector('[aria-busy="true"]')) return { ok: true, ready: false }
    const links = [...nav.querySelectorAll('a[href]')].filter(visible).filter(el => {
      const url = new URL(el.href, location.href)
      return url.origin === location.origin && /^\/chat\/\d+$/.test(url.pathname) && !url.search && !url.hash
    })
    // 新侧栏在 hydration 前后分别使用 div 和 a。只从已验证的导航条目
    // 读取稳定会话 ID，不依赖显示名称、位置或 React 私有字段。
    const rows = [...nav.querySelectorAll('[data-testid="conversation-list-v2-item"]')].filter(visible)
    const urls = links.map(el => ({ url: el.href, canvas: /画布/.test(el.innerText) }))
    for (const row of rows) {
      const id = row.getAttribute('data-conversation-id')
      if (!/^\d{1,64}$/.test(id || '')) return { ok: true, ready: false }
      const url = `${location.origin}/chat/${id}`
      const anchor = row.closest('a[href]') || row.querySelector('a[href]')
      if (anchor && anchor.href !== url) return { ok: true, ready: false }
      urls.push({ url, canvas: /画布/.test(row.innerText) })
    }
    // 失效会话可能没有输入框，但侧栏已有可核验的链接；有链接即可继续。
    // 空侧栏仍需输入框加载完成，避免把加载中误判为没有可用画布。
    if (!urls.length) { try { editor() } catch { return { ok: true, ready: false } } }
    return { ok: true, ready: true, urls: [...new Set(urls.sort((a, b) => Number(b.canvas) - Number(a.canvas)).map(item => item.url))] }
  }
  async function openExistingCanvas(payload) {
    guard(payload)
    if (!currentSession()) throw new Error('page_changed')
    try {
      const mounted = () => [...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(visible)
      if (mounted().length) { one(mounted()); return { ok: true } }
      const entries = existingEntries().filter(el => !payload.entryId || canvasArtifact(el)?.getAttribute('data-block-id') === payload.entryId)
      click(one(entries))
      // 打开画布需要异步加载。过早恢复滚动会卸载虚拟列表中的卡片，
      // 连带取消尚未完成的打开操作；确认面板挂载后才恢复原阅读位置。
      await waitFor(() => mounted().length && one(mounted()), payload)
      return { ok: true }
    } finally { restoreConversationScroll() }
  }
  function observeCanvas(payload) {
    guard(payload)
    if (creationScope(payload)) {
      const ready = renderedCanvas()
      const entries = existingEntries()
      if (entries.length > 1) throw new Error('canvas_uncertain')
      return { ok: true, sessionURL: currentSession(), ready, openCanvas: !ready && !document.querySelector('[role="application"][aria-label="无限画布"]') && entries.length === 1, entryId: canvasArtifact(entries[0])?.getAttribute('data-block-id') || '' }
    }
    if (userMessages().length || currentSession() && location.href !== payload.initialURL) return { ok: true, waiting: true }
    return { ok: true, needsSubmit: selectedSkill(), needsSelection: !selectedSkill() }
  }
  async function openCanvas(payload) {
    guard(payload)
    if (!creationScope(payload)) throw new Error('canvas_uncertain')
    return openExistingCanvas(payload)
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message.channel !== 'mojian-canvas') return false
    const handlers = { 'prepare-work': prepareWork, 'select-canvas': selectCanvas, 'prepare-canvas-submit': prepareSubmit, 'submit-canvas': submitCanvas, 'observe-canvas': observeCanvas, 'open-canvas': openCanvas, 'probe-canvas': probeCanvas, 'discover-canvases': discoverCanvases, 'open-existing-canvas': openExistingCanvas }
    const handler = handlers[message.command]
    if (!handler) return false
    acted = false
    step = message.command
    Promise.resolve().then(() => handler(message.payload)).then(reply).catch(error => reply({ ok: false, acted, step, code: ['login', 'verification', 'canvas_uncertain'].includes(error.message) ? error.message : 'page_changed' }))
    return true
  })
})()
