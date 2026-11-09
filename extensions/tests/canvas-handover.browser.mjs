// Browser plugin unavailable: real adapter + state machine on an isolated page.
// Tests the stop-old-task/new-task path without accounts or real generation.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { startCanvasPreparation, resumeCanvasPreparation, advanceCanvasPreparation } from '../doubao-browser/canvas-selection.js'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
const page = await browser.newPage()
const url = 'https://www.doubao.com/chat/987654321'
const errors = []
page.on('pageerror', error => errors.push(error.message))
await page.route('https://www.doubao.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta charset="utf-8">
<div data-testid="send_message">创建新画布</div><div data-testid="receive_message"><div data-plugin-identifier="block_type:10030 | artifact_block.resource_type:16" data-block-id="original"><button id="open">已有画布</button></div></div>
<div data-testid="send_message">后来的普通消息</div><div data-testid="receive_message">普通回复</div>
<div id="input-engine-container"><textarea>保留用户草稿</textarea><button id="send">发送</button></div><button id="create">创建画布</button>
<script>
window.calls={open:0,send:0,create:0,video:0};window.listeners=[];
window.chrome={runtime:{id:'fixture',onMessage:{addListener(fn){window.listeners.push(fn)},removeListener(fn){window.listeners=window.listeners.filter(x=>x!==fn)}}}};
document.querySelector('#open').onclick=()=>{window.calls.open++;setTimeout(()=>{const app=document.createElement('div');app.setAttribute('role','application');app.setAttribute('aria-label','无限画布');app.innerHTML='<div data-canvas-bottom-toolbar="true"><button aria-label="视频生成">视频生成</button></div>';app.querySelector('button').onclick=()=>window.calls.video++;document.body.append(app)},100)};
document.querySelector('#send').onclick=()=>window.calls.send++;document.querySelector('#create').onclick=()=>window.calls.create++;
</script>` }))
const old = { id: 'original-create', jobId: 'stopped-old', phase: 'selecting', selectIntent: true, sessionURL: url, tabId: null, errorCode: 'canvas_uncertain', startedAt: 1, cacheRevision: 1 }
const messages = []
let state, clock = 3600000
const call = async (command, payload) => page.evaluate(({ command, payload }) => new Promise(resolve => {
  for (const listener of window.listeners) listener({ channel: command === 'check-canvas' ? 'mojian-video-node-v1' : 'mojian-canvas', command, payload }, { id: 'fixture' }, resolve)
}), { command, payload })
const io = { now: () => clock, save: async value => { state = structuredClone(value) },
  listTabs: async () => [{ id: 5, url, status: 'complete' }], getTab: async () => null,
  createTab: async () => assert.fail('must reuse the existing tab'), navigateProbe: async () => assert.fail('must not switch conversations'),
  call: async (_, command, payload) => { messages.push(command); return call(command, payload) } }
try {
  await page.goto(url)
  for (const name of ['canvas-adapter.js', 'video-node-adapter.js']) await page.addScriptTag({ content: await readFile(new URL('../doubao-browser/' + name, import.meta.url), 'utf8') })
  state = startCanvasPreparation('new-job', structuredClone(old), '', 'unused')
  for (let i = 0; i < 4 && state.phase !== 'ready'; i++) { await advanceCanvasPreparation(structuredClone(state), io); clock += 1000 }
  assert.equal(state.phase, 'ready')
  assert.equal(state.sessionURL, url)
  assert.equal(state.id, old.id)
  assert.equal((await call('check-canvas', { canvasURL: url, job: { id: 'new-job', pool: true, attempt: 1 } })).ok, true)
  assert.deepEqual(await page.evaluate(() => window.calls), { open: 1, send: 0, create: 0, video: 0 })
  assert.ok(messages.every(c => ['probe-canvas', 'open-existing-canvas'].includes(c)))
  assert.equal(await page.locator('textarea').inputValue(), '保留用户草稿')
  const paused = { ...old, jobId: 'already-paused', recoveredCreation: true }
  assert.equal(startCanvasPreparation('already-paused', paused, '', 'unused'), paused)
  state = resumeCanvasPreparation(paused, 'already-paused', clock)
  await advanceCanvasPreparation(state, io)
  assert.equal(state.phase, 'ready')
  assert.deepEqual(await page.evaluate(() => window.calls), { open: 1, send: 0, create: 0, video: 0 })
  assert.deepEqual(errors, [])
  console.log('PASS: stopped creation/new task and explicit resume reuse the exact original canvas, retain chat draft, no creation or generation clicks')
} finally { await browser.close() }
