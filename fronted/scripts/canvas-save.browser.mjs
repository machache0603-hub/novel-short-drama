// Browser plugin unavailable. Built UI + isolated APIs; never calls generation services.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'

const root = fileURLToPath(new URL('../dist', import.meta.url)), owner = 99893
const id = 'wf_save_fixture', second = 'wf_second_fixture'
const message = '保存失败，图片任务版本状态异常，请刷新画布；仍失败请联系客服'
const definition = (id, name) => ({ id, name, updatedAt: '2026-11-09T00:00:00Z', nodes: [{ id: 'image-fixture', title: '草稿验收', role: 'image', io: true, x: 600, y: 350, model: 'route-image:gpt-image-2', input: '', instructions: '', reads: [], writes: [], image: { prompt: '原草稿', resolution: '1K', aspectRatio: '1:1', quality: 'high' } }], edges: [], groups: [] })
const definitions = new Map([[id, definition(id, '画布甲')], [second, definition(second, '画布乙')]])
let mode = 'invalid', releaseSave, holdSave = false, newCanvases = 0, holdCanvas = '', releaseCanvas
const saves = [], canvasReads = [], errors = [], checks = []
const artifacts = process.argv.find(arg => arg.startsWith('--artifacts='))?.slice('--artifacts='.length)
if (artifacts) mkdirSync(artifacts, { recursive: true })
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost')
    const path = url.pathname.replace(/^\/api\/admin\/users\/\d+\/view\//, '/api/')
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify({ code: 0, data })) }
    const target = /^\/api\/workflows\/([^/]+)(?:\/canvas)?$/.exec(path)?.[1]
    if (target && req.method === 'PUT') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk)
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8')), responseMode = mode
      saves.push({ id: target, data })
      if (holdSave) await new Promise(resolve => { releaseSave = resolve })
      if (responseMode !== 'ok') {
        res.statusCode = responseMode === 'invalid' ? 400 : 503
        res.setHeader('Content-Type', 'application/json')
        return res.end(JSON.stringify({ code: responseMode === 'invalid' ? 60023 : 50001, message: responseMode === 'invalid' ? '图片任务版本状态异常，请刷新画布；仍失败请联系客服并提供任务编号' : '服务暂时不可用' }))
      }
      definitions.set(target, { ...definitions.get(target), ...data }); return json(null)
    }
    if (path === '/api/workflows' && req.method === 'POST') {
      const fresh = definition('wf_new_' + ++newCanvases, '新工作流'); definitions.set(fresh.id, fresh)
      return json({ workflow: fresh, historyIndexed: true })
    }
    if (path.startsWith('/api/')) {
      if (req.method !== 'GET' && !path.endsWith('/media-manifest')) throw Error('Unexpected mutation ' + path)
      if (path === '/api/users/me') return json({ id: owner, nickname: '验收用户', role: 'user' })
      if (path === '/api/workflows') return json([...definitions.values()].map(w => ({ id: w.id, name: w.name, nodeCount: w.nodes.length, updatedAt: w.updatedAt })))
      if (target && definitions.has(target)) {
        if (path.endsWith('/canvas')) {
          canvasReads.push(target)
          if (holdCanvas === target) await new Promise(resolve => { releaseCanvas = resolve })
        }
        return json({ workflow: definitions.get(target), historyIndexed: true })
      }
      if (path === '/api/workflows/image-models') return json({ list: [{ ref: 'route-image:gpt-image-2', name: 'GPT Image', ready: true, capabilities: { aspectRatios: ['1:1'], resolutions: ['1K'], qualities: ['high'], defaultResolution: '1K', defaultQuality: 'high', maxReferences: 14 } }] })
      if (path.endsWith('/video-models')) return json({ list: [], protocols: [] })
      if (path.endsWith('/task-defaults')) return json({ revision: 0, items: {} })
      if (path === '/api/wallet') return json({ available: '100', balance: '100', currency: 'CNY' })
      return json([])
    }
    const relative = path === '/' ? 'index.html' : path.slice(1), file = resolve(root, relative)
    assert.ok(file.startsWith(resolve(root) + sep) && existsSync(file))
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' })[extname(file)] || 'application/octet-stream')
    const origin = process.argv.find(arg => arg.startsWith('--static-origin='))?.split('=')[1]
    if (origin) { const response = await fetch(`${origin}/${relative}`); assert.equal(response.status, 200); res.end(Buffer.from(await response.arrayBuffer())) }
    else res.end(readFileSync(file))
  } catch (error) { errors.push(error.message); res.statusCode = 500; res.end('Fixture error') }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.addInitScript(({ id, owner }) => {
  if (location.protocol === 'about:') return
  localStorage.setItem('mojian-theme', 'dark'); localStorage.setItem('mojian-flow-last-wf:user:' + owner, id)
  localStorage.setItem('mojian-flow-viewport-v2:' + id, JSON.stringify({ version: 1, center: { x: 720, y: 420 }, zoom: 1 }))
  Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Fixture cold read', 'SecurityError') } })
  window.canvasSaveMetrics = { serializations: 0, sawSavingDialog: false }
  const stringify = JSON.stringify
  JSON.stringify = function (value, ...args) {
    if (value && typeof value.name === 'string' && Array.isArray(value.nodes) && Array.isArray(value.edges) && Array.isArray(value.groups)) window.canvasSaveMetrics.serializations++
    return stringify.call(this, value, ...args)
  }
  new MutationObserver(() => {
    if ([...document.querySelectorAll('[role=dialog] h2')].some(el => el.textContent.startsWith('正在保存'))) window.canvasSaveMetrics.sawSavingDialog = true
  }).observe(document, { childList: true, subtree: true, characterData: true })
}, { id, owner })
const page = await context.newPage(); page.setDefaultTimeout(10000)
page.on('pageerror', error => errors.push(error.message))
async function until(fn) { for (let i = 0; i < 160; i++) { if (await fn()) return; await pause(50) } assert.fail('Timed out waiting for fixture state') }
const badge = () => page.getByRole('button', { name: /^未保存：/ })
const notice = () => page.getByRole('alert').filter({ hasText: '保存失败' })
const dialog = () => page.getByRole('dialog', { name: '切换前保存', exact: true })
async function edit(text) {
  const editor = page.getByRole('textbox', { name: '任务输入内容', exact: true })
  if (!await editor.isVisible()) await page.locator('[data-node-id="image-fixture"]').click()
  await editor.fill(text)
}
async function tick() { await page.clock.fastForward(4100); await pause(150) }
async function select(name) {
  await page.getByRole('button', { name: '切换工作流', exact: true }).click()
  if (name === '新建工作流…') {
    await page.getByRole('button', { name: '＋ 新建画布', exact: true }).click()
    await page.getByRole('button', { name: '创建画布', exact: true }).click()
  } else await page.locator('[data-canvas-item]').filter({ hasText: name }).click()
}
async function atCanvas(name) { await until(async () => (await page.getByRole('button', { name: '切换工作流', exact: true }).innerText()).includes(name)) }
async function canvasLocked() { return page.getByRole('button', { name: '切换工作流', exact: true, includeHidden: true }).evaluate(el => !!el.closest('[inert]')) }
function unblockCanvas() { holdCanvas = ''; const release = releaseCanvas; releaseCanvas = undefined; release?.() }
try {
  await page.clock.install(); await page.goto(base + '/#/storyboard-flow')
  await page.locator('[data-node-id="image-fixture"]').waitFor()
  assert.equal(await page.title(), '漫剧造梦场')
  assert.ok(page.url().endsWith('#/storyboard-flow'))
  holdCanvas = second
  const readsBefore = canvasReads.filter(value => value === second).length
  await select('画布乙'); await until(() => !!releaseCanvas); await page.clock.fastForward(300)
  assert.equal(await dialog().count(), 0); assert.equal(await canvasLocked(), true)
  await page.evaluate(() => { location.hash = '/assets' }); await pause(50)
  assert.ok(page.url().endsWith('#/storyboard-flow'))
  assert.equal(canvasReads.filter(value => value === second).length, readsBefore + 1)
  assert.equal(saves.length, 0); assert.equal(await page.evaluate(() => window.canvasSaveMetrics.sawSavingDialog), false)
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'switch-loading-without-save-dialog.png') })
  unblockCanvas(); await atCanvas('画布乙'); await select('画布甲'); await atCanvas('画布甲')
  assert.equal(await page.evaluate(() => window.canvasSaveMetrics.sawSavingDialog), false)
  checks.push('clean switch has no save request or dialog; slow target load stays silent and duplicate navigation is blocked')
  mode = 'ok'; await edit('快速保存的草稿'); await select('画布乙'); await atCanvas('画布乙')
  assert.equal(saves.length, 1); assert.equal(await page.evaluate(() => window.canvasSaveMetrics.sawSavingDialog), false)
  assert.equal(await page.evaluate(() => window.canvasSaveMetrics.serializations), 1)
  checks.push('fast successful save serializes once and switches without mounting a saving dialog')
  await select('画布甲'); await atCanvas('画布甲'); mode = 'invalid'
  await edit('第一份草稿'); await tick(); await notice().waitFor(); await badge().waitFor()
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'save-failure-dark.png') })
  assert.ok((await notice().innerText()).includes(message)); const first = saves.length
  for (let i = 0; i < 10; i++) await tick()
  assert.equal(saves.length, first); assert.equal(await page.evaluate(() => window.canvasSaveMetrics.serializations), first)
  checks.push('60023 same references suppress ten autosave ticks without additional serialization')
  await page.getByRole('button', { name: '关闭保存失败提示', exact: true }).click()
  await badge().waitFor(); await edit('第二份草稿'); await tick()
  assert.equal(saves.length, first + 1); assert.equal(await notice().count(), 0)
  assert.equal(saves.at(-1).data.nodes[0].image.prompt, '第二份草稿'); checks.push('new edit submits; dismissed notice does not reopen; badge remains')
  await badge().click(); await notice().waitFor()
  await page.getByRole('button', { name: '重试保存', exact: true }).click()
  await until(() => saves.length === first + 2); checks.push('badge reveals reason and manual retry uses save queue')
  mode = 'ok'; await until(async () => !await page.getByRole('button', { name: '保存中…', exact: true }).count())
  await page.getByRole('button', { name: '重试保存', exact: true }).click(); await badge().waitFor({ state: 'detached' })
  assert.equal(await notice().count(), 0); checks.push('success clears badge and notice')
  mode = 'invalid'; await edit('切换失败草稿'); await tick(); await badge().waitFor()
  await select('画布乙'); await dialog().getByRole('button', { name: '重试保存', exact: true }).waitFor()
  assert.match(await page.getByRole('button', { name: '切换工作流', exact: true }).innerText(), /画布甲/)
  await dialog().getByRole('button', { name: '放弃修改并切换', exact: true }).click()
  const confirmation = page.getByRole('dialog', { name: '确认放弃修改', exact: true }); await confirmation.waitFor()
  await confirmation.getByRole('button', { name: '返回', exact: true }).click()
  mode = 'ok'; await dialog().getByRole('button', { name: '重试保存', exact: true }).click()
  await until(async () => (await page.getByRole('button', { name: '切换工作流', exact: true }).innerText()).includes('画布乙'))
  assert.equal(definitions.get(id).nodes[0].image.prompt, '切换失败草稿'); assert.equal(await badge().count(), 0)
  checks.push('switch fails in place; second confirmation can cancel; retry saves then switches')
  mode = 'invalid'; await edit('放弃的草稿'); await tick(); await badge().waitFor()
  await select('画布甲'); await dialog().getByRole('button', { name: '放弃修改并切换', exact: true }).click()
  await confirmation.getByRole('button', { name: '确认放弃并切换', exact: true }).click()
  await until(async () => (await page.getByRole('button', { name: '切换工作流', exact: true }).innerText()).includes('画布甲'))
  assert.equal(definitions.get(second).nodes[0].image.prompt, '原草稿'); assert.equal(await badge().count(), 0)
  checks.push('explicit second confirmation discards only unsaved edits')
  mode = 'network'; await edit('网络错误草稿'); await tick(); const ordinary = saves.length; await tick(); await tick()
  assert.ok(saves.length >= ordinary + 2); checks.push('ordinary errors keep automatic retries')
  mode = 'invalid'; await select('新建工作流…'); await dialog().getByRole('button', { name: '重试保存', exact: true }).waitFor()
  assert.equal(newCanvases, 0); await dialog().getByRole('button', { name: '留在当前画布', exact: true }).click()
  checks.push('failed save blocks creation before POST')
  await page.evaluate(() => { location.hash = '/assets' }); await dialog().waitFor()
  assert.ok(page.url().endsWith('#/storyboard-flow')); await dialog().getByRole('button', { name: '留在当前画布', exact: true }).click()
  assert.equal(await page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); dispatchEvent(event); return event.defaultPrevented }), true)
  checks.push('hash navigation blocked; native unload warns with draft intact')
  await badge().click(); await page.setViewportSize({ width: 390, height: 844 })
  await page.keyboard.press('Control+k'); await page.getByRole('option', { name: '切换到浅色模式', exact: true }).click()
  const bounds = await notice().boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 391)
  assert.ok(await badge().isVisible()); checks.push('light/mobile notice and badge remain visible')
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'save-failure-light-mobile.png') })
  await select('画布乙'); await dialog().getByRole('button', { name: '重试保存', exact: true }).waitFor()
  const modalBounds = await dialog().boundingBox(); assert.ok(modalBounds.x >= 0 && modalBounds.x + modalBounds.width <= 391)
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'save-switch-light-mobile.png') })
  await dialog().getByRole('button', { name: '留在当前画布', exact: true }).click()
  mode = 'ok'; await page.getByRole('button', { name: '重试保存', exact: true }).click(); await badge().waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1440, height: 900 })
  holdSave = true; mode = 'invalid'; await edit('延迟保存草稿'); await tick(); await until(() => !!releaseSave)
  await select('画布乙'); assert.equal(await canvasLocked(), true)
  await page.clock.fastForward(250)
  await dialog().getByRole('heading', { name: '正在保存修改…', exact: true }).waitFor()
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'slow-save-dialog.png') })
  assert.match(await page.getByRole('button', { name: '切换工作流', exact: true, includeHidden: true }).innerText(), /画布甲/)
  holdSave = false; releaseSave(); await dialog().getByRole('button', { name: '留在当前画布', exact: true }).waitFor()
  assert.equal(saves.at(-1).id, id); checks.push('switch waits for in-flight save; late failure leaves old canvas active')
  await dialog().getByRole('button', { name: '留在当前画布', exact: true }).click()
  mode = 'ok'; await badge().click(); await page.getByRole('button', { name: '重试保存', exact: true }).click(); await badge().waitFor({ state: 'detached' })
  holdSave = true; releaseSave = undefined; holdCanvas = second
  await edit('慢保存后切换'); await select('画布乙'); await until(() => !!releaseSave); await page.clock.fastForward(250)
  await dialog().getByRole('heading', { name: '正在保存修改…', exact: true }).waitFor()
  holdSave = false; releaseSave(); await until(() => !!releaseCanvas)
  await dialog().waitFor({ state: 'detached' }); assert.equal(await canvasLocked(), true)
  await page.clock.fastForward(300); assert.equal(await dialog().count(), 0)
  unblockCanvas(); await atCanvas('画布乙')
  checks.push('slow real save shows feedback; feedback disappears during target loading while navigation stays locked')
  assert.equal(await page.evaluate(() => window.canvasSaveMetrics.serializations), saves.length)
  checks.push('each actual PUT serializes the full canvas exactly once across retries and switches')
  await select('画布甲'); await atCanvas('画布甲')
  await page.evaluate(() => { location.hash = '/assets' }); await until(() => page.url().endsWith('#/assets'))
  checks.push('successful save allows SPA departure')
  await page.goto(base + '/?adminView=99893#/storyboard-flow'); await page.locator('[data-node-id="image-fixture"]').waitFor()
  const beforeView = saves.length; await tick(); assert.equal(saves.length, beforeView); assert.equal(await badge().count(), 0)
  checks.push('read-only admin view neither saves nor shows badge')
  definitions.get(id).previewKind = 'task-states-v1'
  definitions.get(id).groups = [{ id: 'preview_group_empty', name: '空状态', nodeIds: ['image-fixture'] }]
  await page.goto(base + '/#/storyboard-flow'); await page.getByRole('banner', { name: '任务块样式测试', exact: true }).waitFor()
  await tick(); assert.equal(saves.length, beforeView); assert.equal(await badge().count(), 0)
  checks.push('example canvas neither saves nor shows badge')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ checks, saves: saves.length, realGeneration: 0, errors }, null, 2))
} finally {
  releaseSave?.(); unblockCanvas(); await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve))
}
