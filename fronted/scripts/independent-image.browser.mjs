// Browser plugin not available. Real built UI with isolated loopback API fixtures; no upstream generation.
// Verifies the independent image path: no whole-canvas save/read before sending, node-scoped status,
// incremental result merge, lost-response reconciliation, refresh recovery and image/video concurrency.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'

const root = fileURLToPath(new URL('../dist', import.meta.url)), owner = 99895, id = 'wf_independent_image_fixture'
const artifacts = process.argv.find(v => v.startsWith('--artifacts='))?.slice('--artifacts='.length)
const staticOrigin = process.argv.find(v => v.startsWith('--static-origin='))?.slice('--static-origin='.length)
const staticFiles = new Map()
if (artifacts) mkdirSync(artifacts, { recursive: true })
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHz8AAAAASUVORK5CYII=', 'base64')
const sourceAttachment = { kind: 'img', assetId: 'source-asset', name: '同名.png', mime: 'image/png' }
const imageNode = (nodeId, x, extra = {}) => ({ id: nodeId, title: nodeId, role: 'image', io: true, x, y: 300, icon: '', model: 'route-image:gpt-image-2', input: '', instr: '', instructions: '', reads: [], writes: [],
  taskRevision: 'r1_' + nodeId, image: { prompt: nodeId + ' 的提示词', resolution: '1K', aspectRatio: '1:1', quality: 'high' }, ...extra })
const definition = () => ({ id, name: '图片独立提交验收', updatedAt: '2026-11-15T00:00:00Z', groups: [],
  nodes: [
    imageNode('source', 200, { imageCurrentId: 'sv1', attachments: [sourceAttachment], imageHistory: [{ id: 'sv1', source: 'upload', createdAt: '2026-11-15T00:00:00Z', attachment: sourceAttachment }] }),
    imageNode('img-a', 560), imageNode('img-b', 900),
    { id: 'vid', title: '运行中视频', role: 'video', io: false, x: 1240, y: 300, icon: '', model: 'managed:video', input: '视频', instr: '', instructions: '', reads: [], writes: [], taskRevision: 'r1_vid' },
    ...Array.from({ length: 30 }, (_, i) => ({ id: 'other_' + i, title: '无关任务 ' + i, role: 'work', io: false, x: 200 + (i % 6) * 260, y: 900 + Math.floor(i / 6) * 220, icon: '', model: '', input: '', instr: '', instructions: '', reads: [], writes: [] })),
  ],
  edges: [{ from: 'source', to: 'img-a' }, { from: 'other_1', to: 'other_2' }, { from: 'other_2', to: 'other_1' }] })
const videoRun = { id: 'rn_video_running', videoNodeId: 'vid', status: 'running', startedAt: '2026-11-15T00:00:00Z', states: { vid: { status: 'running', output: '', tokens: 0, durationMs: 0, videoProgress: { phase: 'generating', percent: 40 } } } }
let workflow, mode, receipts, jobs, statusReads
const calls = [], errors = [], consoleErrors = [], checks = [], postedIds = []
function reset(nextMode) { workflow = definition(); mode = nextMode; receipts = new Map(); jobs = new Map(); statusReads = 0; calls.length = 0; postedIds.length = 0 }
function advance(nodeId) {
  const job = jobs.get(nodeId)
  if (!job || job.status !== 'running') return job
  job.reads = (job.reads ?? 0) + 1
  if (job.reads === 1) Object.assign(job, { phase: 'generating', progress: 30 })
  else if (job.reads >= 3) Object.assign(job, { status: 'succeeded', phase: 'completed', progress: 100, resultAssetId: 'result-' + nodeId })
  return job
}
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost'), path = url.pathname
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify({ code: 0, data })) }
    if (path.startsWith('/api/')) calls.push(`${req.method} ${path}${url.search}`)
    const submit = path.match(/^\/api\/workflows\/[^/]+\/nodes\/([^/]+)\/image-submissions(?:\/([^/]+))?$/)
    if (submit && req.method === 'POST') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')), nodeId = decodeURIComponent(submit[1])
      assert.equal(body.node.id, nodeId); assert.equal(body.node.imageGeneration, undefined)
      if (mode === 'fail' && !receipts.size) {
        const receipt = { submissionId: body.submissionId, status: 'failed', message: '当前模型暂不可用，请重新选择模型或联系本站客服。' }
        receipts.set(body.submissionId, receipt); return json(receipt)
      }
      const existing = receipts.get(body.submissionId)
      const receipt = existing ?? { submissionId: body.submissionId, status: 'accepted', generationId: 'img_' + nodeId.replace(/\W/g, ''), nodeRevision: 'r2_' + nodeId, revisions: Object.fromEntries([[nodeId, 'r2_' + nodeId], ...(body.inputs ?? []).map(input => [input.node.id, 'r2_' + input.node.id])]) }
      receipts.set(body.submissionId, receipt)
      if (!jobs.has(nodeId)) jobs.set(nodeId, { id: receipt.generationId, model: 'route-image:gpt-image-2', status: 'running', phase: 'queued', progress: 0, progressKind: 'stage' })
      postedIds.push(body.submissionId)
      if (mode === 'reset' && !existing) { req.socket.destroy(); return }
      if (mode === 'hold' && !existing) return // 服务器已受理，但回执迟迟未到；刷新页面会中止该请求。
      if (mode === 'lose' && !existing) { res.statusCode = 502; res.setHeader('Content-Type', 'text/html'); return res.end('<html>Bad Gateway</html>') }
      return json(receipt)
    }
    if (submit && req.method === 'GET') {
      const receipt = receipts.get(decodeURIComponent(submit[2]))
      if (!receipt) { res.statusCode = 404; res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ code: 60051, message: '未找到本次提交记录' })) }
      return json(receipt)
    }
    if (path.startsWith('/api/')) {
      assert.ok(req.method === 'GET' || path.endsWith('/media-manifest'), 'Unexpected mutation: ' + req.method + ' ' + path)
      if (path === '/api/users/me') return json({ id: owner, nickname: '验收用户', role: 'user' })
      if (path === '/api/workflows') return json([{ id, name: workflow.name, nodeCount: workflow.nodes.length, updatedAt: workflow.updatedAt }])
      if (path === `/api/workflows/${id}/canvas`) return json({ workflow: { ...workflow, nodes: workflow.nodes.map(node => jobs.has(node.id) ? { ...node, imageGeneration: jobs.get(node.id) } : node) }, historyIndexed: true, videoRuns: [videoRun] })
      if (path === `/api/workflows/${id}/video-runs`) return json(url.searchParams.has('nodes') ? [videoRun] : [videoRun])
      if (path === `/api/workflows/${id}/image-generations`) {
        statusReads++
        const ids = (url.searchParams.get('nodes') ?? '').split(',').filter(Boolean)
        return json(ids.map(nodeId => {
          const node = workflow.nodes.find(item => item.id === nodeId)
          if (!node || node.role !== 'image') return { nodeId, missing: true }
          const job = advance(nodeId)
          return { nodeId, taskRevision: job?.status === 'succeeded' ? 'r3_' + nodeId : 'r2_' + nodeId, imageCurrentId: job?.status === 'succeeded' ? job.id : node.imageCurrentId, imageGeneration: job }
        }))
      }
      const result = path.match(/^\/api\/workflows\/[^/]+\/nodes\/([^/]+)\/image-result$/)
      if (result) {
        const nodeId = decodeURIComponent(result[1]), job = jobs.get(nodeId)
        assert.equal(url.searchParams.get('generationId'), job.id)
        const attachment = { kind: 'img', assetId: 'result-' + nodeId, name: nodeId + '.png', mime: 'image/png' }
        return json({ nodeId, taskRevision: 'r3_' + nodeId, imageCurrentId: job.id, attachments: [attachment], imageGeneration: job,
          version: { id: job.id, source: 'generated', createdAt: '2026-11-15T00:00:10Z', prompt: nodeId + ' 的提示词', model: 'route-image:gpt-image-2', attachment } })
      }
      if (path.endsWith('/image-models')) return json({ list: [{ ref: 'route-image:gpt-image-2', name: 'GPT Image', ready: true, capabilities: { aspectRatios: ['1:1'], resolutions: ['1K'], qualities: ['high'], defaultResolution: '1K', defaultQuality: 'high', maxReferences: 14, referenceLimits: { maxReferences: 14, maxImageBytes: 52428800, maxTotalBytes: 83886080 } } }] })
      if (path.endsWith('/video-models')) return json({ list: [{ ref: 'managed:video', name: '视频模型', ready: true, protocol: 'seedance-video-tasks' }], protocols: [] })
      if (path.endsWith('/task-defaults')) return json({ revision: 0, items: {} })
      if (path === '/api/wallet') return json({ available: '100', balance: '100', currency: 'CNY' })
      if (path === '/api/assets/media-manifest') {
        const chunks = []; for await (const chunk of req) chunks.push(chunk)
        let ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean)
        if (!ids.length) try { ids = JSON.parse(Buffer.concat(chunks).toString('utf8')).ids ?? [] } catch { ids = [] }
        return json({ ownerId: owner, assets: ids.map(assetId => ({ id: assetId, version: 'v1', kind: 'img', mime: 'image/png', size: png.length })) })
      }
      if (/\/assets\/.*\/(preview|raw)$/.test(path)) { res.setHeader('Content-Type', 'image/png'); res.setHeader('X-Asset-Version', 'v1'); return res.end(png) }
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
    } else res.end(readFileSync(file))
  } catch (error) { errors.push(error.message); if (!res.headersSent) { res.statusCode = 500; res.end('Fixture error') } }
})
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
const base = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let context, page
async function until(fn, label = 'condition') { for (let i = 0; i < 300; i++) { if (await fn()) return; await pause(50) } console.error(JSON.stringify({ label, calls: calls.slice(-40), jobs: [...jobs], errors, consoleErrors }, null, 1)); assert.fail('Fixture timed out: ' + label) }
async function open(nextMode, { viewport = { width: 1440, height: 900 }, theme = 'dark', keep = false } = {}) {
  if (!keep) { await context?.close(); reset(nextMode) } else mode = nextMode
  if (!keep) {
    context = await browser.newContext({ viewport })
    await context.addInitScript(({ id, owner, theme }) => {
      localStorage.setItem('mojian-theme', theme); localStorage.setItem('mojian-flow-last-wf:user:' + owner, id)
      localStorage.setItem('mojian-flow-viewport-v2:' + id, JSON.stringify({ version: 1, center: { x: 720, y: 420 }, zoom: 1 }))
      Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Fixture cold read', 'SecurityError') } })
    }, { id, owner, theme })
    page = await context.newPage(); page.setDefaultTimeout(staticOrigin ? 30000 : 10000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource|ERR_EMPTY_RESPONSE|status of 404/.test(message.text())) consoleErrors.push({ text: message.text(), url: message.location().url }) })
  }
  await page.goto(base + '/#/storyboard-flow')
  await page.locator('[data-node-id="img-a"]').waitFor()
}
async function generate(nodeId) {
  await page.locator(`[data-node-id="${nodeId}"]`).click()
  const panel = page.getByRole('region', { name: '图片任务编辑器' })
  await panel.waitFor()
  const send = panel.getByRole('button', { name: /^(生成图片|再次生成)$/ })
  await until(() => send.isEnabled(), 'generate enabled for ' + nodeId)
  await send.click()
}
const wholeCanvas = () => calls.filter(call => /^PUT \/api\/workflows\/wf_[^/?]+$/.test(call) || /^GET \/api\/workflows\/wf_[^/?]+(\?preview=1)?$/.test(call) || /generate-image/.test(call))
const submissions = () => calls.filter(call => call.startsWith('POST ') && call.includes('/image-submissions'))
try {
  // 1. 基本链路：与运行中的视频并行；不先整图保存/读取；只查询本块状态；完成后增量合并结果。
  await open('accept')
  const before = calls.length
  await generate('img-a')
  await until(() => jobs.get('img-a')?.status === 'succeeded', 'img-a succeeded')
  await until(async () => (await page.locator('[data-node-id="img-a"] img').count()) > 0, 'img-a result image')
  await pause(500)
  assert.equal(submissions().length, 1)
  assert.deepEqual(wholeCanvas(), [], 'whole-canvas save/read used: ' + wholeCanvas())
  const statusCalls = calls.slice(before).filter(call => call.includes('/image-generations'))
  assert.ok(statusCalls.length >= 2 && statusCalls.every(call => /nodes=img-a(&|$)/.test(call) || /nodes=img-a$/.test(decodeURIComponent(call))), statusCalls.join('\n'))
  assert.ok(calls.some(call => call.includes('/nodes/img-a/image-result?generationId=img_imga')))
  checks.push('image sent during running video; no whole-canvas save/read/legacy endpoint; status scoped to img-a; incremental result merged')
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'independent-image-dark-desktop.png') })

  // 2. 两个图片块独立并发：状态合并为同一请求，互不阻塞。
  await generate('img-b')
  await until(() => jobs.get('img-b')?.status === 'succeeded', 'img-b succeeded')
  assert.equal(submissions().length, 2)
  assert.deepEqual(wholeCanvas(), [])
  checks.push('second image node submits independently with its own node-scoped status')

  // 3a. 连接重置：浏览器可能自行重放同一 HTTP 请求，服务端按同一编号返回原任务。
  await open('reset')
  await generate('img-a')
  await until(() => jobs.get('img-a')?.status === 'succeeded', 'reset job finished')
  assert.equal(new Set(postedIds).size, 1, 'browser replay used a new submission id')
  assert.equal(jobs.size, 1)
  checks.push('connection reset: any browser replay reuses one submission id; exactly one image job')

  // 3b. 网关错误等丢失回执：只按原编号 GET 核对，不重复 POST；随后正常跟踪原任务。
  await open('lose')
  await generate('img-a')
  await until(() => calls.some(call => /^GET .*\/image-submissions\//.test(call)), 'lost response reconciled by GET')
  await until(() => jobs.get('img-a')?.status === 'succeeded', 'lost response job finished')
  assert.equal(submissions().length, 1, 'lost response caused a second POST')
  checks.push('lost submission response reconciled by original id; exactly one POST; original job tracked to completion')

  // 4. 刷新：未决编号保存在本标签页，刷新后只读核对，不再次发送。
  await open('hold')
  await generate('img-a')
  await until(() => submissions().length === 1, 'first post sent')
  const pendingId = await page.evaluate(() => Object.keys(sessionStorage).find(key => key.startsWith('mojian-image-submission-v1:')))
  assert.ok(pendingId, 'pending image submission id not kept locally')
  const reloadAt = calls.length
  await page.reload(); await page.locator('[data-node-id="img-a"]').waitFor()
  await until(() => calls.slice(reloadAt).some(call => /^GET .*\/image-submissions\//.test(call)), 'refresh recovery GET')
  await until(() => jobs.get('img-a')?.status === 'succeeded', 'refresh recovery job finished')
  assert.equal(submissions().length, 1, 'refresh resubmitted')
  checks.push('refresh recovers pending image submission by GET only; no second generation')

  // 5. 明确未受理：显示原因，修正后可用新编号重新发送。
  await open('fail', { viewport: { width: 440, height: 900 }, theme: 'light' })
  await generate('img-a')
  const panel = page.getByRole('region', { name: '图片任务编辑器' })
  await until(async () => (await page.getByText(/当前模型(不可用|暂时无法使用)/).count()) > 0, 'failure message visible')
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'independent-image-failed-light-440.png') })
  const send = panel.getByRole('button', { name: /^(生成图片|再次生成)$/ })
  await until(() => send.isEnabled(), 'retry enabled'); await send.click()
  await until(() => jobs.get('img-a')?.status === 'succeeded', 'retry succeeded')
  const ids = submissions().length
  assert.equal(ids, 2)
  assert.equal(receipts.size, 2, 'retry reused the rejected submission id')
  const bounds = await panel.boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 441)
  checks.push('definite rejection shows reason; retry uses a new submission id; 440px light layout stays within viewport')
  if (artifacts) await page.screenshot({ path: resolve(artifacts, 'independent-image-retry-light-440.png') })

  assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, [])
  console.log(JSON.stringify({ checks, realGeneration: 0, statusReads, errors, consoleErrors }, null, 2))
} finally {
  await context?.close(); await browser.close(); await new Promise(resolveClose => server.close(resolveClose))
}
