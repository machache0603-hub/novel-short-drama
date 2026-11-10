// Browser 插件不可用，使用现有 Playwright 隔离完整恢复链路；全部请求为本地夹具。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { canvasSessionPage } from '../doubao-browser/canvas-session-page.js'
import { installPageRuntime } from '../doubao-browser/page-runtime.js'
import { accountFactory } from './page-runtime-fixture.mjs'
import { advanceCanvasPreparation, startCanvasPreparation, startPinnedCanvasPreparation } from '../doubao-browser/canvas-selection.js'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
const adapter = await readFile(new URL('../doubao-browser/canvas-adapter.js', import.meta.url), 'utf8')
const broken = 'https://www.doubao.com/chat/12345678901234567', usable = 'https://www.doubao.com/chat/23456789012345678'
try {
  for (const runtime of ['__LOADABLE_LOADED_CHUNKS__', 'rspackChunkapp_flow_chat']) for (const reason of ['missing', 'unreadable']) for (const pinned of [false, true]) {
    const context = await browser.newContext()
    await context.route('https://www.doubao.com/**', route => {
      const ready = route.request().url() === usable
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta charset="utf-8">
        <nav><div data-testid="flow_chat_sidebar"><section data-testid="conversation-section-visible">
          <div data-testid="conversation-list-v2-item" data-conversation-id="12345678901234567">旧画布</div>
          <div data-testid="conversation-list-v2-item" data-conversation-id="23456789012345678">可用画布</div>
        </section></div></nav>${ready ? '' : '<div aria-busy="true">加载中</div>'}<div id="input-engine-container"><textarea>保留的个人草稿</textarea></div>
        ${ready ? '<div data-testid="send_message">创建新画布</div><div data-testid="receive_message"><div data-plugin-identifier="block_type:10030 | artifact_block.resource_type:16" data-block-id="original-canvas"></div></div>' : ''}
        <script>
          window.chrome={runtime:{id:'fixture',onMessage:{addListener(fn){window.listener=fn}}}};
          window.apiCalls=[];window.clicks=0;document.addEventListener('click',()=>window.clicks++);
          window.clock=1000;Date.now=()=>window.clock;
          const metadata=async(body,options)=>{window.apiCalls.push({kind:'metadata',body,options});return ${reason === 'missing' ? '{code:712017001}' : '{code:0,data:{conversation_info:{conversation_id:body.conversation_id}}}'};};
          const chain=async(body,options)=>{window.apiCalls.push({kind:'chain',body,options});return {code:712017004}};
          const store={getState:()=>({userInfo:{user_id_str:'fixture-account'}})};
          const require=id=>id==='new-account'?{renamed:()=>store.getState().userInfo.user_id_str}:id==='metadata'?{x:metadata}:{renamed:chain};
          require.m={'new-account':${accountFactory.toString()},metadata:function(){return {url:"/im/conversation/info",uplinkKey:'get_conv_info_uplink_body',downlinkKey:'get_conv_info_downlink_body'}},chain:function(){return {url:"/im/chain/single",uplinkKey:'pull_singe_chain_uplink_body',downlinkKey:'pull_singe_chain_downlink_body'}}};
          window.${runtime}=[];window.${runtime}.push=entry=>entry[2](require);
        </script>` })
    })
    let sequence = 1, now = 1000, state = pinned ? startPinnedCanvasPreparation({ id: 'original', target: { canvasUrl: broken, nodeId: 'owned-node' } }, null, 'original-preparation') : startCanvasPreparation('original', null, broken, 'original-preparation')
    const tabs = new Map(), phases = []
    const open = async url => {
      const page = await context.newPage(), id = sequence++
      await page.goto(url); await page.addScriptTag({ content: adapter })
      tabs.set(id, page)
      return { id, url, status: 'complete' }
    }
    await open(broken)
    const io = {
      now: () => now,
      save: async next => { state = structuredClone(next); phases.push(state.phase) },
      listTabs: async () => [...tabs].map(([id, page]) => ({ id, url: page.url(), status: 'complete' })),
      getTab: async id => tabs.has(id) ? { id, url: tabs.get(id).url(), status: 'complete' } : null,
      createTab: open,
      navigateProbe: async (id, url) => { const page = tabs.get(id); await page.goto(url); await page.addScriptTag({ content: adapter }); return { id, url, status: 'complete' } },
      call: async (id, command, payload) => {
        assert.ok(['probe-canvas', 'discover-canvases', 'open-existing-canvas'].includes(command), '恢复现有画布不创建或提交')
        const page = tabs.get(id)
        await page.evaluate(now => { window.clock = now }, now)
        const result = await page.evaluate(({ command, payload }) => new Promise(resolve => window.listener({ channel: 'mojian-canvas', command, payload }, { id: 'fixture' }, resolve)), { command, payload })
        if (command === 'probe-canvas' && page.url() === usable && !result.ready && !result.openCanvas) {
          assert.equal(result.notCanvas, undefined, '资源卡片壳不能当作普通聊天')
          assert.equal(result.waiting, true)
          await page.evaluate(() => {
            const block = document.querySelector('[data-block-id="original-canvas"]')
            if (block.querySelector('button')) return
            const button = document.createElement('button'); button.innerText = '已有画布'; block.append(button)
            button.onclick = () => { document.body.insertAdjacentHTML('beforeend', '<div role="application" aria-label="无限画布"><div data-canvas-bottom-toolbar="true"><button aria-label="视频生成">视频生成</button></div></div>') }
          })
        }
        if (result.checkSession) {
          await page.evaluate(installPageRuntime)
          const checked = await page.evaluate(canvasSessionPage, { sessionURL: payload.sessionURL })
          if (checked.unavailable || !checked.ok) return checked
        }
        return result
      },
    }
    for (let i = 0; i < 25 && state.phase !== 'ready' && !state.errorCode; i++, now += 8000) await advanceCanvasPreparation(state, io)
    if (pinned) {
      assert.equal(state.errorCode, 'uncertain'); assert.equal(state.pinnedURL, broken)
      assert.equal(tabs.size, 1); assert.equal(phases.includes('history'), false)
    } else {
      assert.equal(state.phase, 'ready'); assert.equal(state.sessionURL, usable)
      assert.equal(state.jobId, 'original'); assert.equal(state.id, 'original-preparation')
      assert.equal(state.reused, true); assert.ok(phases.includes('history'))
      assert.ok(state.checkedURLs.includes(broken))
    }
    for (const page of tabs.values()) {
      assert.equal(await page.locator('textarea').inputValue(), '保留的个人草稿')
      assert.equal(await page.evaluate(() => window.clicks), page.url() === usable ? 1 : 0, '仅打开现有资源卡片一次')
      const calls = await page.evaluate(() => window.apiCalls)
      for (const call of calls) { assert.equal(call.body.conversation_id, broken.split('/').at(-1)); assert.equal(call.options.ignoreResponseInterceptors, true) }
    }
    await context.close()
  }
  console.log('PASS: 8 scenarios: old/rspack runtime × missing/unreadable session × free/pinned canvas; stale cache skipped only when unbound, original nodes/drafts preserved, no creation or video submission')
} finally { await browser.close() }
