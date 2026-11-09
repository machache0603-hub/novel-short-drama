import test from 'node:test'
import assert from 'node:assert/strict'
import { checkLogin, isDoubaoPage } from '../login-check.mjs'
import { BrowserRuntime } from '../runtime.mjs'

const options = { timeoutMs: 80, stepMs: 30, cleanupMs: 20, pollMs: 1, polls: 3 }
const never = () => new Promise(() => {})
function fixture({ existing = false, blank = false, status = 'valid' } = {}) {
  const calls = { create: 0, navigate: 0, close: 0, unroute: 0, evaluate: 0, resources: [] }
  const page = { url: () => 'about:blank', isClosed: () => false,
    route: async (_, fn) => {
      for (const kind of ['image','media','font','document','script','stylesheet','fetch']) {
        await fn({ request: () => ({ resourceType: () => kind }), abort: () => calls.resources.push([kind,'abort']), continue: () => calls.resources.push([kind,'continue']) })
      }
    },
    unroute: async () => { calls.unroute++ },
    goto: async () => { calls.navigate++; return { status: () => 200 } },
    evaluate: async () => { calls.evaluate++; return status },
    close: async () => { calls.close++ },
  }
  const oldCanvas = { url: () => 'https://doubao.com/chat/123', isClosed: () => false, goto: () => assert.fail('不能导航已有画布'), evaluate: () => assert.fail('旧头像不能证明当前仍登录'), close: () => assert.fail('不能关闭已有画布') }
  const context = { pages: () => blank ? [page] : existing ? [oldCanvas] : [], newPage: async () => { calls.create++; return page }, cookies: async () => [{ domain: '.doubao.com', value: 'test-only' }, { domain: 'unrelated.example', value: 'ignored' }] }
  return { calls, page, context }
}

test('识别带或不带 www 的豆包页面，拒绝其他来源', () => {
  for (const url of ['https://doubao.com/chat','https://www.doubao.com/chat/?from_login=1']) assert.equal(isDoubaoPage({url:()=>url}),true)
  for (const url of ['http://doubao.com/chat','https://doubao.com.evil.test','about:blank','invalid']) assert.equal(isDoubaoPage({url:()=>url}),false)
})

test('远程登录复用豆包重定向后的页面和启动中的空白页，不创建重复首页', async () => {
  for (const url of ['https://doubao.com/chat', 'https://www.doubao.com/chat', 'about:blank']) {
    let navigated = 0, focused = 0
    const page = { url: () => url, goto: async () => { navigated++ }, bringToFront: async () => { focused++ } }
    const runtime = new BrowserRuntime({}, {})
    runtime.active = { context: { pages: () => [page], newPage: () => assert.fail('已有豆包页或启动页时不能再开首页') } }
    assert.equal(await runtime.navigate('doubao'), page)
    assert.equal(navigated, url === 'about:blank' ? 1 : 0)
    assert.equal(focused, 1)
  }
})

test('用空白页重新检查并撤销资源过滤，不读取旧画布头像或增加重复标签', async () => {
  const { calls, context } = fixture({ blank: true })
  const result = await checkLogin(context, options)
  assert.equal(result.status,'valid'); assert.equal(result.cookies.length,1)
  assert.equal(calls.create,0); assert.equal(calls.close,0); assert.equal(calls.navigate,1); assert.equal(calls.unroute,1)
  assert.deepEqual(calls.resources.filter(x=>x[1]==='abort').map(x=>x[0]),['image','media','font'])
  assert.equal(calls.evaluate,2)
})

test('已有画布保持不动，专用检查页访问服务器后识别失效并关闭', async () => {
  const { calls, context } = fixture({existing:true,status:'expired'})
  assert.equal((await checkLogin(context,options)).status,'expired')
  assert.equal(calls.create,1); assert.equal(calls.close,1); assert.equal(calls.navigate,1)
})

for (const stage of ['route','goto','evaluate','cookies']) test(`检查 ${stage} 不返回时有界结束并保留网络异常语义`, async () => {
  const { context, page, calls } = fixture({blank:stage==='unroute'})
  if (stage==='cookies') context.cookies=never
  else page[stage]=never
  const begin=Date.now(),result=await checkLogin(context,options)
  assert.equal(result.status,'network_error'); assert.ok(Date.now()-begin<1000)
  assert.match(result.reason, /^(resource_filter|navigation|login_dom|cookies)_timeout$/)
  if (!['close','unroute'].includes(stage)) assert.equal(calls.close,1)
})

for (const stage of ['close', 'unroute']) test(`检查结果确认后 ${stage} 卡住，保留登录结果并要求回收浏览器`, async () => {
  const { context, page } = fixture({ blank: stage === 'unroute', status: 'valid' })
  page[stage] = never
  const result = await checkLogin(context, options)
  assert.equal(result.status, 'valid')
  assert.equal(result.recycleBrowser, true)
  assert.equal(result.cleanupReason, stage === 'close' ? 'close_page' : 'clear_filter')
  assert.equal(result.cookies.length, 1)
})

test('新建页面响应迟到时清理该页，不继续导航、不留下悬空检查', async () => {
  const { context, page, calls }=fixture()
  let resolve
  context.newPage=()=>new Promise(done=>{resolve=done})
  assert.equal((await checkLogin(context,options)).status,'network_error')
  resolve(page)
  await new Promise(done=>setTimeout(done,10))
  assert.equal(calls.navigate,0);assert.equal(calls.close,1)
})

test('未知页面保持未知，HTTP 故障不能判作 Cookie 失效', async () => {
  const f=fixture({status:'unknown'})
  assert.equal((await checkLogin(f.context,options)).status,'unknown')
  f.page.goto=async()=>({status:()=>503})
  assert.equal((await checkLogin(f.context,options)).status,'network_error')
})
