// Browser plugin not available. 仅使用 loopback API 和脚本模型，不调用真实模型。
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'
const root = fileURLToPath(new URL('../dist', import.meta.url)), artifacts = resolve(tmpdir(), 'novel-agent-qa')
mkdirSync(artifacts, { recursive: true })
const owner = 99897, workflowId = 'wf_agent_fixture', errors = [], consoleErrors = [], results = [], threads = new Map(), waits = new Map(), saves = [], agentRequests = []
const FORMAT_SAMPLE = ['## 结果概览', '下面是**加粗**、*斜体*、~~删除线~~和 `行内代码`。', '', '1. 第一步', '   - 子项 A', '   - [x] 已完成的子任务', '2. 第二步', '', '> 提示：引用内容', '', '| 任务 | 状态 | 耗时 |', '| :--- | :---: | ---: |', '| 镜头 1 | 完成 | 12s |', '| 镜头 2 | 失败 | 3s |', '', '```json', '{"ok": true}', '```', '', '---', '参考[外部文档](https://example.com/guide)'].join('\n')
const CONTINUE = '请继续上一轮未完成的问题，先核对已有结果，不重复已应用的操作。', FAIL = '本轮未完成，请核对模型、余额和费用上限后继续；结果不明的请求不会自动重发'
threads.set('e'.repeat(32), { id: 'e'.repeat(32), title: '中断示例', canvasId: workflowId, costMicros: 0, messages: [
  { id: 's1', role: 'user', content: '检查失败任务' }, { id: 's2', role: 'assistant', content: '我先读取画布。', calls: [{ id: 'seed-call', name: 'canvas.summary', arguments: {} }], status: 'interrupted' }, { id: 's3', role: 'tool', content: '{}', callId: 'seed-call' }, { id: 's4', role: 'assistant', content: FAIL, status: 'interrupted' },
  { id: 's5', role: 'user', content: CONTINUE }, { id: 's6', role: 'assistant', content: '', status: 'interrupted' }, { id: 's7', role: 'assistant', content: FAIL, status: 'interrupted' },
  { id: 's8', role: 'user', content: CONTINUE }, { id: 's9', role: 'assistant', content: FAIL, status: 'interrupted' },
  { id: 's10', role: 'user', content: CONTINUE }, { id: 's11', role: 'assistant', content: '已读取画布，任务均正常。', status: 'done' }] })
let createGate = null, createStarted = () => {}, failAppliedReceipt = false
const graph = { id: workflowId, name: '智能助手验收', updatedAt: '2026-11-16T00:00:00Z', nodes: [{ id: 'text-fixture', title: '原任务', role: 'work', io: false, icon: 'custom', x: 600, y: 350, model: 'test', input: '本地正文', instructions: '', reads: [], writes: [] }], edges: [], groups: [] }
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname.replace(/^\/api\/admin\/users\/\d+\/view\//, '/api/')
    if(path.startsWith('/api/agent/'))agentRequests.push(path)
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ code: 0, data })) }
    let body = {}; if (req.method !== 'GET') { const chunks = []; for await (const c of req) chunks.push(c); if (chunks.length) body = JSON.parse(Buffer.concat(chunks)) }
    if (path === '/api/agent/skills') return json({ available:'100',models: [{ ref: 'test', name: '验收模型', source: 'platform', capabilities: { tools: true }, inputPrice: '1', outputPrice: '2' },{ref:'test-qa',name:'问答验收模型',source:'platform',capabilities:{tools:false},inputPrice:'1',outputPrice:'2'}], defaultModel: 'test', skills: [{ id: 'canvas-help' }], tools: [{ name: 'docs.search', risk: 'read' }], costLimitMicros: 1000000 })
    if (path === '/api/agent/threads' && req.method === 'POST') { if(createGate){const gate=createGate;createGate=null;createStarted();await gate} const thread = { id: threads.size.toString(16).padStart(32,'0'), title: '文档帮助', canvasId: body.canvasId, messages: [], costMicros: 0 }; threads.set(thread.id, thread); return json(thread) }
    if (path === '/api/agent/threads') return json([...threads.values()])
    const match = /^\/api\/agent\/threads\/([^/]+)(?:\/(.*))?$/.exec(path)
    if (match) {
      const thread = threads.get(match[1]); assert.ok(thread)
      if (!match[2] && req.method === 'GET') return json(thread)
      if (match[2] === 'tool-results') { const resume = waits.get(body.callId); assert.ok(resume, 'unexpected tool result'); waits.delete(body.callId); resume(body.result); if(failAppliedReceipt&&body.result.undoId){failAppliedReceipt=false;res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({code:150007,message:'回执未确认'}))} return json(null) }
      if (match[2] === 'stop') { return json(null) }
      if (match[2] === 'messages') {
        res.setHeader('Content-Type', 'text/event-stream'); res.setHeader('X-Accel-Buffering', 'no')
        const event = data => res.write(`data: ${JSON.stringify(data)}\n\n`)
        thread.messages.push({ id: 'u-' + thread.messages.length, role: 'user', content: body.content })
        assert.equal(body.page, 'storyboard-flow'); assert.ok(!JSON.stringify(body.context).includes('本地正文'), 'prompt leaked in context')
        if(req.url.includes('/view/agent/')){assert.equal(body.mode,'ask');assert.equal(body.canvasId,'');assert.equal(body.readOnly,true)}
        if(body.model==='test-qa'){assert.equal(body.mode,'ask');assert.ok(body.docs?.sections.some(item=>item.section==='ports'));assert.ok(body.docs.sections.length<=5);const content='仅问答模型文档检索完成。';event({type:'text_delta',text:content});thread.messages.push({id:'a-'+thread.messages.length,role:'assistant',content});thread.costMicros+=12;event({type:'done',thread});results.push('Q&A-only model receives document excerpts before model call');return res.end()}
        if(body.content.includes('格式示例')){event({type:'text_delta',text:FORMAT_SAMPLE});thread.messages.push({id:'a-'+thread.messages.length,role:'assistant',content:FORMAT_SAMPLE});thread.costMicros+=12;event({type:'done',thread});return res.end()}
        const callId = 'call-' + thread.messages.length
        const promise = new Promise(resolve => waits.set(callId, resolve))
        const analyze = body.content.includes('分析'), locate = body.content.includes('定位任务'), edit = body.content.includes('修改画布') || locate
        if (edit) assert.equal(body.mode, 'operate')
        const commands = locate ? [{type:'focus',id:'text-fixture'},{type:'select',ids:['text-fixture']}] : [{ type: 'update_node', id: 'text-fixture', title: '助手修改', input: '助手正文' }, { type: 'create_node', kind: 'work', id: 'new-task', title: '助手新任务', input: '新正文' }, { type: 'connect', from: 'text-fixture', to: 'new-task' }, { type: 'group', ids: ['text-fixture','new-task'], name: '助手分组' }, { type: 'arrange' }, {type:'focus',id:'new-task'}, {type:'select',ids:['text-fixture','new-task']}]
        const call = { id: callId, name: edit ? 'canvas.apply_commands' : analyze ? 'canvas.summary' : 'docs.search', arguments: edit ? { commands } : analyze ? {} : { query: '连接任务和断开连线' } }
        event({ type: 'tool_call', runId: 'fixture-run', call, risk: edit ? 'edit' : 'read' })
        const tool = await promise
        if (edit) { assert.ok(tool.undoId); results.push('confirmed command group returns undoId') }
        else if (analyze) { assert.equal(tool.total, 1); assert.equal(tool.counts.work, 1); assert.ok(!JSON.stringify(tool).includes('本地正文')); results.push('canvas.summary reads metadata without prompts') }
        else { assert.ok(tool.sections?.some(item => item.section === 'ports')); results.push('docs.search returns live guide sections') }
        event({ type: 'tool_result', text: callId })
        const text = locate ? '已定位并选中任务。' : edit ? '已按确认修改画布。' : analyze ? '当前画布共有 1 个任务。' : '从连接点拖到目标任务即可连线。查看[连接任务](#/docs?topic=workflow&section=ports)。'
        for (const part of [text.slice(0, 12), text.slice(12)]) event({ type: 'text_delta', text: part })
        thread.messages.push({ id: 'a-call-' + callId, role: 'assistant', content: '', calls: [call], status: 'done' }, { id: 't-' + callId, role: 'tool', content: '{}', callId })
        thread.messages.push({ id: 'a-' + thread.messages.length, role: 'assistant', content: text }); thread.costMicros += 12
        event({ type: 'done', thread }); return res.end()
      }
    }
    if (path.startsWith('/api/')) {
      if ((path === `/api/workflows/${workflowId}` || path === `/api/workflows/${workflowId}/canvas`) && req.method === 'PUT') { saves.push(body); Object.assign(graph, body); return json(null) }
      if (req.method !== 'GET' && !path.endsWith('/media-manifest')) throw Error('Unexpected mutation ' + path)
      if (path === '/api/users/me') return json({ id: owner, nickname: '验收用户', role: 'user' })
      if (path === '/api/workflows') return json([{ id: workflowId, name: graph.name, nodeCount: 1 }])
      if (path === `/api/workflows/${workflowId}/canvas` || path === `/api/workflows/${workflowId}`) return json({ workflow: graph, historyIndexed: true })
      if (path.endsWith('/image-models')) return json({ list: [] })
      if (path.endsWith('/video-models')) return json({ list: [], protocols: [] })
      if (path.endsWith('/task-defaults')) return json({ revision: 0, items: {} })
      if (path === '/api/wallet') return json({ available: '100', balance: '100', currency: 'CNY' })
      return json([])
    }
    const file = resolve(root, path === '/' ? 'index.html' : path.slice(1)); assert.ok(file.startsWith(root + sep) && existsSync(file))
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' })[extname(file)] || 'application/octet-stream'); res.end(readFileSync(file))
  } catch (e) { errors.push(e.stack); res.statusCode = 500; res.end('Fixture failure') }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
  await context.addInitScript(({ owner, workflowId }) => { localStorage.setItem('mojian-flow-last-wf:user:' + owner, workflowId); localStorage.setItem('mojian-theme', 'dark') }, { owner, workflowId })
  const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  await page.goto(base + '/#/storyboard-flow'); await page.locator('[data-node-id="text-fixture"]').waitFor()
  assert.equal(await page.title(), '漫剧造梦场'); assert.ok(page.url().endsWith('#/storyboard-flow')); assert.equal(await page.locator('vite-error-overlay').count(), 0)
  await page.keyboard.press('Control+j'); const panel = page.getByRole('region', { name: '智能助手', exact: true }); await panel.waitFor(); await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  const rect = async () => (({ x, y, width, height }) => [x, y, width, height].map(Math.round))(await panel.boundingBox())
  const box = await panel.boundingBox(); assert.deepEqual(await rect(), [540, 329, 880, 495], '默认横向浮动窗口贴在悬浮按钮上方')
  assert.equal(await panel.getByRole('navigation', { name: '对话列表', exact: true }).isVisible(), true); assert.equal(await panel.getByRole('button', { name: '对话历史', exact: true }).count(), 0)
  await page.mouse.move(box.x + 420, box.y + 25); await page.mouse.down(); await page.mouse.move(box.x + 20, box.y - 175, { steps: 4 }); await page.mouse.up()
  assert.deepEqual((await rect()).slice(0, 2), [140, 129], '按住头部空白处拖动窗口')
  await page.mouse.move(140 + 880 - 9, 129 + 495 - 9); await page.mouse.down(); await page.mouse.move(140 + 880 + 151, 129 + 495 + 56, { steps: 4 }); await page.mouse.up()
  assert.deepEqual(await rect(), [140, 129, 1040, 560], '右下角自由调整宽高，不锁定比例')
  await page.mouse.move(142, 129 + 280); await page.mouse.down(); await page.mouse.move(42, 129 + 300, { steps: 4 }); await page.mouse.up()
  assert.deepEqual(await rect(), [40, 129, 1140, 560], '拖左边只改宽度，右边不动')
  await page.mouse.move(540, 131); await page.mouse.down(); await page.mouse.move(560, 71, { steps: 4 }); await page.mouse.up()
  assert.deepEqual(await rect(), [40, 69, 1140, 620], '拖上边只改高度，下边不动')
  await panel.getByRole('button',{name:'收起助手'}).click();await page.keyboard.press('Control+j');await panel.waitFor();await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  assert.deepEqual(await rect(), [40, 69, 1140, 620], '重新打开保留位置和大小'); await page.screenshot({ path: resolve(artifacts, 'agent-floating-custom.png') })
  await panel.getByRole('button', { name: /^调整窗口大小/ }).focus(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Shift+ArrowUp')
  assert.deepEqual(await rect(), [40, 69, 1124, 556], '缩放把手聚焦后方向键调整大小')
  await panel.getByRole('button', { name: /^移动窗口/ }).focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowDown')
  assert.deepEqual(await rect(), [56, 133, 1124, 556], '“移动窗口”聚焦后方向键移动'); await page.screenshot({ path: resolve(artifacts, 'agent-move-key.png') })
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('section[aria-label="智能助手"] header')).touchAction), 'none', '触屏拖动标题栏不被当作页面滚动')
  await panel.getByRole('button', { name: '助手更多选项' }).click(); assert.equal(await panel.getByRole('button', { name: /^(16|21):9$/ }).count(), 0, '不再提供比例切换')
  await panel.getByRole('button', { name: '恢复默认位置和大小', exact: true }).click(); assert.deepEqual(await rect(), [540, 329, 880, 495])
  results.push('floating window drags by header, resizes freely from edges and corners, supports keyboard move/resize, remembers place and size, and resets')
  const nav = panel.getByRole('navigation', { name: '对话列表', exact: true }), splitter = panel.getByRole('separator', { name: /^调整对话列表宽度/ })
  const navWidth = async () => Math.round((await nav.boundingBox()).width), navBefore = await navWidth(), split = await splitter.boundingBox()
  await page.mouse.move(split.x + split.width / 2, split.y + 200); await page.mouse.down(); await page.mouse.move(split.x + split.width / 2 + 60, split.y + 200, { steps: 4 }); await page.mouse.up()
  assert.equal(await navWidth(), navBefore + 60, '拖分隔条调宽对话列表')
  await splitter.focus(); await page.keyboard.press('ArrowLeft'); assert.equal(await navWidth(), navBefore + 44, '方向键调整'); assert.equal(await splitter.getAttribute('aria-valuenow'), '256')
  await panel.getByRole('button', { name: '隐藏对话列表', exact: true }).click(); assert.equal(await nav.count(), 0); assert.equal(await splitter.count(), 0)
  await panel.getByRole('button', { name: '对话历史', exact: true }).waitFor(); await panel.getByRole('button', { name: '新对话', exact: true }).waitFor(); await page.screenshot({ path: resolve(artifacts, 'agent-sidebar-hidden.png') })
  await panel.getByRole('button', { name: '收起助手' }).click(); await page.keyboard.press('Control+j'); await panel.waitFor(); await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  assert.equal(await nav.count(), 0, '隐藏状态被记住')
  await panel.getByRole('button', { name: '显示对话列表', exact: true }).click(); await nav.waitFor(); assert.equal(await navWidth(), navBefore + 44, '宽度被记住')
  await splitter.dblclick(); assert.equal(await navWidth(), navBefore, '双击恢复默认宽度')
  results.push('conversation list can be hidden and shown (remembered) and resized by dragging or arrow keys; double-click resets')
  await panel.getByRole('navigation', { name: '对话列表', exact: true }).getByRole('button', { name: '中断示例', exact: true }).click()
  const turnNotice = panel.getByRole('note', { name: '本轮中断' }); await turnNotice.waitFor(); assert.equal(await turnNotice.count(), 1, '同一原因的反复中断只显示一条')
  assert.match(await turnNotice.innerText(), /本轮未完成[\s\S]*又继续 2 次，结果相同/)
  assert.equal(await panel.getByText('本轮已中断，不会自动重发', { exact: true }).count(), 0); assert.equal(await panel.getByText(CONTINUE, { exact: true }).count(), 0, '继续提示不显示为用户气泡')
  await panel.getByText('继续上一轮', { exact: true }).waitFor(); await panel.getByText('已读取画布，任务均正常。', { exact: true }).waitFor(); await panel.getByRole('button', { name: '读取画布摘要', exact: true }).waitFor()
  assert.equal(await panel.getByRole('alert').count(), 0, '最后一轮已完成时不再提示“上一轮已中断”')
  await page.screenshot({ path: resolve(artifacts, 'agent-interrupted-thread.png') })
  await panel.getByRole('button', { name: '新对话', exact: true }).click()
  results.push('repeated interruptions collapse into one notice with a retry count; continue prompts render as a compact line')
  await panel.getByRole('textbox', { name: '向智能助手提问' }).fill('格式示例'); await panel.getByRole('button', { name: '发送', exact: true }).click()
  const formatted = panel.getByRole('article', { name: '助手回答' }).last(); await formatted.locator('table').waitFor()
  assert.equal(await formatted.locator('h4[data-level="2"]').innerText(), '结果概览')
  for (const [selector, label] of [['[data-bold]', '加粗'], ['[data-italic]', '斜体'], ['[data-strike]', '删除线'], ['code', '行内代码']]) assert.equal(await formatted.locator(selector, { hasText: label }).count(), 1, label)
  assert.deepEqual(await formatted.locator('th').allInnerTexts(), ['任务', '状态', '耗时']); assert.equal(await formatted.locator('tbody tr').count(), 2); assert.equal(await formatted.locator('th[data-align="center"]').innerText(), '状态'); assert.equal(await formatted.locator('td[data-align="right"]').first().innerText(), '12s')
  assert.equal(await formatted.locator('ol > li > ul > li').count(), 2, '有序列表内嵌无序列表'); assert.equal(await formatted.locator('li[data-task="done"]').count(), 1)
  assert.match(await formatted.locator('blockquote').innerText(), /提示：引用内容/); assert.equal(await formatted.locator('hr').count(), 1)
  assert.equal(await formatted.locator('a[href^="http"]').count(), 0, '外部链接不可点击'); await formatted.getByText('https://example.com/guide', { exact: true }).waitFor()
  await formatted.getByText('json', { exact: true }).waitFor(); await formatted.getByRole('button', { name: '复制代码' }).click(); await formatted.getByRole('button', { name: '已复制' }).waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '{"ok": true}')
  await formatted.hover(); await formatted.getByRole('button', { name: '复制回答' }).click(); assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), FORMAT_SAMPLE, 'Windows 剪贴板读回为 CRLF，按换行归一后逐字相同')
  await page.screenshot({ path: resolve(artifacts, 'agent-markdown.png') })
  await panel.getByRole('button', { name: '新对话', exact: true }).click()
  results.push('answers render headings, emphasis, nested and task lists, quotes, aligned tables, rules and copyable code blocks; the whole answer can be copied; external links stay non-clickable')
  await page.getByRole('textbox',{name:'向智能助手提问'}).fill('@原');await panel.getByRole('option',{name:/原任务/}).click();assert.match(await page.getByRole('textbox',{name:'向智能助手提问'}).inputValue(),/@原任务\(text-fixture\)/)
  await page.keyboard.press('Escape');assert.equal(await panel.count(),0);await page.keyboard.press('Control+j');await panel.waitFor();await page.getByRole('textbox',{name:'向智能助手提问'}).focus();await page.keyboard.press('Control+j');assert.equal(await panel.count(),0);await page.keyboard.press('Control+j');await panel.waitFor()
  let releaseCreation
  const creating = new Promise(resolve => { createStarted = resolve }); createGate = new Promise(resolve => { releaseCreation = resolve })
  const previousMessages = agentRequests.filter(path => path.endsWith('/messages')).length
  await panel.getByRole('textbox',{name:'向智能助手提问'}).fill('创建期间停止');await panel.getByRole('button',{name:'发送',exact:true}).click();await creating
  await panel.getByRole('button',{name:'停止',exact:true}).click();releaseCreation();await panel.getByRole('button',{name:'发送',exact:true}).waitFor()
  assert.equal(agentRequests.filter(path => path.endsWith('/messages')).length,previousMessages);results.push('stop during thread creation prevents model request')
  await page.locator('[data-node-id="text-fixture"]').click();await panel.getByText(/当前画布.*已选 1 个任务：原任务/).waitFor()
  await panel.getByRole('button',{name:'移除页面上下文'}).click();assert.equal(await panel.getByRole('button',{name:'移除页面上下文'}).count(),0);await panel.getByRole('button',{name:'新对话',exact:true}).click();results.push('context bar shows selected task and can be removed')
  await page.getByRole('textbox', { name: '向智能助手提问' }).fill('怎么连接任务？'); await page.getByRole('button', { name: '发送', exact: true }).click()
  await panel.getByRole('link', { name: '连接任务', exact: true }).waitFor(); assert.match(await panel.innerText(), /0\.000012/)
  await panel.getByRole('navigation', { name: '对话列表', exact: true }).getByRole('button', { name: '文档帮助' }).first().waitFor(); results.push('floating window lists saved conversations in the left column')
  assert.equal(await panel.getByRole('button', { name: '查找使用文档', exact: true }).count(), 1, '本轮步骤只显示一次')
  assert.ok(await panel.evaluate(el => { const chip = [...el.querySelectorAll('button')].find(item => item.textContent.includes('查找使用文档')), link = [...el.querySelectorAll('a')].find(item => item.textContent === '连接任务'); return !!(chip.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING) }), '步骤排在最终回答之前')
  results.push('after the turn ends, steps sit before the final answer and are not duplicated')
  const docsStep = panel.getByRole('button', { name: '查找使用文档', exact: true }); assert.equal(await docsStep.getAttribute('aria-expanded'), 'false'); await docsStep.click(); assert.equal(await docsStep.getAttribute('aria-expanded'), 'true'); await panel.getByText('连接任务和断开连线', { exact: true }).waitFor(); await panel.getByText(/^找到 \d+ 个文档章节：/).waitFor(); await page.screenshot({ path: resolve(artifacts, 'agent-step-detail.png') }); await docsStep.click(); assert.equal(await panel.getByText('连接任务和断开连线', { exact: true }).count(), 0); results.push('read step expands to show arguments and a one-line result summary')
  await page.screenshot({ path: resolve(artifacts, 'agent-dark-floating-1440.png') })
  await panel.getByRole('combobox',{name:'助手模型'}).selectOption('test-qa');assert.equal(await panel.getByRole('button',{name:'操作画布',exact:true}).isDisabled(),true);assert.match(await panel.getByRole('combobox',{name:'助手模型'}).inputValue(),/test-qa/)
  await panel.getByRole('textbox',{name:'向智能助手提问'}).fill('怎么连接任务和断开连线');await panel.getByRole('button',{name:'发送',exact:true}).click();await panel.getByText('仅问答模型文档检索完成。',{exact:true}).waitFor();await panel.getByRole('combobox',{name:'助手模型'}).selectOption('test')
  await page.getByRole('textbox', { name: '向智能助手提问' }).fill('分析当前画布'); await page.getByRole('button', { name: '发送', exact: true }).click()
  await panel.getByText('当前画布共有 1 个任务。', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '操作画布', exact: true }).click()
  await page.getByRole('textbox',{name:'向智能助手提问'}).fill('请修改画布，先等我确认');await page.getByRole('button',{name:'发送',exact:true}).click();await panel.getByText('操作预览',{exact:true}).waitFor();await panel.getByRole('button',{name:'停止',exact:true}).click();await page.getByRole('button',{name:'发送',exact:true}).waitFor();assert.equal(graph.nodes[0].title,'原任务');assert.equal(graph.nodes.length,1);assert.equal(saves.length,0);assert.equal(await panel.getByRole('button',{name:'应用',exact:true}).count(),0)
  await page.getByRole('textbox', { name: '向智能助手提问' }).fill('请修改画布'); await page.getByRole('button', { name: '发送', exact: true }).click()
  await panel.getByText('操作预览', { exact: true }).waitFor(); assert.equal(graph.nodes[0].title, '原任务'); assert.equal(graph.nodes.length, 1); assert.equal(saves.length, 0)
  const previewCard = panel.getByRole('region', { name: '操作预览', exact: true }).last(), zoomText = () => page.evaluate(() => document.querySelector('button[aria-label="缩小"]').nextElementSibling.textContent), savesBeforeLocate = saves.length
  const outline = () => page.locator('[data-node-id="text-fixture"]').evaluate(el => { const style = getComputedStyle(el); return `${style.outlineStyle} ${style.outlineColor} ${style.outlineOffset} ${style.boxShadow}` }), outlineBefore = await outline()
  await previewCard.hover(); await page.waitForFunction(() => document.getElementById('agent-canvas-highlight')?.textContent.includes('[data-node-id="text-fixture"]')); const outlineHover = await outline(); await page.screenshot({ path: resolve(artifacts, 'agent-preview-hover.png') }); assert.notEqual(outlineHover, outlineBefore); assert.match(outlineHover, /^solid .* 6px /)
  await page.mouse.move(150, 150); await page.waitForFunction(() => !document.getElementById('agent-canvas-highlight')); assert.equal(await outline(), outlineBefore)
  await page.getByRole('button', { name: '缩小', exact: true }).click(); await page.getByRole('button', { name: '缩小', exact: true }).click(); assert.notEqual(await zoomText(), '100%')
  await previewCard.getByRole('button', { name: '在画布上定位（1 个任务）', exact: true }).click(); await page.waitForFunction(() => document.querySelector('button[aria-label="缩小"]').nextElementSibling.textContent === '100%')
  const located = await page.evaluate(() => { const node = document.querySelector('[data-node-id="text-fixture"]').getBoundingClientRect(), panel = document.querySelector('section[aria-label="智能助手"]').getBoundingClientRect(), wrap = document.querySelector('[data-canvas-detail]').getBoundingClientRect(); return { dx: Math.abs(node.left + node.width / 2 - (wrap.left + panel.left) / 2), right: node.right, panelLeft: panel.left, top: node.top, bottom: node.bottom, height: wrap.bottom } })
  assert.ok(located.dx < 2 && located.right <= located.panelLeft && located.top >= 0 && located.bottom <= located.height, JSON.stringify(located)); assert.equal(saves.length, savesBeforeLocate); assert.equal(graph.nodes[0].title, '原任务')
  await page.mouse.move(150, 150); await page.waitForFunction(() => !document.getElementById('agent-canvas-highlight')); results.push('preview hover outlines affected tasks; locate fits them into the area the panel does not cover, without saving or editing')
  await page.screenshot({ path: resolve(artifacts, 'agent-command-preview.png') })
  const previousReceipts = agentRequests.filter(path => path.endsWith('/tool-results')).length
  failAppliedReceipt = true
  await panel.getByRole('button', { name: '应用', exact: true }).click(); await panel.getByText('已按确认修改画布。', { exact: true }).waitFor()
  const receiptNotice = panel.getByRole('alert'); await receiptNotice.waitFor(); assert.ok((await receiptNotice.innerText()).startsWith('修改已应用，助手未收到回执。请先核对画布；可停止本轮或撤销。')); assert.equal(agentRequests.filter(path => path.endsWith('/tool-results')).length,previousReceipts+1);results.push('applied edit remains undoable when tool receipt is rejected')
  await page.waitForFunction(() => !!document.querySelector('[data-node-title]') && document.body.textContent.includes('助手修改'))
  assert.equal(graph.nodes.length, 2); assert.equal(graph.nodes.find(node => node.id === 'text-fixture').input, '助手正文'); assert.equal(graph.edges.length, 1); assert.equal(graph.groups.length, 1)
  await page.keyboard.press('Escape');await page.keyboard.press('Control+z');await page.waitForFunction(()=>document.querySelector('[data-node-id="text-fixture"] [data-node-title]')?.textContent.includes('原任务'));assert.equal(await page.locator('[data-node-id]').count(),1)
  await page.keyboard.press('Control+Shift+z');await page.waitForFunction(()=>document.querySelector('[data-node-id="text-fixture"] [data-node-title]')?.textContent.includes('助手修改'));assert.equal(await page.locator('[data-node-id]').count(),2);await page.keyboard.press('Control+j');await panel.waitFor();results.push('Ctrl+Z and redo restore the whole confirmed command group')
  await panel.getByRole('button', { name: '撤销', exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('[data-node-title]')?.textContent.includes('助手修改'))
  for (let i = 0; i < 100 && graph.nodes[0].title !== '原任务'; i++) await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(graph.nodes.length, 1); assert.equal(graph.nodes[0].title, '原任务'); assert.equal(graph.nodes[0].input, '本地正文'); assert.equal(graph.edges.length, 0); assert.equal(graph.groups.length, 0); assert.ok(saves.length >= 2)
  await panel.getByText(/当前画布.*已选 1 个任务：原任务/).waitFor()
  const beforeFocus=await page.locator('[data-node-id="text-fixture"]').boundingBox()
  await panel.getByRole('textbox',{name:'向智能助手提问'}).fill('请定位任务并选择');await panel.getByRole('button',{name:'发送',exact:true}).click();await panel.getByText('操作预览',{exact:true}).waitFor();await panel.getByRole('button',{name:'应用',exact:true}).click();await panel.getByText('已定位并选中任务。',{exact:true}).waitFor()
  assert.notEqual(Math.round((await page.locator('[data-node-id="text-fixture"]').boundingBox()).y),Math.round(beforeFocus.y))
  await panel.getByRole('button',{name:'撤销',exact:true}).click();await page.waitForFunction(expected=>Math.round(document.querySelector('[data-node-id="text-fixture"]').getBoundingClientRect().y)===expected,Math.round(beforeFocus.y));results.push('focus and selection alone support one-step undo with viewport restored')
  await panel.getByRole('textbox',{name:'向智能助手提问'}).fill('分析当前画布');await panel.getByRole('button',{name:'发送',exact:true}).click();await panel.getByText('当前画布共有 1 个任务。',{exact:true}).last().waitFor()
  const canvasWidth = () => page.locator('[data-canvas-detail]').evaluate(el => el.getBoundingClientRect().width), widthBeforeDock = await canvasWidth()
  await panel.getByRole('button', { name: '停靠', exact: true }).click(); await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished))); const dock = await panel.boundingBox(); assert.deepEqual(await rect(), [1008, 12, 420, 876]); assert.equal(await canvasWidth(), widthBeforeDock, '停靠覆盖在画布上层，不挤占画布')
  assert.equal(await panel.getByRole('button', { name: '对话历史', exact: true }).isVisible(), true); assert.equal(await panel.getByRole('navigation', { name: '对话列表', exact: true }).count(), 0)
  await page.mouse.move(dock.x + 3, dock.y + 300); await page.mouse.down(); await page.mouse.move(dock.x - 57, dock.y + 300, { steps: 3 }); await page.mouse.up(); assert.deepEqual(await rect(), [948, 12, 480, 876])
  await panel.getByRole('button', { name: /^调整助手宽度/ }).focus(); await page.keyboard.press('ArrowLeft'); assert.deepEqual(await rect(), [932, 12, 496, 876]); results.push('docked panel overlays the canvas without resizing it; left edge (mouse or arrow keys) adjusts width')
  assert.ok(await page.locator('[data-node-id="text-fixture"]').count()); await page.screenshot({ path: resolve(artifacts, 'agent-dark-docked-1440.png') })
  await page.keyboard.press('Escape'); assert.equal(await panel.count(), 0); await page.keyboard.press('Control+j'); await panel.waitFor(); await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  await page.setViewportSize({ width: 440, height: 860 }); const mobile = await panel.boundingBox(); assert.equal(mobile.width, 440); assert.equal(mobile.height, 860)
  await panel.getByRole('combobox',{name:'助手模型'}).focus();await page.keyboard.press('Tab');assert.equal(await panel.getByRole('button',{name:'对话历史',exact:true}).evaluate(el=>el===document.activeElement),true);await page.keyboard.press('Shift+Tab');assert.equal(await panel.getByRole('combobox',{name:'助手模型'}).evaluate(el=>el===document.activeElement),true)
  await page.evaluate(() => document.documentElement.dataset.theme = 'light'); await page.screenshot({ path: resolve(artifacts, 'agent-light-drawer-440.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  const previousAgentRequests=agentRequests.length,previousSaves=saves.length
  await page.goto(base+`/?adminView=${owner}#/storyboard-flow`);await page.locator('[data-node-id="text-fixture"]').waitFor();await page.keyboard.press('Control+j');await panel.waitFor()
  assert.equal(await panel.getByRole('button',{name:'操作画布',exact:true}).isDisabled(),true)
  await panel.getByRole('textbox',{name:'向智能助手提问'}).fill('连接任务和断开连线');await panel.getByRole('button',{name:'发送',exact:true}).click();await panel.getByRole('link',{name:'连接任务',exact:true}).waitFor()
  assert.ok(agentRequests.length>previousAgentRequests);assert.equal(saves.length,previousSaves,'readonly preview must not save target canvas');assert.match(await panel.innerText(),/管理员本人费用/)
  results.push('readonly full Q&A uses ask-only owner-scoped APIs and does not modify target canvas')
  await panel.getByRole('button',{name:'助手更多选项'}).click();await panel.getByRole('button',{name:'隐藏悬浮按钮',exact:true}).click();await panel.getByRole('button',{name:'收起助手'}).click();assert.equal(await page.getByRole('button',{name:'智能助手（Ctrl+J）',exact:true}).count(),0);await page.keyboard.press('Control+j');await panel.waitFor()
  assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, [])
  console.log(JSON.stringify({ passed: ['page identity', 'meaningful canvas and panel', 'no overlay', 'no console errors', 'stream + docs tool + linked answer', 'floating 880x495 free resize', 'docked overlay 420x876', 'mobile 440x860', 'Ctrl+J and Esc', 'dark and light'], toolResults: results, artifacts }, null, 2))
} catch(error) { for(const context of browser.contexts())for(const page of context.pages())await page.screenshot({path:resolve(artifacts,'agent-failure.png')}).catch(()=>{});throw error }
finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
