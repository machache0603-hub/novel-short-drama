// Browser plugin unavailable. Isolated Chrome + real IndexedDB, no account or generation.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fixtureMime=process.argv.includes('--jpeg-reference')?'image/jpeg':'image/png'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
const errors = []; page.on('pageerror', e => errors.push(e.message))
await page.route('https://fixture.example/**', async route => {
  const name = new URL(route.request().url()).pathname.slice(1)
  if (name.endsWith('.js')) return route.fulfill({ contentType: 'text/javascript', body: await readFile(new URL('../doubao-browser/' + name, import.meta.url), 'utf8') })
  return route.fulfill({ contentType: 'text/html', body: '<script type="module" src="/reference-transfer.js"></script>' })
})
await page.addInitScript(mime => {
  window.handlers = []; window.downloads = 0; window.slow = false; window.bad = false
  window.chrome = { runtime: { id: 'test', getURL: () => 'https://fixture.example/', sendMessage: async () => {}, onMessage: { addListener: f => handlers.push(f) } } }
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 2
  canvas.getContext('2d').fillRect(0, 0, 2, 2)
  const png = Uint8Array.from(atob(canvas.toDataURL(mime).split(',')[1]), c => c.charCodeAt(0))
  window.fetch = async (_, options) => {
    downloads++
    const bytes = new Uint8Array(19573215); bytes.set(window.bad ? new Uint8Array(png.length) : png)
    let offset = 0
    return new Response(new ReadableStream({
      start(c) { options.signal.addEventListener('abort', () => { try { c.error(new Error('aborted')) } catch {} }) },
      async pull(c) {
        if (window.slow) await new Promise(r => setTimeout(r, 80))
        if (options.signal.aborted) return
        if (offset === bytes.length) { c.close(); return }
        const end = Math.min(offset + 512 * 1024, bytes.length); c.enqueue(bytes.slice(offset, end)); offset = end
      },
    }), { headers: { 'Content-Type': mime, 'Content-Length': String(bytes.length) } })
  }
},fixtureMime)
let data = { config: { origin: 'https://site.example', token: 'fixture-only' }, jobId: 'job', assetId: 'one' }
const call = (command, extra = {}) => page.evaluate(m => new Promise(resolve => handlers[0]({ target: 'reference-transfer', ...m }, { id: 'test', url: 'https://fixture.example/worker.js' }, resolve)), { command, ...data, ...extra })
async function ready() {
  for (let i = 0; i < 150; i++) { const s = await call('inspect'); if (s.state !== 'downloading') return s; await page.waitForTimeout(40) }
  throw new Error('fixture download timed out')
}
try {
  await page.goto('https://fixture.example/'); await page.waitForFunction(() => handlers.length > 0)
  const result = await ready(); assert.equal(result.state, 'ready', JSON.stringify(result)); assert.equal(result.size, 19573215)
  const first = await call('chunk', { key: result.key, offset: 0 }); assert.equal(first.bytes, 512 * 1024); assert.ok(first.base64.length < 700000)
  await page.reload(); await page.waitForFunction(() => handlers.length > 0)
  assert.equal((await call('inspect')).state, 'ready'); assert.equal(await page.evaluate(() => downloads), 0, 'restart uses complete IndexedDB cache')
  assert.equal((await call('chunk', { key: result.key, offset: result.size })).state, 'error')
  assert.equal((await call('chunk', { jobId: 'other', key: result.key, offset: 0 })).state, 'error', 'cache scoped to original job')
  await call('clear'); await page.evaluate(() => { slow = true })
  assert.equal((await call('inspect')).state, 'downloading'); await call('clear'); await page.waitForTimeout(180)
  const cached = await page.evaluate(async () => (await import('/reference-store.js')).referenceStore().get())
  assert.equal(cached, undefined, 'late download cannot repopulate stopped cache')
  await page.evaluate(() => { slow = false; bad = true })
  assert.equal((await ready()).code, 'reference_decode')
  await page.evaluate(() => { bad = false }); await call('retry')
  assert.equal((await ready()).state, 'ready', 'failed decode retries download without any page upload')
  await call('clear'); assert.deepEqual(errors, [])
  console.log('PASS: 19.6MB real decode, bounded IPC, IndexedDB restart, job isolation, stop cleanup, decode retry')
} finally { await browser.close() }
