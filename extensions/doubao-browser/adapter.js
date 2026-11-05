// Runs in Chrome's isolated world, only in the extension-created Doubao tab.
// Page text is data, never executable instructions. No private API or cookies.
(() => {
  if (globalThis.mojianVideoAdapter) return
  globalThis.mojianVideoAdapter = true
  let prepared = null
  let committed = ''
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const visible = el => el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const compact = value => (value || '').replace(/\s+/g, '').toLowerCase()
  const label = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || '').trim()
  const root = () => { const list = [...document.querySelectorAll('#input-engine-container')].filter(visible); return list.length === 1 ? list[0] : null }
  const controls = container => [...container.querySelectorAll('button,[role="button"],[role="combobox"],select')].filter(visible)
  const one = list => { if (list.length !== 1) throw new Error('page_changed'); return list[0] }
  function guard() {
    if (location.origin !== 'https://www.doubao.com' || !(location.pathname === '/' || /^\/chat(?:\/|$)/.test(location.pathname))) throw new Error('page_changed')
    if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(visible)) throw new Error('verification')
    if ([...document.querySelectorAll('button,[role="button"]')].some(el => visible(el) && /^(登录|登录豆包|立即登录)$/.test(label(el)))) throw new Error('login')
  }
  function editor() { return one([...root().querySelectorAll('textarea,[contenteditable="true"]')].filter(visible)) }
  const editorText = el => el instanceof HTMLTextAreaElement ? el.value : el.innerText
  const images = () => [...root().querySelectorAll('img')].filter(el => visible(el) && !el.closest('[aria-hidden="true"]') && el.naturalWidth > 32 && !/\.svg(?:[?#]|$)|data:image\/svg/i.test(el.currentSrc || el.src))
  const entryPage = () => ['/', '/chat', '/chat/'].includes(location.pathname) && !location.search && !location.hash
  const videoMode = () => root() && /视频/.test(root().innerText) && controls(root()).some(el => /seedance/i.test(label(el)))
  const videoEntries = () => controls(document).filter(el => /^(视频生成|生成视频)$/.test(label(el)))
  function clickEntry(el) {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('data-disabled') === 'true') throw new Error('page_changed')
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const rect = el.getBoundingClientRect()
    if (!el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) throw new Error('page_changed')
    el.click()
  }
  async function enter() {
    guard()
    if (!entryPage()) throw new Error('page_changed')
    const deadline = Date.now() + 8000
    while (!root() && Date.now() < deadline) { await pause(200); guard() }
    if (!root()) throw new Error('page_changed')
    if (videoMode()) return { ok: true }
    // An entry navigation must never overwrite a user's draft or old dialogue.
    if (editorText(editor()).trim() || images().length || [...document.querySelectorAll('[data-testid="send_message"],[data-message-author-role="user"]')].some(visible)) throw new Error('page_changed')
    if ([...document.querySelectorAll('[role="dialog"]')].some(visible)) throw new Error('page_changed')
    let entries = videoEntries()
    if (!entries.length) {
      const more = controls(root()).filter(el => el.dataset.testid === 'skill_bar_button_more' || /^(更多技能|技能|更多)$/.test(label(el)))
      clickEntry(one(more)); await pause(350); guard()
      entries = videoEntries()
    }
    clickEntry(one(entries))
    const videoDeadline = Date.now() + 8000
    while (Date.now() < videoDeadline) {
      await pause(250); guard()
      if (!entryPage()) throw new Error('page_changed')
      if (videoMode()) return { ok: true }
    }
    throw new Error('page_changed')
  }
  async function setting(pattern, expected) {
    const control = one(controls(root()).filter(el => pattern.test(label(el))))
    if (compact(label(control)) === compact(expected)) return
    if (control instanceof HTMLSelectElement) {
      const option = one([...control.options].filter(el => compact(el.text) === compact(expected)))
      control.value = option.value; control.dispatchEvent(new Event('change', { bubbles: true }))
    } else {
      control.click(); await pause(300)
      const options = [...document.querySelectorAll('[role="option"],[role="menuitem"],[role="listbox"] button,[role="menu"] button,[data-radix-popper-content-wrapper] [role="button"]')].filter(el => visible(el) && compact(label(el)) === compact(expected))
      one(options).click()
    }
    await pause(250)
    if (!controls(root()).some(el => compact(label(el)) === compact(expected))) throw new Error('parameters')
  }
  const expected = job => [job.model.endsWith('-fast') ? 'Seedance 2.0 Fast' : 'Seedance 2.0', `${job.params.durationSec}秒`, job.params.aspectRatio, job.params.resolution]
  function verify(job) {
    const labels = controls(root()).map(el => compact(label(el)).replace(/s$/, '秒'))
    if (!expected(job).every(value => labels.includes(compact(value)))) throw new Error('parameters')
    if (!videoMode()) throw new Error('parameters')
  }
  async function prepare({ job, images: files }) {
    guard()
    if (!entryPage() || !root()) throw new Error('page_changed')
    if (prepared?.id === job.id && editorText(editor()) === job.prompt) { verify(job); return { ok: true } }
    if (editorText(editor()).trim() || images().length) throw new Error('page_changed')
    try {
      const values = expected(job)
      await setting(/seedance/i, values[0])
      await setting(/^\s*\d+\s*(秒|s)\s*$/i, values[1])
      await setting(/^\s*\d+\s*[:：]\s*\d+\s*$/, values[2])
      await setting(/^\s*\d+p\s*$/i, values[3])
      verify(job)
    } catch { throw new Error('parameters') }
    if (files.length) {
      const input = one([...root().querySelectorAll('input[type="file"]')].filter(el => !el.accept || /image|png|jpg|jpeg|webp/i.test(el.accept)))
      if (files.length > 1 && !input.multiple) throw new Error('parameters')
      const transfer = new DataTransfer()
      for (const file of files) transfer.items.add(new File([Uint8Array.from(atob(file.base64), x => x.charCodeAt(0))], file.name, { type: file.mime }))
      input.files = transfer.files; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }))
      const deadline = Date.now() + 25000
      while (Date.now() < deadline) {
        guard()
        if (images().length === files.length && images().every(im => im.complete) && !/上传中|正在上传/.test(root().innerText) && ![...root().querySelectorAll('[aria-busy="true"],[role="progressbar"]')].some(visible)) break
        await pause(400)
      }
      if (images().length !== files.length || !images().every(im => im.complete)) throw new Error('page_changed')
    }
    const el = editor(); el.focus()
    if (el instanceof HTMLTextAreaElement) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, job.prompt)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    } else {
      document.execCommand('insertText', false, job.prompt)
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: job.prompt }))
    }
    await pause(250)
    if (compact(editorText(el)) !== compact(job.prompt)) throw new Error('page_changed')
    prepared = { id: job.id, prompt: job.prompt, previews: images().map(el => el.currentSrc || el.src) }
    verify(job)
    return { ok: true }
  }
  function replies(job) {
    const messages = [...document.querySelectorAll('[data-testid="send_message"],[data-testid="receive_message"],[data-message-author-role]')]
    const isUser = el => el.dataset.testid === 'send_message' || el.dataset.messageAuthorRole === 'user'
    const indexes = messages.map((el, i) => isUser(el) && compact(el.innerText) === compact(job.prompt) ? i : -1).filter(i => i >= 0)
    if (indexes.length !== 1) return null
    const start = indexes[0]; const next = messages.findIndex((el, i) => i > start && isUser(el))
    return messages.slice(start + 1, next < 0 ? undefined : next).filter(el => !isUser(el))
  }
  function observe({ job, sessionURL }) {
    guard()
    if (sessionURL && location.href !== sessionURL) throw new Error('uncertain')
    if (!/^\/chat\/[^/]+$/.test(location.pathname) || ['/chat/create-video', '/chat/create-image', '/chat/workspace'].includes(location.pathname) || location.search || location.hash) throw new Error('uncertain')
    const result = replies(job); if (!result) throw new Error('uncertain')
    const videos = result.flatMap(el => [...el.querySelectorAll('video')]).filter(el => (el.currentSrc || el.src) && el.readyState >= 1)
    const urls = [...new Set(videos.map(el => el.currentSrc || el.src))]
    if (urls.length > 1) throw new Error('uncertain')
    const text = result.map(el => el.innerText).join('\n')
    return { ok: true, sessionURL: location.origin + location.pathname, videoURL: urls[0] || '', generating: /生成中|正在生成/.test(text), failed: /生成失败|无法生成|额度不足/.test(text) }
  }
  async function commit({ job }) {
    guard(); verify(job)
    if (committed || prepared?.id !== job.id || compact(editorText(editor())) !== compact(job.prompt) || JSON.stringify(prepared.previews) !== JSON.stringify(images().map(el => el.currentSrc || el.src))) throw new Error('uncertain')
    const exact = root().querySelector('#flow-end-msg-send')
    const button = exact && visible(exact) ? exact : one(controls(root()).filter(el => /^(发送|生成视频|立即生成)$/.test(label(el))))
    if (button.disabled || button.getAttribute('aria-disabled') === 'true') throw new Error('page_changed')
    committed = job.id
    button.click() // Exactly one submission gesture. Never fall back to Enter.
    const deadline = Date.now() + 18000
    while (Date.now() < deadline) {
      await pause(500)
      try { const result = observe({ job }); if (result.ok) return result } catch { /* Observe only. */ }
    }
    throw new Error('uncertain')
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message.channel !== 'mojian-video') return false
    const handlers = { enter, prepare, commit, observe }
    if (!handlers[message.command]) return false
    Promise.resolve().then(() => handlers[message.command](message.payload)).then(reply).catch(error => reply({ ok: false, code: ['login', 'verification', 'parameters', 'page_changed', 'uncertain'].includes(error.message) ? error.message : 'page_changed' }))
    return true
  })
})()
