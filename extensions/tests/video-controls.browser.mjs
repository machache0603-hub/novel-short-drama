// 真实窄栏结构的隔离回归；所有网页请求均拦截，不使用账号或生成额度。
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1100, height: 800 } })
const script = await readFile(new URL('../doubao-browser/video-node-adapter.js', import.meta.url), 'utf8')
await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8">' }))
const payload = {
  canvasURL: 'https://www.doubao.com/chat/12345', nodeId: 'owned',
  job: { id: 'test', model: 'seedance-2.0-fast', prompt: '测试提示词\n第二段', references: [], params: { aspectRatio: '16:9', durationSec: 15, resolution: '720p' } },
}
const call = (command, job = payload.job) => page.evaluate(({ command, payload }) => new Promise(resolve => {
  window.listeners.at(-1)({ channel: 'mojian-video-node-v1', command, payload }, { id: 'test' }, resolve)
}), { command, payload: { ...payload, job } })
async function fixture(mode) {
  await page.goto(payload.canvasURL)
  await page.evaluate(mode => {
    window.listeners = []
    window.chrome = { runtime: { id: 'test', onMessage: { addListener(fn) { listeners.push(fn) }, removeListener(fn) { listeners = listeners.filter(x => x !== fn) } } } }
    window.counts = { overflow: 0, model: 0, params: 0, submit: 0, alien: 0, expand: 0, menuScroll: 0 }
    window.state = { model: 'Seedance 2.0 Mini', ratio: '自动', duration: 10, mode }
    // 窗口可在后台，控件本身可用就应继续。
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.head.insertAdjacentHTML('beforeend', `<style>
      button,[role=menuitem],[role=slider]{display:block;min-height:28px;min-width:90px}
      [contenteditable]{min-height:40px}[data-canvas-generation-composer]{width:367px}
      [role=menu]{position:fixed;left:420px;top:70px;width:190px;padding:10px;background:white;z-index:100}
      [data-submenu]{left:650px;z-index:110}#alien-menu{left:10px;top:500px}
    </style>`)
    document.body.innerHTML = `<div contenteditable="true" id="chat">原有聊天草稿</div>
      <button id="alien-trigger" aria-haspopup="menu">其他节点菜单</button>
      <div id="alien-menu" role="menu" aria-labelledby="alien-trigger"><button data-input-engine-actionbar-control-key="video-model">模型 Seedance 2.0 Fast</button><button data-creation-params-panel-id="alien">16:9 · 15s</button></div>
      <div role="application" aria-label="无限画布"><div class="react-flow__node" data-id="owned"><div data-canvas-open-resource-id="video:owned" data-canvas-generation-state="pending"></div></div>
      <div data-canvas-generation-composer="video" data-canvas-generation-item-id="owned"><div contenteditable="true"></div><div id="inline"></div><div class="bp5-overflow-list"></div><button data-testid="chat_input_send_button">生成</button></div></div>`
    document.querySelector('#alien-menu').onclick = () => counts.alien++
    const c = document.querySelector('[data-canvas-generation-composer]'), list = c.querySelector('.bp5-overflow-list')
    let sequence = 0
    const closeAll = () => {
      document.querySelectorAll('[data-owned-menu]').forEach(e => e.remove())
      const t = list.querySelector('button'); if (t) t.setAttribute('aria-expanded', 'false')
    }
    function menu(trigger, sub = false) {
      const m = document.createElement('div'); m.role = 'menu'; m.id = `menu-${++sequence}`; m.dataset.ownedMenu = ''
      // 子菜单仅提供 aria-controls，父菜单使用 aria-labelledby，覆盖两种关联。
      if (!sub) m.setAttribute('aria-labelledby', trigger.id)
      trigger.setAttribute('aria-controls', m.id); trigger.setAttribute('aria-expanded', 'true')
      if (sub) m.dataset.submenu = ''
      document.body.append(m)
      if (state.mode === 'positioning') {
        m.style.top = '-250px'
        setTimeout(() => { m.style.top = '70px' }, 80)
      }
      m.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); sub ? m.remove() : closeAll() } }
      return m
    }
    function controls(root, kind, folded) {
      const b = document.createElement(folded ? 'div' : 'button'); b.id = `control-${++sequence}`
      b.setAttribute('aria-haspopup', 'menu')
      if (folded) { b.role = 'menuitem'; b.tabIndex = -1; b.dataset.slot = 'dropdown-menu-sub-trigger' }
      if (kind === 'model') { b.dataset.inputEngineActionbarControlKey = 'video-model'; b.textContent = `模型 ${state.model}` }
      else { b.dataset.creationParamsPanelId = 'params'; b.textContent = `${state.ratio} · ${state.duration}s` }
      root.append(b)
      const open = () => {
        if (document.getElementById(b.getAttribute('aria-controls'))) return
        counts[kind]++
        const m = menu(b, folded)
        if (kind === 'model') {
          m.innerHTML = '<div role="menuitem"><span>Seedance 2.0</span></div><div role="menuitem"><span>Seedance 2.0 Fast</span></div>'
          for (const item of m.children) item.onclick = () => {
            if (item.innerText === 'Seedance 2.0') {
              const d = document.createElement('div'); d.dataset.testid = 'settings_modal'; d.innerHTML = '<iframe src="https://www.doubao.com/member/subscription"></iframe>'; document.body.append(d)
            } else { state.model = item.innerText; if (state.mode === 'wide-to-narrow') state.mode = 'narrow' }
            closeAll(); render() // 选择后原触发器卸载，必须重新获取。
          }
        } else {
          m.innerHTML = `<section>比例<button>16:9</button><button>9:16</button><button>1:1</button></section><section>时长 <span role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="11" aria-valuenow="${state.duration - 4}"></span>4s 15s</section>`
          const update = () => { b.textContent = `${state.ratio} · ${state.duration}s` }
          for (const button of m.querySelectorAll('button')) button.onclick = () => { state.ratio = button.innerText; update() }
          const slider = m.querySelector('[role=slider]')
          slider.onkeydown = e => { if (e.key === 'Home') state.duration = 4; if (e.key === 'ArrowRight') state.duration++; slider.setAttribute('aria-valuenow', state.duration - 4); update() }
        }
        if (state.mode === 'remount') {
          // 定位动画期间旧选项不可点，随后由 React 替换，不能永远持有旧 DOM。
          for (const item of m.querySelectorAll('button,[role=menuitem]')) {
            item.style.pointerEvents = 'none'
            setTimeout(() => {
              const replacement = item.cloneNode(true); replacement.style.pointerEvents = 'auto'; replacement.onclick = item.onclick
              item.replaceWith(replacement)
            }, 80)
          }
        }
      }
      if (folded) b.onkeydown = e => { if (e.key === 'ArrowRight') { e.stopPropagation(); open() } }
      else b.onclick = open
    }
    function render() {
      c.querySelector('#inline').replaceChildren(); list.replaceChildren()
      if (['wide-to-narrow', 'wide', 'mixed'].includes(state.mode)) controls(c.querySelector('#inline'), 'model', false)
      if (['wide-to-narrow', 'wide'].includes(state.mode)) { controls(c.querySelector('#inline'), 'params', false); return }
      const bare = document.createElement('button'); bare.dataset.dbxName = 'button'; bare.innerHTML = '<svg></svg>'; list.append(bare)
      bare.onclick = () => {
        counts.overflow++
        setTimeout(() => {
          const trigger = document.createElement('button'); trigger.id = `overflow-${++sequence}`; trigger.setAttribute('aria-haspopup', 'menu'); trigger.dataset.slot = 'dropdown-menu-trigger'; trigger.innerHTML = '<svg></svg>'
          bare.replaceWith(trigger)
          trigger.onclick = () => {
            counts.overflow++
            if (document.getElementById(trigger.getAttribute('aria-controls'))) { closeAll(); return }
            const m = menu(trigger)
            if (state.mode !== 'missing') {
              if (state.mode !== 'mixed') controls(m, 'model', true)
              controls(m, 'params', true)
            }
          }
        }, 40)
      }
    }
    if (mode === 'side-panel') {
      const app = document.querySelector('[role=application]'), panel = document.createElement('aside')
      app.replaceWith(panel); panel.append(app)
      const expand = document.createElement('button'); expand.setAttribute('aria-label', '全屏查看'); expand.textContent = '展开当前画布'; panel.prepend(expand)
      expand.onclick = () => { counts.expand++; state.mode = 'wide'; expand.setAttribute('aria-label', '退出全屏'); render() }
    }
    if (mode === 'positioning') {
      const scroll = Element.prototype.scrollIntoView
      Element.prototype.scrollIntoView = function (...args) {
        if (this.closest('[role=menu]')) { counts.menuScroll++; closeAll() }
        else scroll.apply(this, args)
      }
    }
    render()
    c.querySelector('[data-testid=chat_input_send_button]').onclick = () => {
      assertNoMenus(); counts.submit++; document.querySelector('[data-canvas-open-resource-id]').dataset.canvasGenerationState = 'generating'
    }
    function assertNoMenus() { if (document.querySelector('[data-owned-menu]')) throw new Error('发送时不得保留参数菜单遮罩') }
  }, mode)
  await page.addScriptTag({ content: script })
}
try {
  for (const mode of ['narrow', 'mixed', 'wide-to-narrow', 'remount', 'positioning', 'side-panel']) {
    await fixture(mode)
    const configured = await call('configure'); assert.equal(configured.ok, true, JSON.stringify({ mode, configured }))
    assert.deepEqual(await page.evaluate(() => [state.model, state.ratio, state.duration]), ['Seedance 2.0 Fast', '16:9', 15])
    assert.equal(await page.locator('[data-owned-menu]').count(), 0)
    assert.equal((await call('prepare-prompt')).ok, true, mode)
    assert.equal((await call('verify')).ok, true, mode)
    assert.equal(await page.locator('#chat').innerText(), '原有聊天草稿')
    assert.equal(await page.evaluate(() => counts.alien), 0)
    assert.equal(await page.evaluate(() => counts.menuScroll), 0, '等待菜单原生定位，不滚动画布或页面')
    assert.equal(await page.evaluate(() => counts.expand), mode === 'side-panel' ? 1 : 0)
    assert.equal((await call('commit')).ok, true)
    assert.equal((await call('commit')).code, 'uncertain')
    assert.equal(await page.evaluate(() => counts.submit), 1)
    assert.equal(await page.locator('.react-flow__node').count(), 1)
    console.log(`PASS: ${mode} 参数、提示词、核验及单次提交，原节点和外层聊天保留`)
  }
  await fixture('narrow')
  const blocked = await call('configure', { ...payload.job, model: 'seedance-2.0' })
  assert.equal(blocked.code, 'model_access', JSON.stringify(blocked))
  assert.equal(await page.evaluate(() => counts.submit), 0)
  await fixture('missing')
  await page.evaluate(() => { const original = window.setTimeout; window.setTimeout = (fn, ms, ...args) => original(fn, ms === 20000 ? 600 : ms, ...args) })
  const missing = await call('configure')
  assert.equal(missing.code, 'controls_not_ready', JSON.stringify(missing))
  assert.notEqual(missing.code, 'editor_not_ready')
  assert.equal(await page.evaluate(() => counts.alien), 0, '不借用其他节点参数')
  assert.equal(await page.evaluate(() => counts.submit), 0)
  assert.equal(await page.locator('[data-owned-menu]').count(), 0)
  console.log('PASS: 折叠菜单模型权限、缺失控件分类、其他节点隔离和失败收起')
  await fixture('narrow')
  await page.evaluate(() => {
    const original = window.setTimeout; window.setTimeout = (fn, ms, ...args) => original(fn, ms === 20000 ? 600 : ms, ...args)
    document.querySelector('[data-canvas-generation-composer] [contenteditable]').style.visibility = 'hidden'
  })
  assert.equal((await call('configure')).code, 'editor_not_ready')
  assert.equal(await page.evaluate(() => counts.overflow), 0, '编辑器未就绪时不操作参数菜单')
  await page.locator('[data-canvas-generation-composer] [contenteditable]').evaluate(el => { el.style.visibility = 'visible' })
  assert.equal((await call('configure')).ok, true, '恢复后继续同一节点')
  assert.equal(await page.locator('.react-flow__node').count(), 1)
  assert.equal(await page.evaluate(() => counts.submit), 0)
  console.log('PASS: 真正的输入框未就绪单独暂停，恢复后沿用原节点')
} finally { await browser.close() }
