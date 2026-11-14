// 可重复的隔离性能夹具。真实 Chrome、真实 PNG/JPEG；不访问生产或调用生成。
// node scripts/canvas-zoom.browser.mjs --dist <构建目录> --out <证据目录> [--nodes 300,600]
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync, existsSync, createWriteStream } from 'node:fs'
import { createGzip } from 'node:zlib'
import { once } from 'node:events'
import { resolve, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '../..')
const args = process.argv.slice(2), arg = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback
const dist = resolve(arg('--dist', resolve(here, '../dist'))), out = resolve(arg('--out', resolve(tmpdir(), 'canvas-zoom-qa')))
const counts = arg('--nodes', '300,600').split(',').map(Number)
const cycles = Number(arg('--cycles', '5'))
const probePortInverse = args.includes('--probe-port-inverse')
const fullCompositorTrace = args.includes('--full-compositor-trace')
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || resolve(repo, 'services/doubao-host/node_modules/playwright'))
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const fixturePage = await browser.newPage()
const images = await fixturePage.evaluate(() => {
  const result = {}
  for (let family = 0; family < 12; family++) for (const size of [256, 512, 1024, 2048]) {
    const ratio = [16/9, 1, 3/4, 4/3][family % 4]
    const canvas = document.createElement('canvas')
    canvas.width = ratio > 1 ? size : Math.round(size * ratio)
    canvas.height = ratio > 1 ? Math.round(size / ratio) : size
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = `hsl(${family * 29},78%,54%)`; ctx.fillRect(0, 0, canvas.width, canvas.height)
    // 每张有稳定的非背景中心区，条纹和文字用于观察清晰度变化。
    ctx.fillStyle = `hsl(${family * 29 + 70},75%,68%)`
    for (let y = 0; y < canvas.height; y += size / 12) ctx.fillRect(0, y, canvas.width, size / 32)
    ctx.fillStyle = '#fff'; ctx.font = `${size / 15}px sans-serif`; ctx.fillText(`LOCAL ${family}`, size / 20, size / 7)
    result[`${family}:${size}`] = { mime: family % 2 ? 'image/jpeg' : 'image/png', width: canvas.width, height: canvas.height,
      bytes: canvas.toDataURL(family % 2 ? 'image/jpeg' : 'image/png', 0.9).split(',')[1] }
  }
  return result
})
await fixturePage.close()
for (const entry of Object.values(images)) entry.buffer = Buffer.from(entry.bytes, 'base64')
const owner = 99896, now = '2026-11-14T10:00:00Z'
let workflow, calls = []
const attachment = (i, video = false) => ({ assetId: `zoom-${i}`, name: `本地素材-${i}${video ? '.mp4' : i % 2 ? '.jpg' : '.png'}`, kind: video ? 'video' : 'img', mime: video ? 'video/mp4' : i % 2 ? 'image/jpeg' : 'image/png', size: 102400 })
function makeWorkflow(count) {
  const columns = count === 600 ? 30 : 20
  const nodes = Array.from({ length: count }, (_, i) => {
    const role = i % 5 < 3 ? 'image' : i % 5 === 3 ? 'video' : 'work'
    const base = { id: `n-${i}`, title: `性能任务 ${i}`, role, x: i % columns * 320, y: Math.floor(i / columns) * 360,
      input: '本地测试文字 '.repeat(20), instructions: '', reads: [], writes: [], attachments: [], model: role === 'image' ? 'image:qa' : '' }
    if (role === 'image') Object.assign(base, { attachments: [attachment(i)], imageCurrentId: `v-${i}`,
      image: { prompt: '隔离画布，不生成', resolution: '2K', aspectRatio: '16:9', references: [] },
      imageHistory: [{ id: `v-${i}`, source: 'uploaded', attachment: attachment(i), createdAt: now }] })
    if (role === 'video') Object.assign(base, { resultCurrentId: `v-${i}`, resultHistory: [{ id: `v-${i}`, runId: `r-${i}`, createdAt: now,
      state: { status: 'done', output: '', outputAssetId: `zoom-${i}`, outputAssetName: `本地视频-${i}.mp4`, outputMime: 'video/mp4', generationId: `v-${i}` } }] })
    return base
  })
  return { id: `wf_zoom_${count}`, name: `隔离性能画布 ${count}`, updatedAt: now, nodes, groups: [],
    edges: nodes.filter((_, i) => i % columns !== columns - 1).map(n => ({ from: n.id, to: `n-${Number(n.id.slice(2)) + 1}` })) }
}
const server = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost'), p = u.pathname
  const call = { path: p, query: u.search, method: req.method, at: Date.now() }; calls.push(call)
  const json = (data, status = 200) => { call.status = status; res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ code: status === 200 ? 0 : 60001, data, message: status === 200 ? '' : '隔离夹具未支持此请求' })) }
  if (p.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(null, 405)
    if (p === '/api/users/me') return json({ id: owner, nickname: '性能验收', role: 'user' })
    if (p === '/api/workflows') return json([{ id: workflow.id, name: workflow.name, nodeCount: workflow.nodes.length, updatedAt: now }])
    if (p === `/api/workflows/${workflow.id}/canvas` || p === `/api/workflows/${workflow.id}`) return json({ workflow, historyIndexed: true })
    if (p.endsWith('/video-batch')) return json(null)
    if (p.endsWith('/video-runs') || p.endsWith('/devices')) return json([])
    if (p === '/api/workflows/task-defaults') return json({ revision: 0, items: {} })
    if (p === '/api/workflows/video-models') return json({ list: [], protocols: [] })
    if (p === '/api/workflows/image-models') return json({ list: [{ ref: 'image:qa', name: '隔离图片', ready: true, capabilities: { resolutions: ['2K'], aspectRatios: ['16:9'], qualities: ['auto'], defaultResolution: '2K', defaultQuality: 'auto', maxReferences: 14 } }] })
    if (['/api/workflows/models', '/api/workflows/templates', '/api/presets/characters', '/api/assets/download-states'].includes(p) || p.endsWith('/history')) return json([])
    if (p === '/api/wallet') return json({ available: '100', balance: '100', currency: 'CNY', entries: [], charges: [] })
    if (p === '/api/assets/media-manifest') return json({ ownerId: owner, assets: (u.searchParams.get('ids') || '').split(',').map(id => ({ id, version: 'zoom-v1', kind: Number(id.split('-').at(-1)) % 5 === 3 ? 'video' : 'img', mime: 'image/png', size: 102400 })) })
    if (p.endsWith('/preview')) {
      const i = Number(p.match(/zoom-(\d+)/)?.[1] || 0), size = Number(u.searchParams.get('size') || 512), data = images[`${i % 12}:${size}`]
      if (!data) return json(null, 400)
      res.writeHead(200, { 'Content-Type': data.mime, 'X-Asset-Version': 'zoom-v1', 'Cache-Control': 'no-store' }); return res.end(data.buffer)
    }
    if (p.endsWith('/image-generation')) return json(workflow.nodes.find(n => p.includes(`/nodes/${n.id}/`)))
    return json(null, 404)
  }
  const file = resolve(dist, '.' + (p === '/' ? '/index.html' : p))
  if (!file.startsWith(dist) || !existsSync(file)) { call.status = 404; res.writeHead(404); return res.end() }
  res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' })[extname(file)] || 'application/octet-stream')
  res.end(readFileSync(file))
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))] || 0
const reports = []
try {
  for (const count of counts) {
    workflow = makeWorkflow(count); calls = []
    const dir = resolve(out, String(count)); mkdirSync(resolve(dir, 'frames'), { recursive: true })
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 })
    const errors = [], external = [], frames = [], browserImageRequests = {}
    await context.route(url => !url.href.startsWith(origin) && !['blob:', 'data:', 'about:'].includes(url.protocol), route => { external.push(route.request().url()); return route.abort() })
    await context.addInitScript(({ owner, id, count, probePortInverse }) => {
      localStorage.setItem('mojian-theme', 'dark'); localStorage.setItem(`mojian-flow-last-wf:user:${owner}`, id)
      localStorage.setItem(`mojian-flow-viewport-v2:${id}`, JSON.stringify({ version: 1, center: { x: count === 600 ? 4750 : 3150, y: count === 600 ? 3520 : 2650 }, zoom: 1 }))
      window.__zoomQA = { timeOrigin: performance.timeOrigin, active: false, frames: [], longTasks: [], commits: 0, loads: [], rectReads: 0, mounts: 0, unmounts: 0, viewportEvents: [] }
      if (probePortInverse) {
        const setProperty = CSSStyleDeclaration.prototype.setProperty
        CSSStyleDeclaration.prototype.setProperty = function (name, ...args) { if (name !== '--port-inverse') return setProperty.call(this, name, ...args) }
      }
      window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, inject: () => 1, onCommitFiberRoot: () => { if (window.__zoomQA.active) window.__zoomQA.commits++ }, onCommitFiberUnmount: () => {} }
      const original = Element.prototype.getBoundingClientRect
      Element.prototype.getBoundingClientRect = function (...args) { if (window.__zoomQA.active && this.tagName === 'IMG') window.__zoomQA.rectReads++; return original.apply(this, args) }
      new PerformanceObserver(list => { if (window.__zoomQA.active) window.__zoomQA.longTasks.push(...list.getEntries().map(e => ({ start: e.startTime, duration: e.duration }))) }).observe({ type: 'longtask', buffered: false })
      document.addEventListener('flowviewport', e => { if (window.__zoomQA.active) window.__zoomQA.viewportEvents.push({ at: performance.timeOrigin + performance.now(), ...e.detail }) }, true)
      document.addEventListener('load', e => { if (e.target instanceof HTMLImageElement && e.target.closest('[data-node-id]')) window.__zoomQA.loads.push({ at: performance.timeOrigin + performance.now(), id: e.target.closest('[data-node-id]').dataset.nodeId, width: e.target.naturalWidth, height: e.target.naturalHeight }) }, true)
      const observe = () => {
        new MutationObserver(records => { if (!window.__zoomQA.active) return; for (const r of records) for (const [key, list] of [['mounts', r.addedNodes], ['unmounts', r.removedNodes]]) for (const n of list) if (n instanceof Element) window.__zoomQA[key] += Number(n.matches('[data-node-id]')) + n.querySelectorAll('[data-node-id]').length }).observe(document.body, { childList: true, subtree: true })
        const tick = t => { if (window.__zoomQA.active) window.__zoomQA.frames.push(t); requestAnimationFrame(tick) }; requestAnimationFrame(tick)
      }
      document.addEventListener('DOMContentLoaded', observe, { once: true })
    }, { owner, id: workflow.id, count, probePortInverse })
    const page = await context.newPage()
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.pathname.endsWith('/preview')) { const key = url.pathname + url.search; browserImageRequests[key] = (browserImageRequests[key] || 0) + 1 }
    })
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url || ''}`.trim()) })
    await page.goto(`${origin}/#/storyboard-flow`)
    await page.locator('[data-node-id]').first().waitFor(); await page.waitForTimeout(2500)
    assert.equal(await page.title(), '漫剧造梦场'); assert.equal(await page.locator('vite-error-overlay').count(), 0)
    const cdp = await context.newCDPSession(page)
    await cdp.send('Performance.enable')
    const before = await cdp.send('Performance.getMetrics')
    const durations = {}, segments = [], measurementWindows = []
    // 一轮一份追踪，保持同一页面和缓存；导出缓冲区的等待不计入帧间隔。
    // 长时间追踪可能被 Chrome 提前结束，不能将截断数据记作有效基准。
    async function traceGesture(name, gesture) {
      const markers = new Set(), traceBuffer = []
      const traceDone = new Promise(r => cdp.once('Tracing.tracingComplete', r))
      const traceOutput = createWriteStream(resolve(dir, `trace-${name}.json.gz`)), compressed = createGzip()
      compressed.pipe(traceOutput); compressed.write('{"traceEvents":[')
      let traceEvents = 0
      const collect = ({ value }) => {
        for (const event of value) {
          if (event.ph === 'X') durations[event.name] = (durations[event.name] || 0) + (event.dur || 0) / 1000
          if (event.name === 'zoom-start' || event.name === 'zoom-end') markers.add(event.name)
        }
        if (value.length) { compressed.write((traceEvents ? ',' : '') + JSON.stringify(value).slice(1, -1)); traceEvents += value.length }
      }
      const usage = event => traceBuffer.push(event.percentFull ?? event.value ?? 0)
      cdp.on('Tracing.dataCollected', collect); cdp.on('Tracing.bufferUsage', usage)
      await cdp.send('Tracing.start', { bufferUsageReportingInterval: 1000, traceConfig: {
        recordMode: 'recordUntilFull', traceBufferSizeInKb: 1024 * 1024, enableArgumentFilter: true,
        includedCategories: ['devtools.timeline', 'blink.user_timing', fullCompositorTrace ? 'cc' : 'disabled-by-default-devtools.timeline'],
        excludedCategories: fullCompositorTrace ? ['disabled-by-default-devtools.timeline'] : [],
      } })
      const start = await page.evaluate(() => { window.__zoomQA.active = true; performance.mark('zoom-start'); return performance.now() })
      await gesture()
      const end = await page.evaluate(() => { performance.mark('zoom-end'); window.__zoomQA.active = false; return performance.now() })
      measurementWindows.push({ name, start, end })
      await cdp.send('Tracing.end'); const complete = await traceDone
      compressed.end(']}'); await once(traceOutput, 'close')
      cdp.off('Tracing.dataCollected', collect); cdp.off('Tracing.bufferUsage', usage)
      const result = { name, events: traceEvents, complete: markers.size === 2 && !complete.dataLossOccurred, dataLoss: complete.dataLossOccurred, bufferMax: Math.max(0, ...traceBuffer) }
      segments.push(result); assert(result.complete, `追踪 ${name} 必须完整且无丢失`)
      console.log(`${count} nodes: ${name} recorded`)
    }
    cdp.on('Page.screencastFrame', e => {
      const index = frames.length; frames.push({ index, at: e.metadata.timestamp * 1000, ...e.metadata })
      writeFileSync(resolve(dir, 'frames', `${String(index).padStart(5, '0')}.jpg`), Buffer.from(e.data, 'base64'))
      void cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {})
    })
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 1440, maxHeight: 1000, everyNthFrame: 1 })
    await page.mouse.move(720, 500)
    const zoom = () => page.evaluate(() => Number(document.querySelector('[data-canvas-grid]')?.nextElementSibling?.style.transform.match(/scale\(([^)]+)\)/)?.[1] || 1))
    async function toZoom(target) {
      let current = await zoom(), steps = 0
      const down = current > target
      while ((down ? current > target * 1.001 : current < target * .999) && steps++ < 45) {
        await page.mouse.wheel(0, down ? 120 : -120); await page.waitForTimeout(32); current = await zoom()
      }
      await page.waitForTimeout(300)
    }
    // 原生滚轮，从 100% 到 10% 再回 100%，5 次；再反复穿越 compact 阈值。
    for (let i = 0; i < cycles; i++) await traceGesture(`round-${i + 1}`, async () => { await toZoom(.1); await toZoom(1) })
    for (let i = 0; i < cycles; i++) await traceGesture(`threshold-${i + 1}`, async () => { await toZoom(.1); await toZoom(.62); await toZoom(.51); await toZoom(.62) })
    await traceGesture('stable-views', async () => {
      await toZoom(.1); await page.waitForTimeout(1800)
      await page.screenshot({ path: resolve(dir, 'overview.png') })
      await toZoom(1); await page.waitForTimeout(1800)
      await page.screenshot({ path: resolve(dir, 'normal.png') })
    })
    const observed = await page.evaluate(() => window.__zoomQA)
    const after = await cdp.send('Performance.getMetrics')
    await cdp.send('Page.stopScreencast')
    const intervals = observed.frames.slice(1).flatMap((t, i) => measurementWindows.some(w => observed.frames[i] >= w.start && t <= w.end) ? [t - observed.frames[i]] : [])
    const requestCounts = {}
    for (const c of calls.filter(c => c.path.endsWith('/preview'))) { const key = c.path + c.query; requestCounts[key] = (requestCounts[key] || 0) + 1 }
    const report = { count, cycles, probePortInverse, fullCompositorTrace, browser: await browser.version(), platform: process.platform, viewport: '1440x1000@1', screenshotMethod: 'CDP everyNthFrame=1; delivered frames retained; not guaranteed all compositor frames',
      longTasks: observed.longTasks.length, maxLongTaskMs: Math.max(0, ...observed.longTasks.map(t => t.duration)), frameMeanMs: intervals.reduce((a, b) => a + b, 0) / intervals.length, frameP95Ms: percentile(intervals, .95),
      layoutMs: durations.Layout || 0, styleMs: durations.UpdateLayoutTree || 0, layerizeMs: durations.Layerize || 0, paintMs: durations.Paint || 0, rasterMs: durations.RasterTask || 0, reactCommits: observed.commits, imageRectReads: observed.rectReads, mounts: observed.mounts, unmounts: observed.unmounts,
      imageRequests: Object.values(requestCounts).reduce((a, b) => a + b, 0), duplicateRequests: Object.values(requestCounts).reduce((a, b) => a + Math.max(0, b - 1), 0), requestCounts,
      browserImageRequests: Object.values(browserImageRequests).reduce((a, b) => a + b, 0), browserDuplicateRequests: Object.values(browserImageRequests).reduce((a, b) => a + Math.max(0, b - 1), 0), browserRequestCounts: browserImageRequests, screenshotFrames: frames.length,
      trace: { events: segments.reduce((sum, s) => sum + s.events, 0), complete: segments.every(s => s.complete), segments, measurementWindows },
      errors, unexpectedHTTP: calls.filter(c => c.status >= 400), externalRequests: external, apiMutations: calls.filter(c => c.path.startsWith('/api/') && c.method !== 'GET' && c.method !== 'HEAD'), before: before.metrics, after: after.metrics }
    writeFileSync(resolve(dir, 'observed.json'), JSON.stringify({ ...observed, framesMetadata: frames, nodes: workflow.nodes.map(n => ({ id: n.id, role: n.role, x: n.x, y: n.y })) }))
    writeFileSync(resolve(dir, 'report.json'), JSON.stringify(report, null, 2)); reports.push(report)
    console.log(JSON.stringify({ ...report, requestCounts: undefined, browserRequestCounts: undefined, before: undefined, after: undefined }))
    await context.close()
    assert(report.trace.complete, '追踪必须同时包含起止标记且无丢失，不能用截断数据验收')
    assert(report.rasterMs > 0, '追踪必须包含栅格任务')
    assert.deepEqual(errors, []); assert.deepEqual(report.unexpectedHTTP, []); assert.deepEqual(external, []); assert.deepEqual(report.apiMutations, [])
  }
} finally { await browser.close(); server.close() }
writeFileSync(resolve(out, 'report.json'), JSON.stringify(reports, null, 2))
