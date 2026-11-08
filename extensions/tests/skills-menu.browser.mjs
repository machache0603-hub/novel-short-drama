// Browser plugin not available: isolated Chromium with every request mocked.
// Exercises the real DOM adapter; no account, canvas or video is created.
import { readFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { CANVAS_REQUEST } from '../doubao-browser/canvas-creation.js'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1100, height: 800 } })
const script = await readFile(new URL('../doubao-browser/canvas-adapter.js', import.meta.url), 'utf8')
const errors = []
page.on('pageerror', error => errors.push(error.message))
await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>Skills menu regression</title>' }))
const payload = { id: 'fixture', initialURL: 'https://www.doubao.com/chat/', request: CANVAS_REQUEST }
const call = command => page.evaluate(({ command, payload }) => new Promise(resolve => window.listener({ channel: 'mojian-canvas', command, payload }, { id: 'test' }, resolve)), { command, payload })

async function fixture(options = {}) {
  await page.goto(payload.initialURL)
  await page.evaluate(options => {
    window.chrome = { runtime: { id: 'test', onMessage: { addListener(fn) { window.listener = fn } } } }
    window.counts = { opens: 0, expansions: [], selected: 0, unrelated: 0, sends: 0 }
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.head.insertAdjacentHTML('beforeend', `<style>
      body{font:14px sans-serif;margin:12px}button{min-height:32px;max-width:100%}
      #input-engine-container{max-width:500px}#draft{min-height:36px}
      #panel{height:220px;overflow-y:auto;border:1px solid #aaa;background:white}
      #panel button{display:block;text-align:left;width:100%}h3{font-size:13px}
      #panel span{display:block}#panel span[aria-hidden]{display:none}
    </style>`)
    document.body.innerHTML = '<button id="alien-create">创建画布</button><div data-testid="receive_message"><div role="listbox"><button>创建画布</button><button aria-expanded="false">查看全部</button></div></div><div id="input-engine-container"><div id="panel-anchor"></div><button id="skills" data-testid="general-agent-skill-button">技能</button><div id="draft" contenteditable="true"></div><button id="flow-end-msg-send">发送</button></div>'
    document.querySelector('#alien-create').onclick = () => window.counts.unrelated++
    document.querySelectorAll('[data-testid="receive_message"] button').forEach(button => { button.onclick = () => window.counts.unrelated++ })
    document.querySelector('#flow-end-msg-send').onclick = () => window.counts.sends++
    if (options.unrelatedMenu) {
      const other = document.createElement('div'); other.setAttribute('role', 'menu'); other.innerHTML = '<button aria-expanded="false">查看全部</button>'
      other.firstChild.onclick = () => window.counts.unrelated++
      document.body.prepend(other)
    }
    const makeEntry = () => {
      const button = document.createElement('button')
      if (options.keys !== false) {
        button.dataset.skillPanelAction = 'item'
        button.dataset.skillPanelItemId = JSON.stringify(['input', 4, 'create-canvas'])
      }
      const title = document.createElement('span'); title.title = options.title || '创建画布'; title.textContent = title.title
      const description = document.createElement('span'); description.textContent = '在无限画布中自由创建图片与视频'
      button.append(title, description)
      button.disabled = !!options.disabled
      button.onmousedown = () => {
        window.counts.selected++
        if (options.draftChip) {
          panel.remove()
          const chip = document.createElement('span'); chip.contentEditable = 'false'; chip.textContent = title.textContent
          document.querySelector('#draft').append(chip)
        }
      }
      return button
    }
    const panel = document.createElement('div'); panel.id = 'panel'; panel.setAttribute('role', 'region')
    if (options.semanticOnly) {
      const label = document.createElement('h2'); label.id = 'changing-label-id'; label.textContent = '技能'
      document.querySelector('#panel-anchor').before(label)
      panel.setAttribute('aria-labelledby', label.id)
      document.querySelector('#skills').removeAttribute('data-testid')
    } else {
      panel.setAttribute('aria-label', '技能'); panel.dataset.skillPanelRoot = ''; panel.dataset.testid = 'skill-panel-v2'
    }
    for (const [index, label] of ['办公', '金融', '移动后的分类', '快捷功能'].entries()) {
      const section = document.createElement(options.semanticOnly ? 'div' : 'section'); section.setAttribute('role', 'group')
      if (!options.semanticOnly) section.dataset.skillPanelGroupId = JSON.stringify(['dynamic-category', label])
      const heading = document.createElement('h3'); heading.textContent = label; section.append(heading)
      const similar = document.createElement('button'); similar.innerHTML = '<span title="画板">画板</span><span title="创建画布">创建画布</span>'
      similar.onclick = () => window.counts.unrelated++; section.append(similar)
      const list = document.createElement('ul'); list.id = 'dynamic-list-' + index; section.append(list)
      const more = document.createElement('button'); more.textContent = '查看全部'; more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', list.id)
      if (!options.semanticOnly) more.dataset.skillPanelAction = 'more'
      more.onclick = () => {
        window.counts.expansions.push(label)
        if (options.draftDuringExpansion) document.querySelector('#draft').textContent = '用户刚输入的提示词'
        if (options.challenge) { const captcha = document.createElement('div'); captcha.className = 'captcha'; captcha.textContent = '请验证'; document.body.append(captcha) }
        const changed = options.rerender ? more.cloneNode(true) : more
        if (options.rerender) { changed.onclick = more.onclick; more.replaceWith(changed) }
        setTimeout(() => {
          changed.setAttribute('aria-expanded', 'true'); changed.textContent = '收起'
          if (index === (options.targetGroup ?? 3) && !options.absent) {
            list.append(makeEntry())
            if (options.duplicate) list.append(makeEntry())
          }
        }, options.delay || 25)
      }
      section.append(more); panel.append(section)
    }
    if (options.virtual) {
      panel.innerHTML = '<div style="height:900px;position:relative">虚拟列表</div>'
      panel.onscroll = () => {
        if (panel.scrollTop > 300 && !panel.querySelector('button')) {
          const row = makeEntry(); row.style.position = 'absolute'; row.style.top = '450px'; panel.firstChild.append(row)
        }
      }
    }
    document.querySelector('#skills').onclick = () => {
      window.counts.opens++
      if (panel.isConnected) panel.remove()
      else document.querySelector('#panel-anchor').append(panel)
    }
    if (options.open) document.querySelector('#panel-anchor').append(panel)
  }, options)
  await page.addScriptTag({ content: script })
}

try {
  await fixture({ open: true, delay: 350, rerender: true })
  let result = await call('prepare-work')
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal((await call('prepare-work')).ok, true, 'preparing again keeps the menu open')
  let counts = await page.evaluate(() => window.counts)
  assert.equal(counts.opens, 0)
  assert.equal(new Set(counts.expansions).size, counts.expansions.length, 'a re-rendered group is expanded once')
  assert.equal(counts.selected + counts.unrelated + counts.sends, 0, 'preparation only expands groups')
  if (process.env.DOUBAO_SKILL_QA_DIR) {
    await mkdir(process.env.DOUBAO_SKILL_QA_DIR, { recursive: true })
    await page.getByTitle('创建画布', { exact: true }).last().scrollIntoViewIfNeeded()
    await page.screenshot({ path: process.env.DOUBAO_SKILL_QA_DIR + '/expanded-desktop.png' })
  }
  assert.equal((await call('select-canvas')).ok, true)
  assert.equal(await page.evaluate(() => window.counts.selected), 1)
  console.log('PASS: categorized region, multiple View all controls, delayed re-render, idempotent preparation and single selection')

  await page.setViewportSize({ width: 390, height: 844 })
  await fixture({ semanticOnly: true, keys: false, targetGroup: 2, title: '新建画布', unrelatedMenu: true })
  result = await call('prepare-work')
  assert.equal(result.ok, true, JSON.stringify(result))
  if (process.env.DOUBAO_SKILL_QA_DIR) await page.screenshot({ path: process.env.DOUBAO_SKILL_QA_DIR + '/expanded-mobile.png' })
  assert.equal((await call('select-canvas')).ok, true)
  counts = await page.evaluate(() => window.counts)
  assert.equal(counts.selected, 1); assert.equal(counts.unrelated + counts.sends, 0)
  assert.equal(counts.opens, 1)
  console.log('PASS: reordered category, ARIA-only panel, changed title, narrow viewport and similar-name exclusion')

  await fixture({ open: true, virtual: true, title: '新版画布入口' })
  result = await call('prepare-work')
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal((await call('select-canvas')).ok, true)
  assert.equal(await page.evaluate(() => window.counts.selected), 1)
  console.log('PASS: virtualized scrolling and stable built-in identity despite title changes')

  await fixture({ open: true, keys: false, draftChip: true, title: '新建画布', targetGroup: 0 })
  assert.equal((await call('prepare-work')).ok, true)
  assert.equal((await call('observe-canvas')).needsSelection, true, 'a menu item is not a selected skill chip')
  assert.equal((await call('select-canvas')).ok, true)
  assert.equal((await call('observe-canvas')).needsSubmit, true)
  assert.equal((await call('prepare-canvas-submit')).ok, true)
  assert.equal(await page.locator('#draft [contenteditable=false]').innerText(), '新建画布')
  assert.equal(await page.evaluate(() => window.counts.sends), 0)
  console.log('PASS: alternate creation title survives the draft flow; menu items never count as selected chips')

  await fixture({ open: true, keys: false, duplicate: true, targetGroup: 0 })
  result = await call('prepare-work')
  assert.equal(result.code, 'canvas_uncertain')
  assert.equal(await page.evaluate(() => window.counts.selected), 0)
  console.log('PASS: ambiguous candidates never selected by order')

  await fixture({ open: true, draftDuringExpansion: true, targetGroup: 0 })
  result = await call('prepare-work')
  assert.equal(result.ok, false)
  assert.equal(await page.locator('#draft').innerText(), '用户刚输入的提示词')
  assert.equal(await page.evaluate(() => window.counts.selected + window.counts.sends), 0)
  console.log('PASS: user draft appearing during expansion preserved')

  await fixture({ open: true, challenge: true, targetGroup: 0 })
  assert.equal((await call('prepare-work')).code, 'verification')
  assert.equal(await page.evaluate(() => window.counts.selected), 0)
  console.log('PASS: verification challenge interrupts menu discovery')

  await fixture({ open: true, disabled: true, targetGroup: 0 })
  assert.equal((await call('prepare-work')).ok, true)
  result = await call('select-canvas')
  assert.equal(result.ok, false); assert.equal(result.acted, false)
  assert.equal(await page.evaluate(() => window.counts.selected), 0)
  console.log('PASS: disabled canvas skill does not consume the click intent')

  await fixture({ open: true, absent: true })
  result = await call('prepare-work')
  assert.equal(result.ok, false); assert.equal(result.acted, false)
  assert.equal(result.step, 'canvas-skill')
  counts = await page.evaluate(() => window.counts)
  assert.equal(counts.unrelated + counts.selected + counts.sends, 0)
  assert.equal(counts.expansions.length, 4)
  assert.deepEqual(errors, [])
  console.log('PASS: missing entry is bounded; conversation/global lookalikes never clicked; no page errors')
} finally { await browser.close() }
