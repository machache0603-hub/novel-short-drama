import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { randomUUID } from 'node:crypto'
import { canvasSessionPage } from '../doubao-browser/canvas-session-page.js'
import { installPageRuntime } from '../doubao-browser/page-runtime.js'
import { accountFactory, accountExports } from './page-runtime-fixture.mjs'

const url = 'https://www.doubao.com/chat/38452514383369474'
function metadataFactory() { return { url: "/im/conversation/info", uplinkKey: 'get_conv_info_uplink_body', downlinkKey: 'get_conv_info_downlink_body' } }
function chainFactory() { return { url: "/im/chain/single", uplinkKey: 'pull_singe_chain_uplink_body', downlinkKey: 'pull_singe_chain_downlink_body' } }
const present = { code: 0, data: { conversation_info: { conversation_id: url.split('/').at(-1) } } }
function harness(response = { code: 712017001 }, options = {}) {
  const requests = [], chainRequests = [], env = { account: 'one', now: 1000, response, chain: { code: 712017004 }, login: false, captcha: false, messages: false }
  const api = async (...args) => { requests.push(args); return typeof env.response === 'function' ? env.response() : env.response }
  const exports = { renamedExport: api }
  const chainExports = { renamedChain: async (...args) => { chainRequests.push(args); return typeof env.chain === 'function' ? env.chain() : env.chain } }
  const identity = accountExports(() => env.account)
  const require = id => id === 'changedAccountID' ? identity : id === 'changedChainID' ? chainExports : exports
  require.m = { changedAccountID: accountFactory, changedBuildID: metadataFactory, changedChainID: chainFactory }
  if (options.ambiguous) exports.otherFunction = () => assert.fail('ambiguous API must not run')
  if (options.ambiguousChain) chainExports.otherFunction = () => assert.fail('ambiguous chain API must not run')
  const element = { getClientRects: () => [1], getAttribute: () => '', innerText: '登录' }
  const context = vm.createContext({
    location: { href: url }, crypto: { randomUUID },
    Date: { now: () => env.now }, setTimeout: (fn, delay) => setTimeout(fn, Math.min(delay, 10)), clearTimeout,
    getComputedStyle: () => ({ visibility: 'visible' }),
    document: { querySelectorAll: selector => selector.includes('captcha') ? (env.captcha ? [element] : []) : selector.includes('send_message') ? (env.messages ? [element] : []) : (env.login ? [element] : []) },
    [options.rspack ? 'rspackChunkapp_flow_chat' : '__LOADABLE_LOADED_CHUNKS__']: Object.assign([], { push: entry => entry[2](require) }),
  })
  vm.runInContext(`(${installPageRuntime.toString()})()`, context)
  const probe = vm.runInContext(`(${canvasSessionPage.toString()})`, context)
  return { requests, chainRequests, env, context, require, call: async (sessionURL = url, extra = {}) => JSON.parse(JSON.stringify(await probe({ sessionURL, ...extra }))) }
}

test('正常运行时只核验元数据，复用请求且不重复读取消息链', async () => {
  const h = harness(present)
  const result = await h.call(url, { detailed: true, checkChain: false })
  assert.deepEqual(result, { ok: true, valid: true })
  await h.call(url, { detailed: true, checkChain: false })
  assert.equal(h.requests.length, 1); assert.equal(h.chainRequests.length, 0)
  h.env.now += 15000; await h.call(url, { detailed: true, checkChain: false })
  assert.equal(h.requests.length, 2)
})

test('运行时已确认未就绪时，残留消息外壳不能掩盖明确的失效证据', async () => {
  const h = harness(); h.env.messages = true
  assert.equal((await h.call()).unavailable, undefined)
  assert.equal((await h.call(url, { detailed: true, confirmUnready: true })).reason, 'session_missing')
  const unknown = harness(undefined, { ambiguous: true })
  assert.deepEqual(await unknown.call(url, { detailed: true }), { ok: true, waiting: true, reason: 'session_probe_unavailable' })
  assert.equal(unknown.requests.length, 0)
})

test('missing blank conversation is confirmed by the exact read-only metadata status, using string IDs', async () => {
  const h = harness()
  assert.deepEqual(await h.call(), { ok: true, unavailable: true, reason: 'session_missing' })
  assert.equal(h.requests.length, 1)
  assert.equal(h.requests[0][0].conversation_id, '38452514383369474', 'large IDs must not round through Number')
  assert.deepEqual(Object.keys(h.requests[0][0]).sort(), ['bot_id', 'conversation_id', 'conversation_type', 'ext', 'option'])
  assert.equal(h.requests[0][1].ignoreResponseInterceptors, true, 'no app toast, logout or store side effects')
})

test('success, unknown, permissions, expired login and transient failures never mean missing', async () => {
  for (const code of [0, undefined, 401, 403, 404, 500, 710012002, 'unknown']) {
    const h = harness({ code, msg: '数据不存在' })
    assert.deepEqual(await h.call(), { ok: true, waiting: true }, String(code))
  }
  for (const response of [() => { throw Error('network error') }, () => new Promise(() => {})]) {
    assert.deepEqual(await harness(response).call(), { ok: true, waiting: true })
  }
})

test('page/account changes and visible login or verification cannot clear a canvas cache', async () => {
  for (const state of ['url', 'account', 'login', 'captcha']) {
    const h = harness()
    h.env.response = () => {
      if (state === 'url') h.context.location.href = 'https://www.doubao.com/chat/999'
      if (state === 'account') h.env.account = 'two'
      if (state === 'login') h.env.login = true
      if (state === 'captcha') h.env.captcha = true
      return { code: 712017001 }
    }
    const result = await h.call()
    assert.equal(result.ok, false)
    assert.equal(result.code, state === 'login' ? 'login' : state === 'captcha' ? 'verification' : 'page_changed')
    assert.equal(result.unavailable, undefined)
  }
})

test('untrusted URLs, missing account and ambiguous/changed native contracts do not call metadata', async () => {
  const h = harness()
  for (const bad of [url + '?a=1', url + '#x', 'https://evil.example/chat/1', 'https://www.doubao.com/chat/', 'https://www.doubao.com/chat/999']) assert.equal((await h.call(bad)).ok, false)
  assert.equal(h.requests.length, 0)
  const ambiguous = harness(undefined, { ambiguous: true })
  assert.deepEqual(await ambiguous.call(), { ok: true, waiting: true })
  assert.equal(ambiguous.requests.length, 0)
  h.env.account = ''
  assert.deepEqual(await h.call(), { ok: true, waiting: true })
  h.env.account = 'one'; h.require.m = {}
  assert.deepEqual(await h.call(), { ok: true, waiting: true })
  assert.equal(h.requests.length, 0)
})

test('concurrent/repeated probes share a bounded cache and revalidate after expiry or build/account change', async () => {
  const h = harness()
  await Promise.all([h.call(), h.call(), h.call()])
  assert.equal(h.requests.length, 1)
  h.env.now += 15000
  await h.call(); assert.equal(h.requests.length, 2)
  h.env.account = 'two'
  await h.call(); assert.equal(h.requests.length, 3)
  h.require.m = { changedAccountID: accountFactory, anotherBuild: metadataFactory }
  await h.call(); assert.equal(h.requests.length, 4)
})

test('new rspack page and renamed account module can reject the stale canvas without generating', async () => {
  const h = harness({ code: 712017001 }, { rspack: true })
  assert.deepEqual(await h.call(), { ok: true, unavailable: true, reason: 'session_missing' })
  assert.equal(h.requests.length, 1)
  assert.equal(h.chainRequests.length, 0)
})

test('已存在的空白会话连续两次明确拒绝消息读取，才判断当前不可读取', async () => {
  const h = harness(present)
  assert.deepEqual(await h.call(), { ok: true, waiting: true })
  await Promise.all([h.call(), h.call()])
  assert.equal(h.chainRequests.length, 1, '缓存命中不能算第二次独立证据')
  const [body, options] = h.chainRequests[0]
  assert.equal(body.conversation_id, url.split('/').at(-1))
  assert.equal(body.anchor_index, Number.MAX_SAFE_INTEGER)
  assert.equal(body.limit, 20)
  assert.equal(body.conversation_type, 3)
  assert.equal(options.ignoreResponseInterceptors, true)
  h.env.now += 15000
  assert.deepEqual(await h.call(), { ok: true, unavailable: true, reason: 'session_unreadable' })
  assert.equal(h.chainRequests.length, 2)
})

test('消息读取成功、网络、权限、未知错误或接口歧义不能成为替换画布的证据', async () => {
  for (const chain of [{ code: 0 }, { code: 401 }, { code: 403 }, { code: 712017001 }, { code: 500 }, {}, () => { throw Error('network') }, () => new Promise(() => {})]) {
    const h = harness(present)
    await h.call()
    h.env.chain = chain; h.env.now += 15000
    assert.deepEqual(await h.call(), { ok: true, waiting: true })
    h.env.chain = { code: 712017004 }; h.env.now += 15000
    assert.deepEqual(await h.call(), { ok: true, waiting: true }, '中断后需要重新收集两次明确拒绝')
  }
  for (const options of [{ ambiguousChain: true }, { missing: true }]) {
    const h = harness(present, options)
    if (options.missing) delete h.require.m.changedChainID
    await h.call(); h.env.now += 15000
    assert.deepEqual(await h.call(), { ok: true, waiting: true })
    assert.equal(h.chainRequests.length, 0)
  }
  const mismatch = harness({ code: 0, data: { conversation_info: { conversation_id: '999' } } })
  await mismatch.call(); assert.equal(mismatch.chainRequests.length, 0)
})

test('拒绝证据按账号、地址、时间和模块构建隔离，迟到挂载优先', async () => {
  for (const change of ['account', 'url', 'idle', 'build', 'messages']) {
    const h = harness(present)
    await h.call(); h.env.now += 15000
    if (change === 'account') h.env.account = 'two'
    if (change === 'url') h.context.location.href = 'https://www.doubao.com/chat/999'
    if (change === 'idle') h.env.now += 60000
    if (change === 'build') h.require.m.changedChainID = function () { return chainFactory() }
    if (change === 'messages') h.env.chain = () => { h.env.messages = true; return { code: 712017004 } }
    const result = await h.call()
    assert.equal(result.unavailable, undefined, change)
    if (change === 'url') assert.equal(result.code, 'page_changed')
  }
})
