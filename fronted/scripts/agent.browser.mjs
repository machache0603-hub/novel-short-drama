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
const owner = 99897, workflowId = 'wf_agent_fixture', errors = [], consoleErrors = [], results = [], threads = new Map(), waits = new Map(), saves = []
const graph = { id: workflowId, name: '智能助手验收', updatedAt: '2026-11-16T00:00:00Z', nodes: [{ id: 'text-fixture', title: '原任务', role: 'work', io: false, icon: 'custom', x: 600, y: 350, model: 'test', input: '本地正文', instructions: '', reads: [], writes: [] }], edges: [], groups: [] }
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ code: 0, data })) }
    let body = {}; if (req.method !== 'GET') { const chunks = []; for await (const c of req) chunks.push(c); if (chunks.length) body = JSON.parse(Buffer.concat(chunks)) }
    if (path === '/api/agent/skills') return json({ models: [{ ref: 'test', name: '验收模型', source: 'platform', capabilities: { tools: true }, inputPrice: '1', outputPrice: '2' }], defaultModel: 'test', skills: [{ id: 'canvas-help' }], tools: [{ name: 'docs.search', risk: 'read' }], costLimitMicros: 1000000 })
    if (path === '/api/agent/threads' && req.method === 'POST') { const thread = { id: 'thread-' + threads.size, title: '文档帮助', canvasId: workflowId, messages: [], costMicros: 0 }; threads.set(thread.id, thread); return json(thread) }
    if (path === '/api/agent/threads') return json([...threads.values()])
    const match = /^\/api\/agent\/threads\/([^/]+)(?:\/(.*))?$/.exec(path)
    if (match) {
      const thread = threads.get(match[1]); assert.ok(thread)
      if (!match[2] && req.method === 'GET') return json(thread)
      if (match[2] === 'tool-results') { const resume = waits.get(body.callId); assert.ok(resume, 'unexpected tool result'); waits.delete(body.callId); resume(body.result); return json(null) }
      if (match[2] === 'stop') { return json(null) }
      if (match[2] === 'messages') {
        res.setHeader('Content-Type', 'text/event-stream'); res.setHeader('X-Accel-Buffering', 'no')
        const event = data => res.write(`data: ${JSON.stringify(data)}\n\n`)
        thread.messages.push({ id: 'u-' + thread.messages.length, role: 'user', content: body.content })
        assert.equal(body.page, 'storyboard-flow'); assert.ok(!JSON.stringify(body.context).includes('本地正文'), 'prompt leaked in context')
        const callId = 'call-' + thread.messages.length
        const promise = new Promise(resolve => waits.set(callId, resolve))
        const analyze = body.content.includes('分析'), edit = body.content.includes('修改画布')
        if (edit) assert.equal(body.mode, 'operate')
        const commands = [{ type: 'update_node', id: 'text-fixture', title: '助手修改', input: '助手正文' }, { type: 'create_node', kind: 'work', id: 'new-task', title: '助手新任务', input: '新正文' }, { type: 'connect', from: 'text-fixture', to: 'new-task' }, { type: 'group', ids: ['text-fixture','new-task'], name: '助手分组' }, { type: 'arrange' }]
        event({ type: 'tool_call', runId: 'fixture-run', call: { id: callId, name: edit ? 'canvas.apply_commands' : analyze ? 'canvas.summary' : 'docs.search', arguments: edit ? { commands } : analyze ? {} : { query: '连接任务和断开连线' } }, risk: edit ? 'edit' : 'read' })
        const tool = await promise
        if (edit) { assert.ok(tool.undoId); results.push('confirmed command group returns undoId') }
        else if (analyze) { assert.equal(tool.total, 1); assert.equal(tool.counts.work, 1); assert.ok(!JSON.stringify(tool).includes('本地正文')); results.push('canvas.summary reads metadata without prompts') }
        else { assert.ok(tool.sections?.some(item => item.section === 'ports')); results.push('docs.search returns live guide sections') }
        event({ type: 'tool_result', text: callId })
        const text = edit ? '已按确认修改画布。' : analyze ? '当前画布共有 1 个任务。' : '从连接点拖到目标任务即可连线。查看[连接任务](#/docs?topic=workflow&section=ports)。'
        for (const part of [text.slice(0, 12), text.slice(12)]) event({ type: 'text_delta', text: part })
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
  await context.addInitScript(({ owner, workflowId }) => { localStorage.setItem('mojian-flow-last-wf:user:' + owner, workflowId); localStorage.setItem('mojian-theme', 'dark') }, { owner, workflowId })
  const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  await page.goto(base + '/#/storyboard-flow'); await page.locator('[data-node-id="text-fixture"]').waitFor()
  assert.equal(await page.title(), '漫剧造梦场'); assert.ok(page.url().endsWith('#/storyboard-flow')); assert.equal(await page.locator('vite-error-overlay').count(), 0)
  await page.keyboard.press('Control+j'); const panel = page.getByRole('region', { name: '智能助手', exact: true }); await panel.waitFor()
  const box = await panel.boundingBox(); assert.equal(Math.round(box.width), 400); assert.equal(Math.round(box.height), 640)
  await page.getByRole('textbox', { name: '向智能助手提问' }).fill('怎么连接任务？'); await page.getByRole('button', { name: '发送 ↑', exact: true }).click()
  await panel.getByRole('link', { name: '连接任务', exact: true }).waitFor(); assert.match(await panel.innerText(), /0\.000012/)
  await page.screenshot({ path: resolve(artifacts, 'agent-dark-floating-1440.png') })
  await page.getByRole('textbox', { name: '向智能助手提问' }).fill('分析当前画布'); await page.getByRole('button', { name: '发送 ↑', exact: true }).click()
  await panel.getByText('当前画布共有 1 个任务。', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '操作画布', exact: true }).click()
  await page.getByRole('textbox', { name: '向智能助手提问' }).fill('请修改画布'); await page.getByRole('button', { name: '发送 ↑', exact: true }).click()
  await panel.getByText('操作预览', { exact: true }).waitFor(); assert.equal(graph.nodes[0].title, '原任务'); assert.equal(graph.nodes.length, 1); assert.equal(saves.length, 0)
  await page.screenshot({ path: resolve(artifacts, 'agent-command-preview.png') })
  await panel.getByRole('button', { name: '应用', exact: true }).click(); await panel.getByText('已按确认修改画布。', { exact: true }).waitFor()
  await page.waitForFunction(() => !!document.querySelector('[data-node-title]') && document.body.textContent.includes('助手修改'))
  assert.equal(graph.nodes.length, 2); assert.equal(graph.nodes.find(node => node.id === 'text-fixture').input, '助手正文'); assert.equal(graph.edges.length, 1); assert.equal(graph.groups.length, 1)
  await panel.getByRole('button', { name: '撤销', exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('[data-node-title]')?.textContent.includes('助手修改'))
  for (let i = 0; i < 100 && graph.nodes[0].title !== '原任务'; i++) await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(graph.nodes.length, 1); assert.equal(graph.nodes[0].title, '原任务'); assert.equal(graph.nodes[0].input, '本地正文'); assert.equal(graph.edges.length, 0); assert.equal(graph.groups.length, 0); assert.ok(saves.length >= 2)
  await panel.getByRole('button', { name: '停靠', exact: true }).click(); const dock = await panel.boundingBox(); assert.equal(dock.x, 1020); assert.equal(dock.height, 900)
  assert.ok(await page.locator('[data-node-id="text-fixture"]').count()); await page.screenshot({ path: resolve(artifacts, 'agent-dark-docked-1440.png') })
  await page.keyboard.press('Escape'); assert.equal(await panel.count(), 0); await page.keyboard.press('Control+j'); await panel.waitFor()
  await page.setViewportSize({ width: 440, height: 860 }); const mobile = await panel.boundingBox(); assert.equal(mobile.width, 440); assert.equal(mobile.height, 860)
  await page.evaluate(() => document.documentElement.dataset.theme = 'light'); await page.screenshot({ path: resolve(artifacts, 'agent-light-drawer-440.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, [])
  console.log(JSON.stringify({ passed: ['page identity', 'meaningful canvas and panel', 'no overlay', 'no console errors', 'stream + docs tool + linked answer', 'floating 400x640', 'docked 420x900', 'mobile 440x860', 'Ctrl+J and Esc', 'dark and light'], toolResults: results, artifacts }, null, 2))
} finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
