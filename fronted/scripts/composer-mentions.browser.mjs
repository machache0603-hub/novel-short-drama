// Browser plugin unavailable: real Chromium, built UI and isolated local APIs.
// No upstream traffic, uploads, generation or billing calls are allowed.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'
import { verifyReferenceHover } from './reference-menu-hover.checks.mjs'
import { verifyReferenceSearch } from './reference-menu-search.checks.mjs'

const root = fileURLToPath(new URL('../dist', import.meta.url)), id = 'wf_mentions', owner = 99894
const artifacts = process.argv.find(arg => arg.startsWith('--artifacts='))?.slice(12)
const staticOrigin = process.argv.find(arg => arg.startsWith('--static-origin='))?.slice(16)
if (artifacts) mkdirSync(artifacts, { recursive: true })
const image = (assetId, name) => ({ assetId, name, kind: 'img', mime: 'image/png', size: 128 })
const asset = (id, name, size = 128) => ({ id, name, path: name, dir: '', kind: 'img', mime: 'image/png', size, tags: [], updatedAt: '2026-11-10T00:00:00Z', previewVersion: 'v1' })
const library = [asset('lib-a', '资产人物.png'), asset('lib-b', '资产场景.png'), asset('stale', '待选图片.png'), asset('large', '超大图片.png', 40 * 1024 * 1024)]
const node = (id, title, role, x, y, extra = {}) => ({ id, title, role, x, y, io: true, icon: role, model: '', input: '', instructions: '', reads: [], writes: [], ...extra })
let workflow = { id, name: '引用菜单验收', updatedAt: '2026-11-10T00:00:00Z', nodes: [
  node('linked', '连线人物', 'image', 180, 150, { attachments: [image('linked-a', '人物.png')] }),
  node('scene', '画布场景', 'image', 180, 480, { attachments: [image('canvas-b', '场景.png')] }),
  node('empty', '空图片', 'image', 1000, 150),
  node('target', '视频任务', 'video', 600, 200, { model: 'browser:seedance-2.0-fast', video: { mode: 'omni', aspectRatio: '16:9', resolution: '720p', durationSec: 10 }, videoInputOverride: '原提示词' }),
  node('image-target', '图片任务', 'image', 1000, 480, { model: 'image:gpt', image: { prompt: '图片原文', resolution: '1K', aspectRatio: '1:1' }, attachments: [image('result', '已有成图.png')] }),
], edges: [{ from: 'linked', to: 'target' }], groups: [] }
const errors = [], consoleErrors = [], saves = [], checks = [], assetQueries = []
const preview = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="144" viewBox="0 0 256 144"><rect width="256" height="144" fill="#465c68"/><circle cx="190" cy="40" r="18" fill="#efcd85"/><path d="M0 144 78 38 150 144M100 144 180 72 256 144" fill="#879d8d"/></svg>'
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost'), path = url.pathname.replace(/^\/api\/admin\/users\/\d+\/view\//, '/api/')
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ code: 0, data })) }
    if (path === `/api/workflows/${id}` && req.method === 'PUT') {
      const chunks = []; for await (const b of req) chunks.push(b)
      const body = JSON.parse(Buffer.concat(chunks)); saves.push(body); workflow = { ...workflow, ...body }; return json(null)
    }
    if (path.startsWith('/api/')) {
      if (req.method !== 'GET' && !path.endsWith('/media-manifest')) throw Error('Unexpected mutation: ' + path)
      if (path === '/api/users/me') return json({ id: owner, nickname: '验收用户', role: 'user' })
      if (path === '/api/workflows') return json([{ id, name: workflow.name, nodeCount: workflow.nodes.length, updatedAt: workflow.updatedAt }])
      if ([`/api/workflows/${id}`, `/api/workflows/${id}/canvas`].includes(path)) return json({ workflow, historyIndexed: true })
      if (path.endsWith('/video-models')) return json({ list: [{ ref: 'browser:seedance-2.0-fast', name: 'Seedance 2.0 Fast', ready: true, protocol: 'doubao-browser', modes: [{ id: 'omni', name: '全能参考', imageMin: 1, imageMax: 9, durationMax: 15, resolutions: ['720p'], aspectRatios: ['16:9'] }], defaultMode: 'omni' }], protocols: [] })
      if (path.endsWith('/image-models')) return json({ list: [{ ref: 'image:gpt', name: 'GPT Image', ready: true, capabilities: { maxReferences: 14, aspectRatios: ['1:1'], resolutions: ['1K'], qualities: ['high'] } }] })
      if (path.endsWith('/task-defaults')) return json({ revision: 0, items: {} })
      if (path === '/api/wallet') return json({ available: '100', balance: '100', currency: 'CNY' })
      if (path === '/api/assets/tree') return json([])
      if (path === '/api/assets') {
        assetQueries.push(Object.fromEntries(url.searchParams))
        const items = library.filter(item => item.name.includes(url.searchParams.get('q') || ''))
        const offset = Number(url.searchParams.get('after') || 0), limit = Number(url.searchParams.get('limit') || 40)
        return json({ items: items.slice(offset, offset + limit), total: items.length, next: offset + limit < items.length ? String(offset + limit) : '' })
      }
      if (/^\/api\/assets\/[^/]+\/preview/.test(path)) { res.setHeader('Content-Type', 'image/svg+xml'); return res.end(preview) }
      if (path.endsWith('/media-manifest')) return json({ items: [] })
      return json([])
    }
    const file = resolve(root, path === '/' ? 'index.html' : path.slice(1))
    assert.ok(file.startsWith(resolve(root) + sep) && existsSync(file))
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' })[extname(file)] || 'application/octet-stream')
    if (staticOrigin) {
      const response = await fetch(new URL(path, staticOrigin))
      assert.equal(response.status, 200)
      return res.end(Buffer.from(await response.arrayBuffer()))
    }
    res.end(readFileSync(file))
  } catch (error) { errors.push(error.message); res.statusCode = 500; res.end('Fixture error') }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } })
await context.addInitScript(({ id, owner }) => {
  if (location.protocol === 'about:') return
  localStorage.setItem('mojian-theme', 'dark'); localStorage.setItem('mojian-flow-last-wf:user:' + owner, id)
  localStorage.setItem('mojian-flow-viewport-v2:' + id, JSON.stringify({ version: 1, center: { x: 720, y: 420 }, zoom: 1 }))
  Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Fixture cold read', 'SecurityError') } })
}, { id, owner })
const page = await context.newPage(); page.setDefaultTimeout(10000)
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
const editor = () => page.getByRole('textbox', { name: '任务输入内容', exact: true })
const menu = () => page.locator('[data-reference-mention]')
const option = text => menu().getByRole('option', { name: new RegExp(text) })
const picker = () => page.getByRole('dialog', { name: '从资产库选择参考图', exact: true })
async function until(fn) { for (let i = 0; i < 160; i++) { if (await fn()) return; await pause(50) } assert.fail('Timed out') }
async function openEditor(nodeId = 'target') { await page.locator(`[data-node-id="${nodeId}"]`).click(); await editor().waitFor() }
async function mention(text = '@') { await editor().fill(text); await editor().press('End'); await editor().dispatchEvent('input'); await menu().waitFor() }
try {
  await page.goto(base + '/#/storyboard-flow'); await openEditor()
  assert.match(await page.title(), /漫剧造梦场/)
  await mention('前文 @ 后文')
  assert.equal(await page.getByRole('toolbar', { name: '视频操作', exact: true }).count(), 0)
  await editor().evaluate(el => { const range = document.createRange(); range.setStart(el.firstChild, 4); range.collapse(true); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); el.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  await option('从画布选择').click(); await option('画布场景').click()
  assert.match(await editor().innerText(), /前文 .*画布场景.*后文/s)
  assert.equal(await editor().locator('[data-token="{{图片:scene:画布场景}}"]', {}).count(), 1)
  assert.equal(await editor().locator('[contenteditable=false]').count(), 1)
  checks.push('canvas image inserts an atomic chip at the middle caret, preserving surrounding text')
  await mention('@'); await option('从画布选择').click()
  assert.equal(await option('空图片').count(), 0)
  await menu().locator('[data-reference-submenu="canvas"]').getByRole('option', { name: /连线人物/ }).click()
  checks.push('canvas excludes empty images; existing linked image is reused')
  await editor().fill('首行'); await editor().press('End'); await editor().press('Enter'); await page.keyboard.insertText('@')
  await menu().waitFor(); await option('从资产库选择').click()
  await picker().getByTitle('资产人物.png', { exact: true }).click(); await picker().getByRole('button', { name: '插入引用', exact: true }).click()
  await editor().press('Tab')
  await until(() => saves.at(-1)?.nodes.find(n => n.id === 'target')?.videoInputOverride?.startsWith('首行\n{{参考图:lib-a}}'))
  checks.push('asset dialog preserves the insertion boundary at the start of a new paragraph')
  await mention('多选 @'); await option('从资产库选择').click(); await picker().waitFor()
  await picker().getByTitle('资产人物.png', { exact: true }).click()
  await picker().getByTitle('资产场景.png', { exact: true }).click()
  await picker().getByRole('button', { name: '插入引用', exact: true }).click()
  await picker().waitFor({ state: 'detached' })
  assert.match(await editor().innerText(), /多选 .*资产人物.png.*资产场景.png/s)
  assert.equal(await editor().locator('[contenteditable=false]').count(), 2)
  assert.ok(assetQueries.every(query => query.kind === 'img'))
  checks.push('asset picker filters images and inserts multiple chips in selection order')
  await mention('取消 @'); await option('从资产库选择').click(); await picker().getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await editor().innerText(), '取消 @')
  checks.push('cancel keeps the original prompt and caret without adding a reference')
  await mention('键盘取消 @'); await option('从资产库选择').click()
  await page.keyboard.press('Escape'); await picker().waitFor({ state: 'detached' })
  assert.equal(await editor().innerText(), '键盘取消 @')
  assert.equal(await editor().evaluate(el => el === document.activeElement), true)
  checks.push('Escape cancels the asset picker and restores editor focus')
  await mention('@连线'); await editor().press('Enter')
  assert.equal(await editor().locator('[contenteditable=false]').count(), 1)
  assert.match(await editor().innerText(), /连线人物/)
  checks.push('typing a name then Enter still inserts the matching existing reference')
  await mention('等待选择 @'); await option('从资产库选择').click()
  await picker().getByTitle('待选图片.png', { exact: true }).click()
  await editor().evaluate(el => { el.textContent = '更新后的正文'; el.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  await picker().getByRole('button', { name: '插入引用', exact: true }).click()
  assert.equal(await editor().innerText(), '更新后的正文')
  await picker().getByRole('button', { name: '取消', exact: true }).click()
  checks.push('a changed prompt rejects stale picker insertion without changing assets')
  await mention('@'); await option('从资产库选择').click(); await picker().getByTitle('超大图片.png', { exact: true }).dblclick()
  assert.equal(await picker().count(), 1)
  await page.keyboard.press('Escape'); await picker().waitFor({ state: 'detached' })
  assert.equal(await editor().count(), 1)
  checks.push('oversized reference stays rejected without inserting a chip')
  await mention('@'); await editor().press('Enter'); await editor().press('Escape')
  assert.equal(await option('从资产库选择').count(), 1)
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'mentions-dark.png') })
  await editor().press('Escape'); await editor().press('Tab')
  await until(() => saves.length > 0 && saves.at(-1).nodes.find(n => n.id === 'target')?.attachments?.length === 2)
  assert.deepEqual(saves.at(-1).nodes.find(n => n.id === 'target').attachments.map(a => a.assetId), ['lib-a', 'lib-b'])
  assert.equal(saves.at(-1).edges.length, 2)
  assert.deepEqual(saves.at(-1).edges.map(edge => [edge.from, edge.to]), [['linked', 'target'], ['scene', 'target']])
  assert.equal(saves.at(-1).nodes.find(n => n.id === 'scene').attachments[0].assetId, 'canvas-b')
  checks.push('duplicates do not add assets or graph edges; autosave persists references')
  await openEditor('image-target'); await mention('@'); await option('从资产库选择').click()
  await picker().getByTitle('资产人物.png', { exact: true }).dblclick(); await picker().waitFor({ state: 'detached' })
  await editor().press('Tab')
  await until(() => saves.at(-1)?.nodes.find(n => n.id === 'image-target')?.image?.references?.length === 1)
  const savedImage = saves.at(-1).nodes.find(n => n.id === 'image-target')
  assert.equal(savedImage.attachments[0].assetId, 'result')
  assert.match(savedImage.image.prompt, /\{\{参考图:lib-a\}\}/)
  checks.push('image editor uses the same sources; existing image result is never replaced')
  await mention('@'); await option('从资产库选择').click(); await picker().getByTitle('待选图片.png', { exact: true }).click()
  // Simulate an external node switch while a selector callback is outstanding.
  await page.locator('[data-node-id="target"]').evaluate(el => {
    const rect = el.getBoundingClientRect(), init = { bubbles: true, button: 0, clientX: rect.x + 30, clientY: rect.y + 30 }
    el.dispatchEvent(new MouseEvent('mousedown', init))
    window.dispatchEvent(new MouseEvent('mouseup', init))
  })
  await page.getByRole('region', { name: '视频任务编辑器', exact: true }).waitFor()
  await picker().getByRole('button', { name: '插入引用', exact: true }).click()
  await picker().getByRole('button', { name: '取消', exact: true }).click()
  await editor().press('Tab'); await pause(1000)
  assert.ok(saves.at(-1).nodes.every(n => ![...n.attachments ?? [], ...n.image?.references ?? []].some(a => a.assetId === 'stale')))
  checks.push('a callback from the closed editor cannot mutate the newly selected task')
  await openEditor('image-target')
  await page.evaluate(() => document.documentElement.dataset.theme = 'light')
  await mention('@'); if (artifacts) await page.screenshot({ path: resolve(artifacts, 'mentions-light.png') })
  await page.setViewportSize({ width: 390, height: 844 }); await pause(100)
  const box = await menu().boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 391 && box.y >= 0 && box.y + box.height <= 845)
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'mentions-narrow.png') })
  checks.push('keyboard navigation, dark/light and narrow viewport menu fit')
  await verifyReferenceHover({ page, menu, editor, mention, picker, openEditor, until, checks, artifacts, library })
  await verifyReferenceSearch({ page, menu, editor, mention, picker, openEditor, until, checks, artifacts, library, saves, assetQueries })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(base + '/?adminView=99894#/storyboard-flow'); await page.locator('[data-node-id="target"]').waitFor()
  await page.locator('[data-node-id="target"]').click()
  assert.equal(await page.locator('[aria-label="任务输入内容"][contenteditable="true"]').count(), 0)
  assert.equal(await menu().count(), 0)
  checks.push('read-only administrator view has no editable reference menu')
  assert.deepEqual(errors, [])
  assert.deepEqual(consoleErrors, [])
  console.log(JSON.stringify({ checks, realGeneration: 0, errors, consoleErrors }, null, 2))
} catch (error) {
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'failure.png') })
  throw error
} finally { await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve)) }
