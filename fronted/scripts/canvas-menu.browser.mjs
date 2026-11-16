// Browser plugin unavailable. Built UI, local fixtures only; no real generation or deletion.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'

const root = fileURLToPath(new URL('../dist', import.meta.url)), owner = 99896
const artifacts = process.argv.find(arg => arg.startsWith('--artifacts='))?.slice(12)
if (artifacts) mkdirSync(artifacts, { recursive: true })
const definition = (id, name) => ({ id, name, updatedAt: '2026-11-10T00:00:00Z', nodes: [{ id: 'image-fixture', title: '草稿验收', role: 'image', io: true, x: 600, y: 350, model: 'route-image:gpt-image-2', input: '', instructions: '', reads: [], writes: [], image: { prompt: '原草稿', resolution: '1K', aspectRatio: '1:1', quality: 'high' } }], edges: [], groups: [] })
const definitions = new Map(Array.from({ length: 100 }, (_, i) => { const w = definition(`wf_${i}`, `画布 ${String(i).padStart(3, '0')}`); return [w.id, w] }))
const deleted = new Map(), errors = [], checks = [], requests = []
let saveFailure = false, createCount = 0, blockTrash = ''
const summary = w => ({ id: w.id, name: w.name, nodeCount: w.nodes.length, updatedAt: w.updatedAt })
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify({ code: 0, data })) }
    const fail = (code, message) => { res.statusCode = code === 60046 ? 409 : 400; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ code, message })) }
    if (path.startsWith('/api/')) {
      requests.push({ method: req.method, path })
      if (path === '/api/workflows' && req.method === 'POST') {
        const chunks = []; for await (const chunk of req) chunks.push(chunk)
        const data = JSON.parse(Buffer.concat(chunks)), fresh = definition(`wf_created_${++createCount}`, data.name)
        definitions.set(fresh.id, fresh); return json({ workflow: fresh, historyIndexed: true })
      }
      const action = /^\/api\/workflows\/([^/]+)\/(trash|restore)$/.exec(path)
      if (action && req.method === 'POST') {
        if (action[2] === 'trash') {
          if (action[1] === blockTrash) return fail(60046, '此画布有豆包任务未完成、已暂停或待核对，暂不能删除；请等待完成或处理原任务后再试')
          const value = definitions.get(action[1]); assert.ok(value); deleted.set(value.id, value); definitions.delete(value.id); return json(null)
        }
        const value = deleted.get(action[1]); assert.ok(value); definitions.set(value.id, value); deleted.delete(value.id); return json(summary(value))
      }
      const target = /^\/api\/workflows\/([^/]+)(?:\/canvas)?$/.exec(path)?.[1]
      if (target && req.method === 'PUT') {
        const chunks = []; for await (const chunk of req) chunks.push(chunk)
        const data = JSON.parse(Buffer.concat(chunks)); assert.ok(definitions.has(target), 'save resurrected a deleted canvas')
        if (saveFailure) return fail(60023, '图片任务版本状态异常，请刷新画布；仍失败请联系客服并提供任务编号')
        definitions.set(target, { ...definitions.get(target), ...data }); return json(null)
      }
      if (req.method !== 'GET' && !path.endsWith('/media-manifest')) throw Error('Unexpected mutation ' + path)
      if (path === '/api/users/me') return json({ id: owner, nickname: '菜单验收', role: 'user' })
      if (path === '/api/workflows/trash') return json([...deleted.values()].map(w => ({ ...summary(w), trashedAt: '2026-11-10T00:00:00Z' })))
      if (path === '/api/workflows') return json([...definitions.values()].map(summary))
      if (target && definitions.has(target)) return json({ workflow: definitions.get(target), historyIndexed: true })
      if (path.endsWith('/image-models')) return json({ list: [] })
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
const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })
await context.addInitScript(({ owner }) => {
  if (location.protocol === 'about:') return
  if (!localStorage.getItem('mojian-theme')) localStorage.setItem('mojian-theme', 'dark')
  if (!localStorage.getItem('menu-fixture-started')) { localStorage.setItem('mojian-flow-last-wf:user:' + owner, 'wf_0'); localStorage.setItem('menu-fixture-started', '1') }
  Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Fixture', 'SecurityError') } })
}, { owner })
const page = await context.newPage(); page.setDefaultTimeout(10000)
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => { if (message.type() === 'error' && !/Service Worker registration blocked by Playwright|status of (400|409)/.test(message.text())) errors.push(message.text()) })
async function until(fn) { for (let i = 0; i < 160; i++) { if (await fn()) return; await pause(50) } assert.fail('Timed out waiting for fixture state') }
const trigger = () => page.getByRole('button', { name: '切换工作流', exact: true })
const menu = () => page.getByRole('dialog', { name: '画布菜单', exact: true })
async function open() { if (!await menu().count()) await trigger().click(); await page.getByRole('searchbox', { name: '搜索画布', exact: true }).waitFor() }
async function remove(name) { await open(); await page.getByRole('searchbox', { name: '搜索画布', exact: true }).fill(name); await page.getByRole('button', { name: `删除画布「${name}」`, exact: true }).click(); await page.getByRole('button', { name: '移入回收站', exact: true }).click() }
async function screenshot(name) { if (artifacts) await page.screenshot({ path: resolve(artifacts, name + '.png'), animations: 'disabled' }) }
try {
  await page.goto(base + '/#/storyboard-flow'); await page.locator('[data-node-id="image-fixture"]').waitFor()
  assert.equal(await page.title(), '漫剧造梦场'); await open()
  await until(async () => await page.locator('[data-canvas-item]').count() === 100)
  await menu().evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  const create = page.getByRole('button', { name: '＋ 新建画布', exact: true }), before = await create.boundingBox()
  await page.getByLabel('画布列表', { exact: true }).evaluate(el => { el.scrollTop = el.scrollHeight })
  assert.deepEqual(await create.boundingBox(), before)
  assert.ok(await page.getByRole('button', { name: '回收站', exact: true }).isVisible())
  await page.getByRole('searchbox', { name: '搜索画布', exact: true }).fill('画布 099')
  assert.equal(await page.locator('[data-canvas-item]').count(), 1)
  await page.getByRole('searchbox', { name: '搜索画布', exact: true }).fill('不存在'); assert.ok(await page.getByText('没有匹配的画布', { exact: true }).isVisible())
  await page.getByRole('searchbox', { name: '搜索画布', exact: true }).fill(''); await screenshot('menu-dark-desktop')
  checks.push('100 canvases: fixed create/search/recycle controls, scrollable rows and name search')
  await create.click(); await page.getByRole('textbox', { name: '画布名称', exact: true }).fill('新建验收画布')
  await page.getByRole('button', { name: '创建画布', exact: true }).click(); await until(async () => (await trigger().innerText()).includes('新建验收画布'))
  assert.equal(createCount, 1); checks.push('named creation opens exactly one new canvas')
  await page.locator('[data-node-id="image-fixture"]').click(); await page.getByRole('textbox', { name: '任务输入内容', exact: true }).fill('保留当前草稿')
  saveFailure = true
  blockTrash = 'wf_1'; await remove('画布 001'); await page.getByText(/此画布有豆包任务未完成/).waitFor()
  assert.ok(definitions.has('wf_1')); assert.match(await trigger().innerText(), /新建验收画布/)
  assert.equal(await page.getByRole('dialog', { name: '切换前保存', exact: true }).count(), 0)
  assert.equal(await page.getByRole('textbox', { name: '任务输入内容', exact: true }).innerText(), '保留当前草稿')
  saveFailure = false
  blockTrash = ''; checks.push('server rejects unfinished jobs; failed delete keeps the entry and current canvas')
  await open(); await page.getByRole('button', { name: '删除画布「新建验收画布」', exact: true }).click()
  await page.getByRole('button', { name: '取消', exact: true }).click(); assert.ok(definitions.has('wf_created_1'))
  await remove('新建验收画布'); await until(() => deleted.has('wf_created_1')); await until(async () => (await trigger().innerText()).includes('画布 000'))
  await open(); await page.getByRole('button', { name: '回收站', exact: true }).click(); await page.getByRole('button', { name: '恢复画布「新建验收画布」', exact: true }).click()
  await until(() => !deleted.has('wf_created_1')); assert.equal(definitions.get('wf_created_1').nodes[0].image.prompt, '保留当前草稿')
  await page.getByRole('button', { name: '关闭画布对话框', exact: true }).click()
  checks.push('cancel leaves canvas untouched; delete current switches; restore preserves the original ID and content')
  saveFailure = true
  await page.locator('[data-node-id="image-fixture"]').click(); await page.getByRole('textbox', { name: '任务输入内容', exact: true }).fill('未保存草稿')
  const deletes = requests.filter(r => r.path.endsWith('/trash') && r.method === 'POST').length
  await remove('画布 000')
  const guard = page.getByRole('dialog', { name: '切换前保存', exact: true })
  await guard.getByRole('button', { name: '重试保存', exact: true }).waitFor()
  assert.equal(requests.filter(r => r.path.endsWith('/trash') && r.method === 'POST').length, deletes)
  assert.ok(definitions.has('wf_0'))
  await screenshot('delete-save-blocked')
  saveFailure = false; await guard.getByRole('button', { name: '重试保存', exact: true }).click()
  await until(() => deleted.has('wf_0')); assert.equal(deleted.get('wf_0').nodes[0].image.prompt, '未保存草稿')
  await until(async () => (await trigger().innerText()).includes('画布 001'))
  checks.push('failed save blocks deleting current canvas; retry saves draft before moving it to trash')
  await page.keyboard.press('Control+k'); await page.getByRole('option', { name: '切换到浅色模式', exact: true }).click(); await page.setViewportSize({ width: 390, height: 844 }); await open()
  const bounds = await menu().boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 391)
  await screenshot('menu-light-mobile')
  await page.getByRole('button', { name: '回收站', exact: true }).click(); await page.getByRole('button', { name: '恢复画布「画布 000」', exact: true }).waitFor(); await screenshot('recycle-light-mobile')
  await page.getByRole('button', { name: '关闭画布对话框', exact: true }).click()
  checks.push('light theme and narrow viewport keep menu/dialog inside screen')
  for (const [id, value] of definitions) if (id !== 'wf_1') { definitions.delete(id); deleted.set(id, value) }
  await page.reload(); await page.locator('[data-node-id="image-fixture"]').waitFor(); await remove('画布 001')
  await until(async () => (await trigger().innerText()).includes('我的画布'))
  assert.equal(definitions.size, 0); await page.reload(); await trigger().waitFor(); await open()
  await page.getByRole('button', { name: '回收站', exact: true }).click(); await page.getByRole('searchbox', { name: '搜索回收站', exact: true }).fill('画布 000')
  await page.getByRole('button', { name: '恢复画布「画布 000」', exact: true }).click(); await until(() => definitions.has('wf_0'))
  await page.getByRole('button', { name: '关闭画布对话框', exact: true }).click(); await open(); await page.locator('[data-canvas-item]').filter({ hasText: '画布 000' }).click()
  await page.locator('[data-node-id="image-fixture"]').waitFor(); assert.equal(definitions.get('wf_0').nodes[0].image.prompt, '未保存草稿')
  checks.push('last deletion opens empty entry; refresh retains recycle access; restoring reopens the original saved draft')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ checks, errors, realGeneration: 0, realDeletion: 0 }, null, 2))
} catch (error) { await screenshot('failure'); console.log(JSON.stringify(await menu().evaluateAll(items => items.map(el => ({ bounds: el.getBoundingClientRect().toJSON(), root: el.parentElement.getBoundingClientRect().toJSON(), html: el.innerText }))))); throw error }
finally { await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve)) }
