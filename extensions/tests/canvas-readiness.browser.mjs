// 所有页面和网络均为隔离夹具，复用正式探针和状态机，不连接真实账号。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { canvasReadinessPage, verifyCanvasReadiness } from '../doubao-browser/canvas-readiness.js'
import { canvasSessionPage } from '../doubao-browser/canvas-session-page.js'
import { installPageRuntime } from '../doubao-browser/page-runtime.js'
import { installNativeVideoRuntime } from '../doubao-browser/native-video-runtime.js'
import { advanceCanvasPreparation, startCanvasPreparation } from '../doubao-browser/canvas-selection.js'
import { canvasCacheUpdate } from '../doubao-browser/canvas-cache.js'
import { accountFactory } from './page-runtime-fixture.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
const adapter = await readFile(new URL('../doubao-browser/canvas-adapter.js', import.meta.url), 'utf8')
const url = 'https://www.doubao.com/chat/12345678901234567'
const cases = [
  { name: 'missing-blank', html: '', missing: true, expected: 'missing' },
  { name: 'missing-shell', html: '<div role="application" aria-label="无限画布">加载中</div>', missing: true, expected: 'missing' },
  { name: 'missing-iframe', html: '<iframe title="utility" srcdoc="loading"></iframe>', missing: true, expected: 'missing' },
  { name: 'cached-artifact-removed', html: '<div data-testid="send_message">create canvas</div><div data-testid="receive_message">resource unavailable</div><div id="input-engine-container"><textarea></textarea></div>', expected: 'not-canvas' },
  { name: 'toolbar-only', html: '<div role="application" aria-label="无限画布"><div data-canvas-bottom-toolbar="true"><button aria-label="视频生成">视频生成</button></div></div>', expected: 'waiting' },
  { name: 'metadata-unavailable', html: '', missing: true, ambiguous: true, expected: 'waiting' },
  { name: 'native-ready', html: '<div role="application" aria-label="无限画布"><div data-canvas-bottom-toolbar="true"><button aria-label="视频生成">视频生成</button></div></div>', native: true, expected: 'ready' },
]
try {
  for (const c of cases) {
    const context = await browser.newContext()
    await context.route('**/*', route => route.request().url() === url ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><nav>fixture account</nav>' + c.html }) : route.abort())
    const page = await context.newPage(); await page.goto(url)
    await page.addScriptTag({ content: `
      window.chrome={runtime:{id:'fixture',onMessage:{addListener(fn){window.listener=fn}}}};
      window.metadataCalls=0;window.chainCalls=0;window.clicks=0;window.clock=1000;
      Date.now=()=>window.clock;document.addEventListener('click',()=>window.clicks++);
      const metadata=async body=>{window.metadataCalls++;return ${c.missing ? '{code:712017001}' : '{code:0,data:{conversation_info:{conversation_id:body.conversation_id}}}'};};
      const chain=async()=>{window.chainCalls++;return {code:0}};
      const store={getState:()=>({userInfo:{user_id_str:'fixture-account'}})};
      const require=id=>id==='account'?{read:()=>store.getState().userInfo.user_id_str}:id==='metadata'?{api:metadata${c.ambiguous ? ',other:async()=>({code:0})' : ''}}:{api:chain};
      require.m={account:${accountFactory.toString()},metadata:function(){return {url:"/im/conversation/info",uplink:'get_conv_info_uplink_body',downlink:'get_conv_info_downlink_body'}},chain:function(){return {url:"/im/chain/single",uplink:'pull_singe_chain_uplink_body',downlink:'pull_singe_chain_downlink_body'}}};
      window.rspackChunkapp_flow_chat=[];window.rspackChunkapp_flow_chat.push=entry=>entry[2](require);
      ${c.native ? `const key={canvasId:'fixture-canvas'},env={runtime:{key,itemCreation:{create(){throw Error('no creation')}},getStatus:()=>({phase:'ready',active:true})},binding:{getProjectionState:()=>({key,status:{phase:'ready'},document:{itemsById:{}}})}};document.querySelector('[role="application"]').__reactFiber$fixture={dependencies:{firstContext:{memoizedValue:env}}};` : ''}
    ` })
    await page.evaluate(installPageRuntime); await page.evaluate(installNativeVideoRuntime); await page.addScriptTag({ content: adapter })
    const send = payload => page.evaluate(payload => new Promise(resolve => window.listener({ channel: 'mojian-canvas', command: 'probe-canvas', payload }, { id: 'fixture' }, resolve)), payload)
    let now = 1000, state = startCanvasPreparation('fixture-job', null, url, 'fixture-op')
    const io = { now: () => now, save: async next => { state = structuredClone(next) }, listTabs: async () => [{ id: 1, url, status: 'complete' }],
      call: async (_, command, payload) => {
        assert.equal(command, 'probe-canvas'); await page.evaluate(now => { window.clock = now }, now)
        const inspected = await send({ ...payload, inspectOnly: true })
        const result = inspected.ready ? inspected : await send(payload)
        if (!result.ok || result.unavailable || result.notCanvas) return result
        return verifyCanvasReadiness(result, url, { runtime: sessionURL => page.evaluate(canvasReadinessPage, { sessionURL }), session: args => page.evaluate(canvasSessionPage, args) })
      } }
    for (let i = 0; i < 12 && !state.errorCode && state.phase !== 'ready' && !state.checkedURLs?.length; i++, now += 20000) await advanceCanvasPreparation(state, io)
    const measured = await page.evaluate(() => ({ metadata: window.metadataCalls, chain: window.chainCalls, clicks: window.clicks }))
    const update = canvasCacheUpdate({ id: 'fixture-job', canvasCache: { url, revision: 1 } }, state)
    assert.equal(measured.clicks, 0)
    if (c.expected === 'missing' || c.expected === 'not-canvas') {
      assert.deepEqual(state.checkedURLs, [url]); assert.equal(update.url, '')
      assert.equal(state.reason, c.expected === 'missing' ? 'session_missing' : 'canvas_runtime_not_ready')
    } else if (c.expected === 'ready') {
      assert.equal(state.phase, 'ready'); assert.equal(measured.metadata, 1); assert.equal(measured.chain, 0)
    } else {
      assert.equal(state.errorCode, 'page_changed'); assert.equal(update, null)
      assert.equal(state.reason, c.ambiguous ? 'session_probe_unavailable' : 'canvas_runtime_not_ready')
    }
    console.log('PASS:', c.name)
    await context.close()
  }
  console.log('PASS: 7 readiness scenarios; real adapter, MAIN probes, state machine and cache; zero creation, upload or generation')
} finally { await browser.close() }
