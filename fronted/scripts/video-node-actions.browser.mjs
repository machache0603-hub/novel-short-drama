// Browser plugin not available: use the existing Playwright installation.
// Real local WebM fixture; all business APIs are loopback, never production.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'

const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3)
const dist = resolve(arg('dist') || fileURLToPath(new URL('../dist', import.meta.url)))
const artifacts = resolve(arg('artifacts') || resolve(tmpdir(), 'mojian-video-node-actions'))
mkdirSync(artifacts, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const maker = await browser.newPage()
const video = Buffer.from(await maker.evaluate(async () => {
  const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360
  const paint = canvas.getContext('2d')
  paint.fillStyle = '#285979'; paint.fillRect(0, 0, 640, 360)
  paint.fillStyle = '#f1c778'; paint.fillRect(100, 100, 180, 160)
  paint.fillStyle = '#fff'; paint.font = '32px sans-serif'; paint.fillText('LOCAL VIDEO TOOLBAR', 36, 62)
  const stream = canvas.captureStream(12)
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
  const chunks = []
  recorder.ondataavailable = event => chunks.push(event.data)
  const stopped = new Promise(resolve => { recorder.onstop = resolve })
  recorder.start(); await new Promise(resolve => setTimeout(resolve, 700)); recorder.stop(); await stopped
  stream.getTracks().forEach(track => track.stop())
  return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))
}))
await maker.close()
const poster = readFileSync(new URL('../../packages/canvas-protocol/tests/fixtures/reference.png', import.meta.url))
const owner = 99898, id = 'wf_video_actions', assetId = 'toolbar-original', version = 'original-v1'
const model = { ref: 'platform:qa', name: '本地验收模型', source: 'platform', protocol: 'seedance', model: 'qa', ready: true, defaultMode: 'text', modes: [{ id: 'text', name: '文生视频', workflow: '', durationMin: 1, durationMax: 15, durationDefault: 5, promptMax: 4000, imageMin: 0, imageMax: 0, aspectRatios: ['16:9'], resolutions: [], seed: false }] }
const state = { status: 'done', output: '', outputAssetId: assetId, outputAssetName: 'original.webm', outputMime: 'video/webm', generationId: 'g-original' }
const definition = { id, name: '隔离视频工具栏', updatedAt: '2026-11-15T00:00:00Z', groups: [], edges: [], nodes: [
  { id: 'v', title: '视频工具测试', role: 'video', io: false, x: 500, y: 220, model: model.ref, input: '原提示词保持不变', instructions: '', reads: [], writes: [], attachments: [], video: { mode: 'text', durationSec: 5, aspectRatio: '16:9' }, resultCurrentId: 'g-original', resultHistory: [{ id: 'g-original', runId: 'old-run', createdAt: '2026-11-15T00:00:00Z', state }] },
  { id: 'empty', title: '空视频', role: 'video', io: false, x: 500, y: 500, model: model.ref, input: '', instructions: '', reads: [], writes: [], attachments: [], video: { mode: 'text', durationSec: 5, aspectRatio: '16:9' } },
] }
const calls = [], forbidden = [], errors = [], checks = []
let headGate, releaseHead, denyDownload = false
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost'), p = url.pathname
    calls.push({ method: req.method, path: p, query: url.search })
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify({ code: 0, data })) }
    if (p === `/api/assets/${assetId}/raw`) {
      if (req.method === 'HEAD' && headGate) await headGate
      if (req.method === 'HEAD' && denyDownload) { res.writeHead(403); res.end(); return }
      res.setHeader('Content-Type', 'video/webm'); res.setHeader('X-Asset-Version', version)
      if (url.searchParams.get('download') === '1') res.setHeader('Content-Disposition', `attachment; filename="fixture.webm"; filename*=UTF-8''${encodeURIComponent(url.searchParams.get('filename'))}`)
      const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
      if (range) {
        const start = Number(range[1]), end = Math.min(video.length - 1, range[2] ? Number(range[2]) : video.length - 1)
        res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${video.length}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' }); res.end(video.subarray(start, end + 1)); return
      }
      res.setHeader('Content-Length', video.length); res.end(req.method === 'HEAD' ? undefined : video); return
    }
    if (p === `/api/assets/${assetId}/download-state` && req.method === 'PUT') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks)); assert.equal(body.version, version); assert.equal(body.status, 'browser')
      return json({ assetId, version, status: 'browser', updatedAt: new Date().toISOString() })
    }
    if (p.startsWith('/api/') && req.method !== 'GET') { forbidden.push(`${req.method} ${p}`); res.writeHead(405); res.end(); return }
    if (p === '/api/users/me') return json({ id: owner, nickname: '隔离验收', role: 'user' })
    if (p === '/api/workflows') return json([{ id, name: definition.name, nodeCount: 2, updatedAt: definition.updatedAt }])
    if (p === `/api/workflows/${id}` || p === `/api/workflows/${id}/canvas`) return json({ workflow: definition, historyIndexed: true })
    if (p.endsWith('/video-batch')) return json(null)
    if (p.endsWith('/task-defaults')) return json({ revision: 0, items: {} })
    if (p === '/api/workflows/video-models') return json({ list: [model], protocols: [] })
    if (p === '/api/workflows/image-models') return json({ list: [] })
    if (p === '/api/wallet') return json({ available: '100', balance: '100', currency: 'CNY' })
    if (p === '/api/assets/media-manifest') return json({ ownerId: owner, assets: [{ id: assetId, version, kind: 'video', mime: 'video/webm', size: video.length, duration: 0.7, width: 640, height: 360 }] })
    if (p.endsWith('/preview')) { res.setHeader('Content-Type', 'image/png'); res.setHeader('X-Asset-Version', version); res.end(poster); return }
    if (p.startsWith('/api/')) return json([])
    const file = resolve(dist, p === '/' ? 'index.html' : p.slice(1))
    assert.ok(file.startsWith(dist + sep) && existsSync(file), `Missing fixture ${p}`)
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' })[extname(file)] || 'application/octet-stream')
    res.end(readFileSync(file))
  } catch (error) { errors.push(error.message); res.statusCode = 500; res.end('Fixture error') }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`
const until = async fn => { for (let i = 0; i < 180; i++) { if (await fn()) return; await pause(50) } assert.fail('Timed out waiting for UI state') }
const external = []
try {
  for (const [theme, width, height] of [['dark', 1440, 1000], ['light', 1440, 1000], ['dark', 440, 900], ['light', 440, 900]]) {
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', acceptDownloads: true })
    try {
      await context.route(url => !url.href.startsWith(origin) && !['blob:', 'data:', 'about:'].includes(url.protocol), route => { external.push(route.request().url()); return route.abort() })
      await context.addInitScript(({ owner, id, theme }) => {
        localStorage.setItem('mojian-theme', theme); localStorage.setItem(`mojian-flow-last-wf:user:${owner}`, id)
        localStorage.setItem(`mojian-flow-viewport-v2:${id}`, JSON.stringify({ version: 1, center: { x: 618, y: 360 }, zoom: 1 }))
        Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Fixture', 'SecurityError') } })
      }, { owner, id, theme })
      const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message))
      await page.goto(origin + '/#/storyboard-flow')
      await page.locator('[data-node-id="v"]').click()
      const bar = page.getByRole('toolbar', { name: '视频操作', exact: true })
      await bar.waitFor(); assert.ok(page.url().endsWith('/#/storyboard-flow')); assert.ok(await page.title())
      assert.equal(await bar.getByRole('button').count(), 12)
      for (const label of ['局部重拍', '智能超清', '视频编辑', '视频延长', '截取帧', '深度动作捕捉', '视频修剪', '分离音频', '工具', 'AI 助手']) assert.equal(await bar.getByRole('button', { name: `${label}（尚未开放）`, exact: true }).isDisabled(), true)
      const bounds = await bar.boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= height)
      const zoomButton = bar.getByRole('button', { name: '放大查看视频', exact: true }), saveButton = bar.getByRole('button', { name: '下载视频', exact: true })
      for (const button of [zoomButton, saveButton]) { const b = await button.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= width, 'live action must remain visible without scrolling') }
      await page.screenshot({ path: resolve(artifacts, `toolbar-${theme}-${width}.png`), animations: 'disabled' })
      await zoomButton.click()
      const dialog = page.getByRole('dialog', { name: '查看媒体 视频工具测试', exact: true }); await dialog.waitFor()
      const viewer = dialog.locator('video'); await viewer.waitFor()
      await viewer.evaluate(el => { el.muted = true })
      await dialog.getByRole('button', { name: /^播放/ }).click()
      await until(() => viewer.evaluate(el => el.readyState >= 2 && el.videoWidth === 640 && el.currentTime > 0))
      assert.ok((await viewer.getAttribute('src')).includes(`/api/assets/${assetId}/raw`))
      const enlarged = await dialog.boundingBox(); assert.ok(enlarged.width > 236 && enlarged.height > 132)
      await page.screenshot({ path: resolve(artifacts, `preview-${theme}-${width}.png`), animations: 'disabled' })
      await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' })
      checks.push(`${theme}/${width}: 10 inactive features, viewport containment, pinned live actions, enlarged original video decodes/plays, Escape closes`)

      if (theme === 'dark' && width === 1440) {
        const heads = () => calls.filter(call => call.method === 'HEAD').length
        const before = heads(); headGate = new Promise(resolve => { releaseHead = resolve })
        const downloadPromise = page.waitForEvent('download')
        await saveButton.evaluate(button => { button.click(); button.click() })
        await until(() => Promise.resolve(heads() === before + 1)); assert.equal(await saveButton.isDisabled(), true)
        releaseHead(); headGate = undefined
        const download = await downloadPromise, bytes = readFileSync(await download.path())
        assert.equal(createHash('sha256').update(bytes).digest('hex'), createHash('sha256').update(video).digest('hex'))
        assert.ok(download.suggestedFilename().includes('视频工具测试') && download.suggestedFilename().endsWith('.webm'))
        await until(() => saveButton.isEnabled()); assert.equal(heads(), before + 1)
        checks.push('download saves the exact original bytes under the task name; rapid duplicate clicks issue one permission probe')
        denyDownload = true
        await saveButton.click(); await page.getByRole('status').filter({ hasText: '下载失败' }).waitFor()
        await until(() => saveButton.isEnabled()); denyDownload = false
        checks.push('permission denial gives an error and restores the download button')
        await page.keyboard.press('Escape')
        await page.locator('[data-node-id="empty"]').click()
        await until(() => bar.getByRole('button', { name: '下载视频', exact: true }).isDisabled())
        assert.equal(await bar.getByRole('button', { name: '放大查看视频', exact: true }).isDisabled(), true)
        checks.push('empty video blocks show the toolbar with both live actions safely disabled')
        await page.keyboard.press('Escape')
        await page.mouse.click(1350, 950); await bar.waitFor({ state: 'hidden' })
        await page.locator('[data-node-id="v"]').click(); await bar.waitFor()
        const originalWidth = (await bar.boundingBox()).width
        await page.getByRole('button', { name: '缩小', exact: true }).click(); await pause(250)
        assert.ok(Math.abs((await bar.boundingBox()).width - originalWidth) < 1)
        await page.getByRole('button', { name: '放大', exact: true }).click(); await pause(250)
        const beforePan = await page.locator('[data-node-id="v"]').boundingBox()
        const beforeBar = await bar.boundingBox()
        await page.mouse.move(1250, 420); await page.mouse.down(); await page.mouse.move(1220, 430, { steps: 6 }); await page.mouse.up(); await pause(250)
        const afterPan = await page.locator('[data-node-id="v"]').boundingBox(), afterBar = await bar.boundingBox()
        assert.ok(Math.abs(afterPan.x - beforePan.x) > 10)
        assert.ok(Math.abs(afterBar.x - beforeBar.x - (afterPan.x - beforePan.x)) < 2)
        assert.ok(Math.abs(afterBar.y - beforeBar.y - (afterPan.y - beforePan.y)) < 2)
        checks.push('deselecting removes the toolbar; zoom preserves screen size and panning follows the original card')
      }
    } finally { await context.close() }
  }
  assert.deepEqual(errors, []); assert.deepEqual(external, []); assert.deepEqual(forbidden, [])
  const result = { passed: checks.length, checks, errors, externalRequests: external.length, generationRequests: 0, sourcePreserved: true, localVideoBytes: video.length, artifacts }
  writeFileSync(resolve(artifacts, 'result.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result, null, 2))
} finally { releaseHead?.(); await browser.close(); await new Promise(resolve => server.close(resolve)) }
