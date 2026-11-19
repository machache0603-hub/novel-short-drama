// Browser plugin not available. 仅使用 loopback 夹具和本地构建产物，不调用真实生成或模型。
// 覆盖画布浮层：右上角无常驻按钮、Ctrl/⌘+K 命令窗口、按需搜索、隐藏界面、选区操作条、余额提醒与智能助手入口。
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'
const root = fileURLToPath(new URL('../dist', import.meta.url)), artifacts = resolve(tmpdir(), 'novel-canvas-chrome-qa')
mkdirSync(artifacts, { recursive: true })
const owner = 99896, workflowId = 'wf_chrome_fixture', errors = [], consoleErrors = [], checks = [], saves = []
let available = '0'
// 余额推送：与后端一致，连上先发当前余额，之后由 pushWallet 模拟服务器在余额变动时推送。
const walletStreams = new Set(), walletReads = []
const walletEvent = () => `event: balance\ndata: ${JSON.stringify({ available, held: '0.000000', balance: available, unpricedReviewCount: 0, currency: 'CNY' })}\n\n`
const pushWallet = () => { for (const stream of walletStreams) stream.write(walletEvent()) }
const node = (id, title, x, y) => ({ id, title, role: 'work', io: false, icon: 'custom', x, y, model: 'test', input: `${title}正文`, instructions: '', reads: [], writes: [] })
const graph = { id: workflowId, name: '浮层验收', updatedAt: '2026-11-16T00:00:00Z', nodes: [node('first', '第一个任务', 520, 260), node('second', '第二个任务', 900, 260), node('third', '第三个任务', 1240, 120)], edges: [], groups: [] }
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ code: 0, data })) }
    let body = {}; if (req.method !== 'GET') { const chunks = []; for await (const c of req) chunks.push(c); if (chunks.length) body = JSON.parse(Buffer.concat(chunks)) }
    if (path.startsWith('/api/')) {
      if ((path === `/api/workflows/${workflowId}` || path === `/api/workflows/${workflowId}/canvas`) && req.method === 'PUT') { saves.push(body); Object.assign(graph, body); return json(null) }
      if (req.method !== 'GET' && !path.endsWith('/media-manifest')) throw Error('Unexpected mutation ' + path)
      if (path === '/api/users/me') return json({ id: owner, nickname: '验收用户', role: 'user' })
      if (path === '/api/workflows') return json([{ id: workflowId, name: graph.name, nodeCount: graph.nodes.length }])
      if (path === `/api/workflows/${workflowId}/canvas` || path === `/api/workflows/${workflowId}`) return json({ workflow: graph, historyIndexed: true })
      if (path === '/api/agent/skills') return json({ available: '100', models: [{ ref: 'test', name: '验收模型', source: 'platform', capabilities: { tools: true }, inputPrice: '1', outputPrice: '2' }], defaultModel: 'test', skills: [], tools: [], costLimitMicros: 1000000 })
      if (path === '/api/agent/threads') return json([])
      if (path === '/api/billing/settlements') return json({ list: [], page: 1, pageSize: 20, total: 0 })
      if (path.endsWith('/image-models')) return json({ list: [] })
      if (path.endsWith('/video-models')) return json({ list: [], protocols: [] })
      if (path.endsWith('/task-defaults')) return json({ revision: 0, items: {} })
      if (path === '/api/wallet/events') { res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' }); res.write('retry: 2000\n\n' + walletEvent()); walletStreams.add(res); req.on('close', () => walletStreams.delete(res)); return }
      if (path === '/api/wallet') { walletReads.push(Date.now()); return json({ available, balance: available, currency: 'CNY', entries: [], charges: [] }) }
      return json([])
    }
    const file = resolve(root, path === '/' ? 'index.html' : path.slice(1)); assert.ok(file.startsWith(root + sep) && existsSync(file))
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' })[extname(file)] || 'application/octet-stream'); res.end(readFileSync(file))
  } catch (e) { errors.push(e.stack); res.statusCode = 500; res.end('Fixture failure') }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch({ channel: 'chrome', headless: true })
const until = async (check, label, timeout = 8000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await check()) return; await new Promise(r => setTimeout(r, 50)) } throw Error('Timed out: ' + label) }
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addInitScript(({ owner, workflowId }) => { localStorage.setItem('mojian-flow-last-wf:user:' + owner, workflowId); localStorage.setItem('mojian-theme', 'dark') }, { owner, workflowId })
  const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  const shot = async name => { await page.waitForTimeout(260); await page.screenshot({ path: resolve(artifacts, `${name}.png`) }) }
  await page.goto(base + '/#/storyboard-flow'); await page.locator('[data-node-id="first"]').waitFor()
  assert.equal(await page.title(), '漫剧造梦场'); assert.ok(page.url().endsWith('#/storyboard-flow')); assert.equal(await page.locator('vite-error-overlay').count(), 0)

  const launcher = page.getByRole('button', { name: '智能助手（Ctrl+J）', exact: true })
  const editor = page.getByRole('region', { name: '编辑任务 第一个任务', exact: true })
  const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
  const corner = ({ width, height }) => ({ x: width - 64, y: height - 64, width: 44, height: 44 })
  const putEditorInCorner = () => editor.evaluate(el => {
    el.style.translate = ''
    const rect = el.getBoundingClientRect()
    el.style.translate = `${innerWidth - rect.right - 12}px ${innerHeight - rect.bottom - 12}px`
  })
  const start = corner(page.viewportSize())
  assert.deepEqual(await launcher.boundingBox(), start)
  await page.locator('[data-node-id="first"]').click(); await editor.waitFor()
  assert.equal(overlaps(start, await editor.boundingBox()), false, '居中的编辑栏留出右下角')
  await launcher.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  assert.deepEqual(await launcher.boundingBox(), start, '选中任务打开未遮挡的编辑栏，按钮仍在右下角')
  await putEditorInCorner()
  await until(async () => {
    const button = await launcher.boundingBox(), panel = await editor.boundingBox()
    return overlaps(start, panel) && !!button && button.y === start.y && button.x < start.x && !overlaps(button, panel)
  }, 'desktop launcher moves left along the bottom edge')
  await shot('agent-launcher-avoid-desktop')

  await page.setViewportSize({ width: 390, height: 844 })
  await until(async () => (await editor.boundingBox()).width < 390, 'editor follows narrow viewport')
  const narrow = corner(page.viewportSize())
  await putEditorInCorner()
  await until(async () => {
    const button = await launcher.boundingBox(), panel = await editor.boundingBox()
    return overlaps(narrow, panel) && !!button && button.x === narrow.x && button.y < narrow.y && button.y >= 0 && !overlaps(button, panel)
  }, 'narrow launcher fits just above the editor')
  await shot('agent-launcher-avoid-narrow')
  await page.keyboard.press('Escape'); await editor.waitFor({ state: 'hidden' })
  assert.deepEqual(await launcher.boundingBox(), narrow, '编辑栏收起后恢复右下角')
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.deepEqual(await launcher.boundingBox(), start)
  checks.push('选中任务时助手按钮保持右下角，有实际重叠时在桌面沿底部避让、窄屏就近上移，关闭编辑栏后归位')
  // 后续多选用例从未选中任务的画布开始。
  await page.reload(); await page.locator('[data-node-id="first"]').waitFor()

  // 右上角没有余额徽标、更多菜单、主题按钮和常驻搜索框
  assert.equal(await page.getByRole('button', { name: '我的余额', exact: true }).count(), 0)
  assert.equal(await page.getByLabel('更多画布操作', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: /切换到(浅色|暗色)模式/ }).count(), 0)
  assert.equal(await page.getByRole('searchbox', { name: '搜索任务', exact: true }).count(), 0)
  const topRight = await page.evaluate(() => { const hits = []; for (let y = 8; y <= 120; y += 8) for (let x = innerWidth - 260; x < innerWidth - 4; x += 8) { const e = document.elementFromPoint(x, y); if (e?.closest('button,input,select,[role=toolbar],[data-canvas-chrome],[role=search]')) hits.push([x, y, e.outerHTML.slice(0, 80)]) } return hits })
  assert.deepEqual(topRight, [], 'top-right corner must stay free for task blocks')
  checks.push('top-right corner has no balance badge, more menu, theme toggle or search box')

  // 左上角浮动条只有画布切换、运行状态与保存失败提醒：不显示余额提醒和 Ctrl K 按钮（余额在命令窗口与助手账户菜单中）
  const bar = page.getByLabel('画布顶部工具栏', { exact: true })
  assert.equal(await bar.getByRole('button', { name: /余额不足|账单待核对/ }).count(), 0)
  assert.equal(await bar.getByRole('button', { name: /打开画布操作/ }).count(), 0, '有键盘的设备不显示操作按钮'); assert.equal(await bar.locator('kbd').count(), 0)
  const wallet = page.getByRole('dialog', { name: '我的余额', exact: true })
  checks.push('top-left bar shows no balance chip and no Ctrl K button even when the balance is empty')
  await shot('chrome-dark-1440')

  // Ctrl+K 命令窗口：分组、筛选、键盘执行
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: '画布命令', exact: true }); await palette.waitFor()
  const input = palette.getByRole('combobox', { name: '搜索画布操作', exact: true })
  assert.equal(await input.evaluate(el => el === document.activeElement), true)
  for (const group of ['视图', '任务', '生成设置', '画布与账户']) await palette.getByRole('group', { name: group, exact: true }).waitFor()
  assert.ok(await palette.getByRole('option').count() >= 18)
  const walletOption = palette.getByRole('option', { name: '我的余额', exact: true })
  assert.match(await walletOption.innerText(), /¥0\.00 · 余额不足/)
  await shot('palette-dark-1440')
  await input.fill('整理'); await palette.getByRole('option', { name: '整理任务块', exact: true }).waitFor(); assert.equal(await walletOption.count(), 0)
  await input.fill('没有这个操作'); await palette.getByText('没有匹配的操作，换个说法试试', { exact: true }).waitFor()
  await page.keyboard.press('Escape'); assert.equal(await input.inputValue(), ''); assert.equal(await palette.count(), 1)
  await input.fill('浅色'); await page.keyboard.press('Enter'); assert.equal(await palette.count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light')
  await page.keyboard.press('Control+k'); await palette.waitFor(); await page.keyboard.press('Control+k'); assert.equal(await palette.count(), 0)
  checks.push('Ctrl+K palette lists grouped commands, filters, Enter runs the active command, Esc clears then closes, Ctrl+K toggles')

  await page.keyboard.press('Control+k'); await palette.getByRole('option', { name: '我的余额', exact: true }).click(); await wallet.waitFor()
  await wallet.getByRole('button', { name: '关闭余额面板', exact: true }).click()
  // 充值后由服务器推送新余额，不靠定时读取：推送前后都没有新的完整钱包读取（打开面板时的读取除外）。
  const readsBeforeTopUp = walletReads.length
  assert.ok(walletStreams.size >= 1, '画布页保持一条余额推送连接')
  available = '100'; pushWallet()
  await until(async () => { await page.keyboard.press('Control+k'); const text = await palette.getByRole('option', { name: '我的余额', exact: true }).innerText(); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); return !/余额不足/.test(text) }, 'palette balance updates after pushed top-up', 3000)
  assert.equal(walletReads.length, readsBeforeTopUp, '余额更新来自推送，不再定时读取完整钱包')
  checks.push('wallet opens from the palette; the palette balance updates as soon as the server pushes the new balance (no polling)')

  await page.keyboard.press('Control+k'); await palette.getByRole('option', { name: '重命名画布…', exact: true }).click()
  const name = palette.getByRole('textbox', { name: '画布名称', exact: true }); assert.equal(await name.inputValue(), '浮层验收')
  await name.fill('浮层验收（改名）'); await page.keyboard.press('Enter'); assert.equal(await palette.count(), 0)
  await until(() => saves.some(save => save.name === '浮层验收（改名）'), 'rename saved')
  checks.push('rename runs inside the palette and saves the canvas name')

  // Ctrl+F 呼出搜索，Esc 清空并收起
  await page.keyboard.press('Control+f')
  const search = page.getByRole('searchbox', { name: '搜索任务', exact: true }); await search.waitFor(); assert.equal(await search.evaluate(el => el === document.activeElement), true)
  await search.fill('第二'); await page.getByRole('button', { name: /第二个任务/ }).first().waitFor()
  await shot('search-light-1440')
  await page.keyboard.press('Escape'); assert.equal(await search.count(), 0)
  checks.push('Ctrl+F opens the task search on demand; Esc clears and hides it')

  // 选中两个任务时底部出现选区操作条
  const selectionBar = page.getByRole('toolbar', { name: '选区操作', exact: true })
  await page.locator('[data-node-id="first"] [data-node-title]').click({ modifiers: ['Control'] })
  assert.equal(await selectionBar.count(), 0)
  await page.locator('[data-node-id="second"] [data-node-title]').click({ modifiers: ['Control'] })
  await selectionBar.waitFor(); assert.match(await selectionBar.innerText(), /已选 2 个任务/)
  await shot('selection-light-1440')
  await selectionBar.getByRole('button', { name: '创建分组', exact: true }).click()
  await until(() => saves.some(save => save.groups?.length === 1 && save.groups[0].nodeIds.length === 2), 'group saved')
  checks.push('selection toolbar appears for two or more tasks and creates a group')

  await page.mouse.click(760, 720); await until(async () => await selectionBar.count() === 0, 'selection cleared by clicking blank canvas')
  const marquee = page.getByRole('button', { name: '框选任务', exact: true })
  await marquee.click(); assert.equal(await marquee.getAttribute('aria-pressed'), 'true')
  await selectionBar.getByText('拖动鼠标框选任务', { exact: true }).waitFor()
  await selectionBar.getByRole('button', { name: '退出框选', exact: true }).click(); assert.equal(await marquee.getAttribute('aria-pressed'), 'false')
  checks.push('marquee tool lives in the left rail and can be exited from the selection toolbar')

  // Ctrl+\ 隐藏 / 恢复界面
  await page.keyboard.press('Control+Backslash')
  await until(async () => !(await bar.isVisible()) && !(await page.getByRole('navigation', { name: '画布创建工具' }).isVisible()) && !(await page.getByRole('button', { name: '智能助手（Ctrl+J）', exact: true }).isVisible()), 'chrome hidden')
  await page.keyboard.press('Control+k'); await palette.getByRole('option', { name: '显示界面', exact: true }).click()
  await bar.waitFor(); await page.getByRole('button', { name: '居中显示全部任务', exact: true }).waitFor()
  checks.push('Ctrl+\\ hides the top-left bar, tool rail, zoom bar and agent launcher; the palette restores them')

  // 命令窗口打开智能助手
  await page.locator('[data-node-id="third"] [data-node-title]').click({ modifiers: ['Control'] })
  await page.keyboard.press('Control+k'); await palette.getByRole('option', { name: '智能助手', exact: true }).click()
  const agent = page.getByRole('region', { name: '智能助手', exact: true }); await agent.waitFor()
  await agent.getByRole('heading', { name: /^(早上好|中午好|下午好|晚上好|夜深了)/ }).waitFor()
  await shot('agent-empty-light-1440')
  await agent.getByRole('button', { name: /^分析选中的 1 个任务/ }).waitFor()
  await agent.getByRole('button', { name: /^助手模式：/ }).click(); await agent.getByRole('menuitemradio', { name: '操作画布', exact: true }).click(); const example = agent.getByRole('button', { name: /^把选中的 1 个任务整理并分组/ }); await example.waitFor(); await agent.getByRole('button', { name: /^整理画布并定位到失败的任务/ }).waitFor()
  await example.click(); assert.equal(await agent.getByRole('textbox', { name: '向智能助手提问', exact: true }).inputValue(), '把选中的 1 个任务整理并分组')
  await page.locator('[data-node-id="third"] [data-node-title]').click({ modifiers: ['Control'] }); await until(async () => await example.count() === 0, 'examples return to defaults after deselecting'); assert.equal(await agent.getByRole('button', { name: /^整理画布并定位到失败的任务/ }).count(), 1)
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' }); await shot('agent-empty-dark-1440')
  // 最后一次点的是画布（Ctrl+点击任务）：Esc 交给画布，不关闭助手；回到助手输入框后 Esc 才关闭。
  await page.keyboard.press('Escape'); assert.equal(await agent.count(), 1, '在画布上按 Esc 不关闭助手')
  await agent.getByRole('textbox', { name: '向智能助手提问', exact: true }).click(); await page.keyboard.press('Escape'); assert.equal(await agent.count(), 0)
  checks.push('palette opens the agent; empty-state examples follow the mode and the current selection; Esc on the canvas leaves the agent open')

  // 窄屏：浮动条与命令窗口都在视口内，无横向滚动
  await page.setViewportSize({ width: 390, height: 844 })
  const barBox = await bar.boundingBox(); assert.ok(barBox.x >= 0 && barBox.x + barBox.width <= 390)
  await page.keyboard.press('Control+k'); await palette.waitFor(); const box = await palette.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 390)
  await shot('palette-dark-390')
  await page.keyboard.press('Escape'); await page.keyboard.press('Control+f'); await search.waitFor(); const searchBox = await search.boundingBox(); assert.ok(searchBox.y > barBox.y + barBox.height - 1, 'search sits below the top-left bar on narrow screens')
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  checks.push('narrow layout keeps the bar, palette and search inside the viewport without overlap')

  assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, [])
  console.log(JSON.stringify({ passed: checks, artifacts }, null, 2))
} catch (error) { for (const context of browser.contexts()) for (const page of context.pages()) await page.screenshot({ path: resolve(artifacts, 'chrome-failure.png') }).catch(() => {}); throw error }
finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
