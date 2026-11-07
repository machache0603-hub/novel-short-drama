// Isolated browser fixture: locally recorded canvas video, no Doubao account,
// website credentials, real generation or uploads outside this test page.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
const errors = []; page.on('pageerror', e => errors.push(e.message))
await page.route('https://fixture.example/**', async route => {
  const name = new URL(route.request().url()).pathname.slice(1)
  return route.fulfill(name.endsWith('.js') ? { contentType: 'text/javascript', body: await readFile(new URL('../doubao-browser/' + name, import.meta.url), 'utf8') } : { contentType: 'text/html', body: '<body>video transfer fixture</body>' })
})
try {
  await page.goto('https://fixture.example/')
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720
    const context = canvas.getContext('2d'); context.fillRect(0, 0, 1280, 720)
    const stream = canvas.captureStream(10)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/mp4' })
    const chunks = []
    recorder.ondataavailable = event => chunks.push(event.data)
    const stopped = new Promise(resolve => { recorder.onstop = resolve })
    recorder.start()
    const timer = setInterval(() => { context.fillStyle = `rgb(${Date.now() % 255}, 64, 100)`; context.fillRect(0, 0, 1280, 720) }, 100)
    await new Promise(resolve => setTimeout(resolve, 5200)); recorder.stop(); await stopped
    clearInterval(timer); stream.getTracks().forEach(track => track.stop())
    window.movie = new Uint8Array(await new Blob(chunks, { type: 'video/mp4' }).arrayBuffer())
    window.handlers = []; window.downloads = 0; window.uploads = 0; window.stall = false; window.rejectUpload = false
    window.chrome = { runtime: { id: 'test', getURL: () => 'https://fixture.example/', sendMessage: async () => { throw Error('notification lost') }, onMessage: { addListener: listener => handlers.push(listener) } } }
    window.fetch = async (url, options) => {
      if (url.includes('/result')) {
        uploads++; window.attemptHeader = options.headers['X-Browser-Job-Attempt']
        return new Response(JSON.stringify({ code: rejectUpload ? 60041 : 0 }), { status: rejectUpload ? 400 : 200 })
      }
      downloads++
      const data = movie
      const response = new Response(new ReadableStream({
        start(controller) {
          options.signal.addEventListener('abort', () => { try { controller.error(Error('cancelled')) } catch {} })
          if (!window.stall) { controller.enqueue(data); controller.close() }
        },
      }), { headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(data.length) } })
      Object.defineProperty(response, 'url', { value: url })
      return response
    }
    await import('/transfer.js')
  })
  const base = { config: { origin: 'https://site.example', token: 'fixture-only' }, jobId: 'one', attempt: 3, transferId: 'receipt-one', videoURL: 'https://media.example/file.mp4', params: { aspectRatio: '16:9', durationSec: 5 } }
  const call = (command, patch = {}) => page.evaluate(message => new Promise(resolve => handlers[0](message, { id: 'test', url: 'https://fixture.example/background.js' }, resolve)), { target: 'video-transfer-v2', command, ...base, ...patch })
  async function terminal() {
    for (let i = 0; i < 200; i++) { const value = (await call('inspect')).transfer; if (value?.state !== 'active') return value; await page.waitForTimeout(25) }
    throw Error('fixture transfer did not settle')
  }
  assert.equal((await call('start')).protocol, 2)
  assert.equal((await terminal()).state, 'done', 'receipt survives lost success notification')
  assert.equal(await page.evaluate(() => uploads), 1)
  assert.equal(await page.evaluate(() => attemptHeader), '3')
  await call('start'); assert.equal(await page.evaluate(() => downloads), 1, 'same receipt never downloads twice')
  await page.evaluate(() => { rejectUpload = true })
  await call('start', { transferId: 'failed-upload' }); assert.equal((await terminal()).errorCode, 'download')
  await page.evaluate(() => { rejectUpload = false; stall = true })
  await call('start', { transferId: 'stalled' })
  const count = await page.evaluate(() => downloads)
  await call('start', { transferId: 'duplicate' }); assert.equal(await page.evaluate(() => downloads), count)
  await call('cancel', { transferId: 'stalled' }); assert.equal((await terminal()).errorCode, 'download_timeout')
  await page.evaluate(() => { stall = false })
  await call('start', { transferId: 'wrong-duration', params: { aspectRatio: '16:9', durationSec: 15 } })
  assert.equal((await terminal()).errorCode, 'result_parameters')
  assert.equal(await page.evaluate(() => uploads), 2, 'cancelled and mismatched videos are not uploaded')
  assert.deepEqual(errors, [])
  console.log('PASS real MP4 decode, scoped receipts, lost notifications, upload failure, cancellation and duration validation')
} finally { await browser.close() }
