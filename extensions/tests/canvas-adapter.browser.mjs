// Browser plugin unavailable: isolated Playwright fixture. No real account,
// provider generation, credentials or work quota are used by this test.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { CANVAS_REQUEST } from '../doubao-browser/canvas-creation.js'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
const script = await readFile(new URL('../doubao-browser/canvas-adapter.js', import.meta.url), 'utf8')
await page.route('https://www.doubao.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta charset="utf-8"><title>Work canvas fixture</title>
<button id="new-work">新工作任务 Ctrl J</button><div id="messages"></div>
<div id="input-engine-container"><div contenteditable="true" id="draft"></div><button id="flow-end-msg-send">发送</button></div>
<script>
window.chrome={runtime:{id:'test',onMessage:{addListener(fn){window.listener=fn}}}};window.skillClicks=0;window.submits=0;
const root=document.querySelector('#input-engine-container'),draft=document.querySelector('#draft');
document.querySelector('#new-work').onclick=()=>{if(document.querySelector('[data-testid="general-agent-skill-button"]'))return;const skills=document.createElement('button');skills.dataset.testid='general-agent-skill-button';skills.textContent='技能';root.append(skills);skills.onclick=()=>{const menu=document.createElement('div');menu.setAttribute('role','listbox');const entry=document.createElement('div');entry.setAttribute('role','option');entry.textContent='创建画布 在无限画布中自由创建图片与视频';menu.append(entry);document.body.append(menu);entry.onclick=()=>{window.skillClicks++;const chip=document.createElement('span');chip.contentEditable='false';chip.textContent='创建画布';draft.append(chip);menu.remove()}}};
document.querySelector('#flow-end-msg-send').onclick=()=>{window.submits++;const user=document.createElement('div');user.dataset.testid='send_message';user.innerText=draft.innerText;const reply=document.createElement('div');reply.dataset.testid='receive_message';reply.innerText='正在创建画布';document.querySelector('#messages').append(user,reply);draft.innerHTML='';window.generatedID=String(Date.now())+String(Math.floor(Math.random()*100000));history.pushState({},'','/chat/'+window.generatedID)};
</script>` }))
const payload = { id: 'test-operation', request: CANVAS_REQUEST }
async function call(command, extra = {}) {
  return page.evaluate(({ command, payload }) => new Promise(resolve => window.listener({ channel: 'mojian-canvas', command, payload }, { id: 'test' }, resolve)), { command, payload: { ...payload, ...extra } })
}
try {
  // 实际失效会话仅有已登录侧栏和空白主区，没有输入框及错误文字；
  // 不依据空 DOM 判定删除，仍能读取侧栏候选。
  await page.goto('https://www.doubao.com/chat/456789'); await page.addScriptTag({ content: script })
  await page.evaluate(() => {
    document.querySelector('#input-engine-container').remove()
    document.querySelector('#messages').replaceChildren()
    const nav = document.createElement('nav')
    nav.innerHTML = '<a href="/chat/123456">新画布</a>'
    document.body.prepend(nav)
  })
  const blank = await call('probe-canvas', { sessionURL: 'https://www.doubao.com/chat/456789' })
  assert.equal(blank.waiting, true); assert.equal(blank.checkSession, true); assert.equal(blank.unavailable, undefined)
  assert.deepEqual((await call('discover-canvases')).urls, ['https://www.doubao.com/chat/123456'], 'usable navigation does not require a composer')
  await page.locator('nav').evaluate(nav => nav.replaceChildren())
  assert.equal((await call('discover-canvases')).ready, false, 'incomplete blank navigation does not authorize creation')
  // 云端实际侧栏先挂载带稳定 ID 的 div，稍后才出现链接。
  await page.locator('nav').evaluate(nav => {
    nav.innerHTML = '<div data-testid="flow_chat_sidebar"><div data-testid="conversation-list-v2-visible"><section data-testid="conversation-section-visible"><div data-testid="conversation-list-v2-item" data-conversation-id="22345678901234567">主对话</div><div data-testid="conversation-list-v2-item" data-conversation-id="12345678901234567">新画布</div></section></div></div>'
    const outside = document.createElement('div')
    outside.innerHTML = '<div data-testid="receive_message"><a href="/chat/999">新画布</a><div data-testid="conversation-list-v2-item" data-conversation-id="888">新画布</div></div>'
    document.body.append(outside)
  })
  assert.deepEqual((await call('discover-canvases')).urls, ['https://www.doubao.com/chat/12345678901234567', 'https://www.doubao.com/chat/22345678901234567'])
  await page.locator('nav').evaluate(nav => nav.insertAdjacentHTML('beforeend', '<a href="/chat/12345678901234567">新画布</a>'))
  assert.equal((await call('discover-canvases')).urls.length, 2, 'hydration 不会重复候选')
  const row = page.locator('[data-testid="flow_chat_sidebar"] [data-conversation-id]').first()
  await row.evaluate(el => el.removeAttribute('data-conversation-id'))
  assert.equal((await call('discover-canvases')).ready, false, '身份缺失不能误判空列表')
  await row.evaluate(el => { el.dataset.conversationId = '22345678901234567'; el.innerHTML = '<a href="https://evil.example/chat/999">新画布</a>' })
  assert.equal((await call('discover-canvases')).ready, false, '冲突地址不参与发现')
  assert.equal(await page.evaluate(() => window.submits + window.skillClicks), 0)
  // Exact post-login landing route is a valid home, not an owned canvas URL.
  await page.goto('https://www.doubao.com/chat/?from_login=1'); await page.addScriptTag({ content: script })
  await page.evaluate(() => {
    const nav = document.createElement('nav')
    nav.innerHTML = '<a href="/chat/123456">新画布</a>'
    document.body.prepend(nav)
  })
  assert.equal((await call('probe-canvas', { sessionURL: 'https://www.doubao.com/chat/456789' })).unavailable, true)
  assert.deepEqual((await call('discover-canvases')).urls, ['https://www.doubao.com/chat/123456'])
  assert.equal((await call('prepare-work')).ok, true)
  assert.equal(await page.evaluate(() => window.submits + window.skillClicks), 0)
  await page.evaluate(() => history.replaceState({}, '', '/chat/?from_login=1&next=other'))
  assert.equal((await call('discover-canvases')).code, 'page_changed')
  await page.goto('https://www.doubao.com/chat/'); await page.addScriptTag({ content: script })
  const prepared = await call('prepare-work'); assert.equal(prepared.ok, true, JSON.stringify(prepared))
  payload.initialURL = prepared.pageURL
  assert.equal((await call('select-canvas')).ok, true)
  assert.equal(await page.evaluate(() => window.skillClicks), 1)
  assert.equal((await call('observe-canvas')).needsSubmit, true)
  const draft = await call('prepare-canvas-submit'); assert.equal(draft.ok, true, JSON.stringify(draft))
  payload.draft = draft.draft
  assert.equal(await page.locator('#draft [contenteditable=false]').count(), 1, 'selected skill chip is preserved')
  assert.equal((await call('submit-canvas')).ok, true)
  assert.equal(await page.evaluate(() => window.submits), 1)
  let observed = await call('observe-canvas')
  assert.equal(observed.ok, true, JSON.stringify(observed)); assert.equal(observed.ready, false)
  assert.equal(observed.sessionURL, 'https://www.doubao.com/chat/' + await page.evaluate(() => window.generatedID))
  payload.sessionURL = observed.sessionURL
  assert.equal((await call('submit-canvas')).ok, false)
  assert.equal(await page.evaluate(() => window.submits), 1)
  await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 300; document.querySelector('[data-testid=receive_message]').append(canvas) })
  observed = await call('observe-canvas'); assert.equal(observed.ready, true)
  assert.equal((await call('observe-canvas', { sessionURL: 'https://www.doubao.com/chat/111' })).ok, false)

  await page.goto('https://www.doubao.com/chat/'); await page.addScriptTag({ content: script })
  await page.locator('#draft').fill('用户原有草稿')
  assert.equal((await call('prepare-work', { sessionURL: '' })).ok, false)
  assert.equal(await page.locator('#draft').innerText(), '用户原有草稿')
  assert.equal(await page.evaluate(() => window.submits), 0)
  await page.locator('#draft').fill('')
  await page.evaluate(() => { const login = document.createElement('button'); login.textContent = '登录'; document.body.append(login) })
  const blocked = await call('prepare-work', { sessionURL: '' }); assert.equal(blocked.code, 'login'); assert.equal(blocked.acted, false)

  // Match the alternate textarea composer in the user's layout report. Work
  // can expose a text-only Skills button without the previous data-testid.
  await page.goto('https://www.doubao.com/chat/'); await page.addScriptTag({ content: script })
  await page.evaluate(() => {
    const composer = document.querySelector('#input-engine-container')
    composer.removeAttribute('id')
    document.querySelector('#draft').outerHTML = '<textarea data-testid="chat_input_input"></textarea>'
    for (const testId of ['upload_file_button', 'chat_input_action_mode', 'chat_input_action_model']) {
      const button = document.createElement('button'); button.dataset.testid = testId; composer.append(button)
    }
    document.querySelector('#new-work').onclick = () => {
      const skills = document.createElement('button'); skills.textContent = '技能'; composer.append(skills)
      skills.onclick = () => {
        const menu = document.createElement('div'); menu.setAttribute('role', 'listbox')
        const item = document.createElement('div'); item.setAttribute('role', 'option'); item.textContent = '创建画布'
        menu.append(item); document.body.append(menu)
      }
    }
  })
  const alternate = await call('prepare-work', { sessionURL: '' })
  assert.equal(alternate.ok, true, JSON.stringify(alternate))
  assert.equal(await page.getByRole('option', { name: '创建画布', exact: true }).isVisible(), true)
  assert.equal(await page.evaluate(() => window.submits), 0)
  await page.locator('textarea[data-testid="chat_input_input"]').fill('原有提示词\n保留换行')
  const preserved = await call('prepare-work', { sessionURL: '' })
  assert.equal(preserved.ok, false); assert.equal(preserved.step, 'composer')
  assert.equal(await page.locator('textarea').inputValue(), '原有提示词\n保留换行')

  // Logged-in Work UI (2026-11-06): the search hint is a non-editable widget,
  // suggestions select on mousedown, and selection immediately sends a built-in
  // creation message whose timestamp lives outside message_text_content.
  await page.goto('https://www.doubao.com/chat/'); await page.addScriptTag({ content: script })
  await page.evaluate(() => {
    document.querySelector('#new-work').onclick = () => {
      const skills = document.createElement('button'); skills.textContent = '技能'
      document.querySelector('#input-engine-container').append(skills)
      skills.onclick = () => {
        document.querySelector('#draft').innerHTML = '<span contenteditable="false" aria-hidden="true" class="input-engine-search-inline-hint">搜索...</span><br>'
        const menu = document.createElement('div'); menu.setAttribute('role', 'listbox')
        const item = document.createElement('div'); item.setAttribute('role', 'option'); item.dataset.testid = 'chat_input_suggestion_create-canvas'; item.textContent = '创建画布 在无限画布中自由创建图片与视频'
        item.onmousedown = () => {
          window.skillClicks++
          document.querySelector('#messages').innerHTML = '<div data-testid="send_message"><div data-testid="message_text_content">创建新画布</div><time>今天 05:54</time></div><div data-testid="receive_message">现在为你创建一个新画布。</div>'
          document.querySelector('#draft').innerHTML = ''
          const surface = document.createElement('div'); surface.setAttribute('role', 'application'); surface.setAttribute('aria-label', '无限画布')
          surface.innerHTML = '<canvas width="600" height="300"></canvas><div data-canvas-bottom-toolbar="true"><button aria-label="视频生成">视频生成</button></div><div id="input-engine-container"><div contenteditable="true">已有视频草稿</div></div>'
          document.body.append(surface); menu.remove(); history.pushState({}, '', '/chat/678901234567')
        }
        menu.append(item); document.body.append(menu)
      }
    }
  })
  const realEntry = await call('prepare-work', { sessionURL: '' })
  assert.equal(realEntry.ok, true, JSON.stringify(realEntry))
  const realSelection = await call('select-canvas', { sessionURL: '', initialURL: realEntry.pageURL })
  assert.equal(realSelection.ok, true, JSON.stringify(realSelection))
  assert.equal(await page.evaluate(() => window.skillClicks), 1)
  const realObserved = await call('observe-canvas', { sessionURL: '' })
  assert.equal(realObserved.ready, true, JSON.stringify(realObserved))
  assert.equal(realObserved.sessionURL, 'https://www.doubao.com/chat/678901234567')
  assert.equal(await page.evaluate(() => window.submits), 0, 'immediate canvas creation needs no second chat request')
  assert.equal(await page.locator('[role=application] [contenteditable=true]').innerText(), '已有视频草稿')
  const existingURL = realObserved.sessionURL
  await page.evaluate(() => {
    const nav = document.createElement('nav')
    nav.innerHTML = '<a href="/chat/678901234567">我的画布</a><a href="/chat/987654321">其他会话</a><a href="https://other.example/chat/1">外部地址</a><a href="/chat/skills">技能</a>'
    document.body.prepend(nav)
  })
  const reused = await call('probe-canvas', { sessionURL: existingURL })
  assert.equal(reused.ready, true); assert.equal(reused.sessionURL, existingURL)
  assert.equal(await page.locator('[role=application] [contenteditable=true]').innerText(), '已有视频草稿', 'reuse never edits an existing node')
  const candidates = await call('discover-canvases', { sessionURL: '' })
  assert.deepEqual(candidates.urls, [existingURL, 'https://www.doubao.com/chat/987654321'])
  assert.equal(await page.evaluate(() => window.skillClicks), 1)
  await page.evaluate(() => {
    const app = document.querySelector('[role=application]'); app.remove()
    const open = document.createElement('button'); open.textContent = '新画布 创建时间：11-06 05:54'
    window.reopenCount = 0
    open.onmousedown = () => { window.reopenCount++; document.body.append(app) }
    document.querySelector('[data-testid=receive_message]').append(open)
  })
  assert.equal((await call('probe-canvas', { sessionURL: existingURL })).openCanvas, true)
  assert.equal((await call('open-existing-canvas', { sessionURL: existingURL })).ok, true)
  assert.equal((await call('probe-canvas', { sessionURL: existingURL })).ready, true)
  assert.equal(await page.evaluate(() => window.reopenCount), 1)
  assert.equal(await page.evaluate(() => window.skillClicks), 1, 'opening a saved canvas does not create a new one')
  await page.evaluate(() => {
    document.querySelector('[role=application]').remove()
    document.querySelector('[data-testid=receive_message] button').remove()
  })
  assert.equal((await call('probe-canvas', { sessionURL: existingURL })).notCanvas, true)
  await page.setContent('<h1>未找到页面</h1><p>页面不存在，请确认网址是否正确。</p>')
  assert.equal((await call('probe-canvas', { sessionURL: existingURL })).unavailable, true)

  // 真实页面的虚拟消息列表：滚动到较早消息后才挂载画布资源卡片。
  await page.goto(existingURL); await page.addScriptTag({ content: script })
  await page.evaluate(() => {
    document.querySelector('#draft').innerText = '不要修改这个聊天草稿'
    const messages = document.querySelector('#messages')
    messages.innerHTML = '<div id="transcript" style="height:300px;overflow-y:auto"><div style="height:3000px;position:relative"><div id="virtual-message" style="position:absolute;left:0;right:0"></div></div></div>'
    const scroll = document.querySelector('#transcript'), slot = document.querySelector('#virtual-message')
    window.reopenCount = 0
    let shiftPending = true
    const render = () => {
      if (scroll.scrollTop < 100 && shiftPending) {
        shiftPending = false
        scroll.firstElementChild.style.height = '3500px'
        scroll.scrollTop = 3200
      }
      slot.style.top = scroll.scrollTop + 'px'
      slot.innerHTML = '<div data-testid="send_message">会话消息</div><div data-testid="receive_message"></div>'
      const reply = slot.lastElementChild
      if (scroll.scrollTop < 100) {
        reply.innerHTML = '<div data-plugin-identifier="block_type:10030 | artifact_block.resource_type:16" data-block-id="original-canvas"><button type="button">已改名的创作画布<br>创建时间：11-06 04:33</button></div>'
        const card = reply.querySelector('button')
        card.onclick = () => setTimeout(() => {
          if (!card.isConnected) return // 网页异步打开时，卡片提前卸载会取消操作。
          window.reopenCount++
          const app = document.createElement('div'); app.setAttribute('role', 'application'); app.setAttribute('aria-label', '无限画布')
          app.innerHTML = '<div data-canvas-bottom-toolbar="true"><button aria-label="视频生成">视频生成</button></div><div data-node-id="original-video"></div>'
          document.body.append(app)
        }, 350)
      } else reply.textContent = '后续普通消息，不包含画布入口'
    }
    scroll.addEventListener('scroll', () => setTimeout(render, 60))
    scroll.scrollTop = 2700; render()
  })
  assert.equal(await page.getByRole('button', { name: /已改名的创作画布/ }).count(), 0)
  assert.equal((await call('probe-canvas', { sessionURL: existingURL, knownCanvas: true, inspectOnly: true })).needsReveal, true)
  assert.equal(await page.locator('#transcript').evaluate(el => el.scrollTop), 2700, '只读核验不会滚动后台页面')
  const virtual = await call('probe-canvas', { sessionURL: existingURL, knownCanvas: true })
  assert.equal(virtual.openCanvas, true, JSON.stringify(virtual))
  assert.equal(virtual.entryId, 'original-canvas')
  assert.equal((await call('open-existing-canvas', { sessionURL: existingURL, entryId: virtual.entryId })).ok, true)
  assert.equal((await call('probe-canvas', { sessionURL: existingURL })).ready, true)
  assert.equal(await page.locator('[data-node-id="original-video"]').count(), 1)
  assert.equal(await page.evaluate(() => window.reopenCount), 1)
  assert.equal(await page.evaluate(() => window.submits), 0)
  assert.equal(await page.locator('#draft').innerText(), '不要修改这个聊天草稿')
  assert.equal(await page.locator('#transcript').evaluate(el => el.scrollTop), 2700)
  assert.equal((await call('open-existing-canvas', { sessionURL: existingURL, entryId: virtual.entryId })).ok, true)
  assert.equal(await page.evaluate(() => window.reopenCount), 1, '已打开面板的重复回执核对不能再点击入口')

  // 已确认的画布找不到入口时不能降级为普通会话，避免创建替代画布。
  await page.goto(existingURL); await page.addScriptTag({ content: script })
  await page.evaluate(() => { document.querySelector('#messages').innerHTML = '<div data-testid="send_message">消息</div><div data-testid="receive_message">回复</div>' })
  assert.equal((await call('probe-canvas', { sessionURL: existingURL, knownCanvas: true })).waiting, true)
  assert.equal((await call('probe-canvas', { sessionURL: existingURL })).notCanvas, true)
  await page.evaluate(() => { document.querySelector('[data-testid=receive_message]').innerHTML = '<button>新画布 创建时间：昨天</button><button>新画布 创建时间：今天</button>' })
  assert.equal((await call('probe-canvas', { sessionURL: existingURL })).code, 'canvas_uncertain')
  assert.equal((await call('open-existing-canvas', { sessionURL: existingURL })).ok, false)
  assert.equal(await page.evaluate(() => window.submits), 0)
  console.log('PASS: Work > Skills > Create canvas, preserved skill chip, one request, dynamic session ID, readiness wait, exact-session recovery, user draft and login guards')
} finally { await browser.close() }
