// Browser plugin not available. Real built UI with isolated API fixtures; no upstream generation.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'

const root = fileURLToPath(new URL('../dist', import.meta.url)), owner = 99894, id = 'wf_image_selection_fixture'
const artifacts = process.argv.find(v => v.startsWith('--artifacts='))?.slice('--artifacts='.length)
const staticOrigin = process.argv.find(v => v.startsWith('--static-origin='))?.slice('--static-origin='.length)
const staticFiles = new Map()
if (artifacts) mkdirSync(artifacts, { recursive: true })
const attachment = { kind: 'img', assetId: 'fixture-image', name: '测试图片.png', width: 256, height: 256 }
const version = { id: 'v1', attachment, source: 'generated', createdAt: '2026-11-10T00:00:00Z' }
const stale = () => ({ id: 'image-fixture', title: '图片 58', role: 'image', io: true, x: 600, y: 350,
  model: 'route-image:gpt-image-2', input: '', instructions: '', reads: [], writes: [], imageHistory: [version], attachments: [],
  image: { prompt: '原草稿', resolution: '1K', aspectRatio: '1:1', quality: 'high' } })
const definition = () => ({ id, name: '图片版本修复验收', updatedAt: '2026-11-10T00:00:00Z', nodes: [stale()], edges: [], groups: [] })
const corrected = node => ({ ...node, imageHistory: [version], imageCurrentId: version.id, attachments: [attachment] })
const receipt = { imageRepairs: [{ nodeId: 'image-fixture', imageCurrentId: version.id, imageHistory: [version], attachments: [attachment] }] }
let mode = 'receipt', workflow = definition(), releaseSave, holdSave = false
const saves = [], reads = [], errors = [], consoleErrors = [], checks = []
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify({ code: 0, data })) }
    if (path === `/api/workflows/${id}` && req.method === 'PUT') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk)
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      saves.push(data)
      if (holdSave) await new Promise(resolve => { releaseSave = resolve })
      const missing = !data.nodes[0].imageHistory?.some(v => v.id === data.nodes[0].imageCurrentId)
      if ((mode === 'legacy' && missing) || mode === 'conflict') {
        res.statusCode = 400; res.setHeader('Content-Type', 'application/json')
        return res.end(JSON.stringify({ code: 60023, message: '图片任务版本状态异常，请刷新画布；仍失败请联系客服并提供任务编号' }))
      }
      workflow = { ...workflow, ...data, nodes: data.nodes.map(corrected) }
      return json(missing ? receipt : null)
    }
    if (path.startsWith('/api/')) {
      assert.ok(req.method === 'GET' || path.endsWith('/media-manifest'), 'Unexpected mutation: ' + path)
      if (path === '/api/users/me') return json({ id: owner, nickname: '验收用户', role: 'user' })
      if (path === '/api/workflows') return json([{ id, name: workflow.name, nodeCount: 1, updatedAt: workflow.updatedAt }])
      if (path === `/api/workflows/${id}/canvas`) return json({ workflow, historyIndexed: true })
      if (path === `/api/workflows/${id}`) { reads.push(path); return json({ workflow: { ...workflow, nodes: workflow.nodes.map(corrected) }, historyIndexed: true }) }
      if (path.endsWith('/image-models')) return json({ list: [{ ref: 'route-image:gpt-image-2', name: 'GPT Image', ready: true, capabilities: { aspectRatios: ['1:1'], resolutions: ['1K'], qualities: ['high'], defaultResolution: '1K', defaultQuality: 'high', maxReferences: 14 } }] })
      if (path.endsWith('/video-models')) return json({ list: [], protocols: [] })
      if (path.endsWith('/task-defaults')) return json({ revision: 0, items: {} })
      if (path === '/api/wallet') return json({ available: '100', balance: '100', currency: 'CNY' })
      if (path === '/api/assets/media-manifest') return json({ ownerId: owner, assets: [{ id: attachment.assetId, version: 'v1', kind: 'img', mime: 'image/png', size: 68 }] })
      if (/\/assets\/.*\/(preview|raw)$/.test(path)) {
        res.setHeader('Content-Type', 'image/png'); res.setHeader('X-Asset-Version', 'v1')
        return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHz8AAAAASUVORK5CYII=', 'base64'))
      }
      return json([])
    }
    const relative = path === '/' ? 'index.html' : path.slice(1), file = resolve(root, relative)
    assert.ok(file.startsWith(resolve(root) + sep) && existsSync(file))
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' })[extname(file)] || 'application/octet-stream')
    if (staticOrigin) {
      if (!staticFiles.has(relative)) staticFiles.set(relative, (async () => {
        const response = await fetch(`${staticOrigin}/${relative}`, { signal: AbortSignal.timeout(20000) })
        assert.equal(response.status, 200); return Buffer.from(await response.arrayBuffer())
      })())
      res.end(await staticFiles.get(relative))
    }
    else res.end(readFileSync(file))
  } catch (error) { errors.push(error.message); res.statusCode = 500; res.end('Fixture error') }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let context, page
async function until(fn) { for (let i = 0; i < 160; i++) { if (await fn()) return; await pause(50) } assert.fail('Fixture timed out') }
async function open(nextMode) {
  await context?.close(); mode = nextMode; workflow = definition(); saves.length = 0; reads.length = 0
  if (mode === 'conflict') workflow.nodes[0].imageCurrentId = 'unknown-version'
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addInitScript(({ id, owner }) => {
    localStorage.setItem('mojian-theme', 'dark'); localStorage.setItem('mojian-flow-last-wf:user:' + owner, id)
    localStorage.setItem('mojian-flow-viewport-v2:' + id, JSON.stringify({ version: 1, center: { x: 720, y: 420 }, zoom: 1 }))
    Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Fixture cold read', 'SecurityError') } })
  }, { id, owner })
  page = await context.newPage(); page.setDefaultTimeout(staticOrigin ? 30000 : 10000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', message => { if (message.type() === 'error' && !/status of 400/.test(message.text())) consoleErrors.push({ text: message.text(), url: message.location().url }) })
  await page.clock.install(); await page.goto(base + '/#/storyboard-flow')
  await page.locator('[data-node-id="image-fixture"]').waitFor()
  assert.equal(await page.title(), '漫剧造梦场'); assert.ok(page.url().endsWith('#/storyboard-flow'))
  assert.equal(await page.getByRole('dialog').count(), 0)
}
async function edit(value) {
  const editor = page.getByRole('textbox', { name: '任务输入内容', exact: true })
  if (!await editor.isVisible()) await page.locator('[data-node-id="image-fixture"]').click()
  await editor.fill(value)
}
async function tick() { await page.clock.fastForward(4100); await pause(200) }
const badge = () => page.getByRole('button', { name: /^未保存：/ })
try {
  await open('receipt'); const initialReads = reads.length
  await edit('修复关联时保留的新草稿'); await tick(); await until(() => saves.length === 1)
  assert.equal(saves[0].nodes[0].imageCurrentId, undefined)
  assert.equal(reads.length, initialReads); assert.equal(await badge().count(), 0)
  await tick(); assert.equal(saves.length, 1)
  await edit('修复后的后续草稿'); await tick(); await until(() => saves.length === 2)
  assert.equal(saves[1].nodes[0].imageCurrentId, 'v1'); assert.equal(saves[1].nodes[0].image.prompt, '修复后的后续草稿')
  checks.push('new backend receipt updates local selection; no extra read or duplicate save; draft survives')
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'image-selection-repaired-dark.png') })

  await open('legacy'); const beforeRecovery = reads.length
  await edit('旧响应的有界恢复'); await tick(); await until(() => saves.length === 2)
  assert.equal(reads.length, beforeRecovery + 1); assert.equal(saves[1].nodes[0].imageCurrentId, 'v1')
  assert.equal(saves[1].nodes[0].image.prompt, '旧响应的有界恢复'); assert.equal(await badge().count(), 0)
  await tick(); assert.equal(saves.length, 2)
  checks.push('60023 recovery reads once and retries once; original edited prompt remains')

  await open('receipt'); holdSave = true; releaseSave = undefined
  await edit('请求中的草稿'); await tick(); await until(() => !!releaseSave)
  await edit('等待保存期间继续编辑'); holdSave = false; releaseSave(); await pause(200); await tick()
  await until(() => saves.length === 2)
  assert.equal(saves[1].nodes[0].image.prompt, '等待保存期间继续编辑'); assert.equal(saves[1].nodes[0].imageCurrentId, 'v1')
  checks.push('late repair receipt merges only image selection and preserves edits made during request')

  await open('conflict'); const beforeConflict = reads.length
  await edit('未知版本的草稿仍保留'); await tick(); await badge().waitFor()
  const notice = page.getByRole('alert').filter({ hasText: '保存失败' })
  assert.match(await notice.innerText(), /图片 58/); assert.match(await notice.innerText(), /当前页面草稿已保留/)
  assert.equal(saves.length, 1); assert.equal(reads.length, beforeConflict + 1)
  for (let i = 0; i < 4; i++) await tick()
  assert.equal(saves.length, 1)
  await page.getByRole('button', { name: '关闭保存失败提示', exact: true }).click(); await badge().waitFor()
  await edit('修改后的未知版本草稿'); await tick(); await until(() => saves.length === 2)
  assert.equal(await notice.count(), 0); await badge().click(); await notice.waitFor()
  assert.equal(await page.getByRole('textbox', { name: '任务输入内容', exact: true }).innerText(), '修改后的未知版本草稿')
  await page.setViewportSize({ width: 390, height: 844 }); await page.keyboard.press('Control+k'); await page.getByRole('option', { name: '切换到浅色模式', exact: true }).click()
  const bounds = await notice.boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 391)
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'image-selection-conflict-light-mobile.png') })
  checks.push('unknown version stays blocked; visible node hint and retained draft; repeated autosave suppressed; mobile/light visible')
  assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, [])
  console.log(JSON.stringify({ checks, realGeneration: 0, errors, consoleErrors }, null, 2))
} finally {
  releaseSave?.(); await context?.close(); await browser.close(); await new Promise(resolve => server.close(resolve))
}
