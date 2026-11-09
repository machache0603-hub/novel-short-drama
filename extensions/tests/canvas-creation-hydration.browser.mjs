// Browser plugin unavailable: isolated fixtures using the existing Playwright.
// No accounts, provider API calls, uploads or real video generation.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { CANVAS_REQUEST } from '../doubao-browser/canvas-creation.js'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
const page = await browser.newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))
const script = await readFile(new URL('../doubao-browser/canvas-adapter.js', import.meta.url), 'utf8')
const initialURL = 'https://www.doubao.com/chat/'
const sessionURL = initialURL + '123456789'
const payload = { id: 'persisted-operation', request: CANVAS_REQUEST, initialURL }
const toolbar = '<div data-canvas-bottom-toolbar="true"><button aria-label="视频生成">视频生成</button></div>'
await page.route('https://www.doubao.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta charset="utf-8"><div id="messages"></div><div id="input-engine-container"><div contenteditable="true">保留原有草稿</div></div><script>window.clicks=0;document.addEventListener('click',()=>window.clicks++);window.chrome={runtime:{id:'fixture',onMessage:{addListener(fn){window.listener=fn}}}};</script>` }))
async function call(command = 'observe-canvas', extra = {}) {
  return page.evaluate(({ command, payload }) => new Promise(resolve => window.listener({ channel: 'mojian-canvas', command, payload }, { id: 'fixture' }, resolve)), { command, payload: { ...payload, ...extra } })
}
async function messages(html) { await page.locator('#messages').evaluate((el, html) => { el.innerHTML = html }, html) }
try {
  await page.goto(initialURL); await page.addScriptTag({ content: script })
  // Production symptom: the user message appears before its text or session URL.
  await messages('<div data-testid="send_message" style="height:30px"><div data-testid="message_text_content"></div><time>今天 05:43</time></div>')
  assert.equal((await call()).waiting, true)
  await page.locator('[data-testid=message_text_content]').evaluate(el => { el.textContent = '创建新' })
  assert.equal((await call()).waiting, true)
  await page.locator('[data-testid=message_text_content]').evaluate(el => { el.textContent = '创建新画布' })
  assert.equal((await call()).waiting, true, 'a hydrated message cannot prove an unassigned session URL')
  await page.evaluate(() => history.replaceState({}, '', '/chat/123456789'))
  let result = await call()
  assert.equal(result.sessionURL, sessionURL)
  assert.equal(result.ready, false)
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div role="application" aria-label="无限画布"><canvas width="600" height="300"></canvas></div>'))
  assert.equal((await call()).ready, false, 'a surface alone does not prove the video tool is usable')
  await page.locator('[role=application]').evaluate((el, html) => { el.innerHTML = html }, toolbar)
  assert.equal((await call()).ready, true, 'modern DOM/SVG canvases need no literal canvas element')
  await page.getByRole('button', { name: '视频生成' }).evaluate(el => { el.disabled = true })
  assert.equal((await call()).ready, false)
  await page.getByRole('button', { name: '视频生成' }).evaluate(el => { el.disabled = false })
  // Both message markers may describe the same message; timestamps are not text.
  await messages('<div data-testid="send_message"><div data-message-author-role="user"><div data-testid="message_text_content">创建新画布</div></div><time>今天 05:43</time><button>复制</button></div>')
  assert.equal((await call()).ready, true)
  await messages('<div data-testid="send_message">创建新画布<time>今天 05:43</time><button>复制</button></div>')
  assert.equal((await call()).ready, true)
  assert.equal(await page.locator('[contenteditable]').innerText(), '保留原有草稿')
  assert.equal(await page.evaluate(() => window.clicks), 0, 'reconciliation is read-only')
  // A genuine conflicting task must not be hidden as a hydration retry.
  await messages('<div data-testid="send_message">请解释如何创建新画布</div>')
  assert.equal((await call()).code, 'canvas_uncertain')
  await messages('<div data-testid="send_message">创建新画布</div><div data-testid="send_message">另一个请求</div>')
  assert.equal((await call()).code, 'canvas_uncertain')
  await messages('<div data-testid="send_message">创建新画布</div>')
  assert.equal((await call('observe-canvas', { sessionURL: initialURL + '999' })).code, 'canvas_uncertain')
  await page.locator('[role=application]').evaluate(el => { el.outerHTML += el.outerHTML })
  assert.equal((await call()).code, 'canvas_uncertain')
  await page.locator('[role=application]').evaluateAll(els => els.forEach(el => el.remove()))
  // Modern result cards have the canvas title, not a literal "打开画布" button.
  await messages('<div data-testid="send_message">创建新画布</div><div data-testid="receive_message"><div data-plugin-identifier="block_type:10030 | artifact_block.resource_type:16" data-block-id="original"><button>原画布 创建时间：11-10 05:43</button></div></div>')
  result = await call()
  assert.equal(result.openCanvas, true)
  assert.equal(result.entryId, 'original')
  await page.locator('[data-block-id=original] button').evaluate((el, toolbar) => {
    el.onclick = () => setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<div role="application" aria-label="无限画布">' + toolbar + '</div>'), 100)
  }, toolbar)
  assert.equal((await call('open-canvas', { sessionURL, entryId: result.entryId })).ok, true)
  assert.equal((await call()).ready, true)
  assert.equal(await page.evaluate(() => window.clicks), 1)
  await call('open-canvas', { sessionURL, entryId: result.entryId })
  assert.equal(await page.evaluate(() => window.clicks), 1, 'lost open receipt only checks the original panel')
  await page.locator('[role=application]').evaluate(el => el.remove())
  await page.locator('[data-testid=receive_message]').evaluate(el => { el.insertAdjacentHTML('beforeend', '<button>新画布 创建时间：今天</button>') })
  assert.equal((await call()).code, 'canvas_uncertain')
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<button>登录</button>'))
  assert.equal((await call()).code, 'login')
  assert.deepEqual(errors, [])
  console.log('PASS: delayed message/text/URL, nested markers, toolbar readiness, original artifact reopen, conflicts and login guards; no generation')
} finally { await browser.close() }
