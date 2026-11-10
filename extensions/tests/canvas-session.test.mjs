import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { randomUUID } from 'node:crypto'
import { canvasSessionPage } from '../doubao-browser/canvas-session-page.js'

const url = 'https://www.doubao.com/chat/38452514383369474'
function metadataFactory() { return { url: "/im/conversation/info", uplinkKey: 'get_conv_info_uplink_body', downlinkKey: 'get_conv_info_downlink_body' } }
function harness(response = { code: 712017001 }, options = {}) {
  const requests = [], env = { account: 'one', now: 1000, response, login: false, captcha: false }
  const api = async (...args) => { requests.push(args); return typeof env.response === 'function' ? env.response() : env.response }
  const exports = { renamedExport: api }
  const require = id => id === 'NE' ? { a: () => env.account } : exports
  require.m = { changedBuildID: metadataFactory }
  if (options.ambiguous) exports.otherFunction = () => assert.fail('ambiguous API must not run')
  const element = { getClientRects: () => [1], getAttribute: () => '', innerText: '登录' }
  const context = vm.createContext({
    location: { href: url }, crypto: { randomUUID },
    Date: { now: () => env.now }, setTimeout: (fn, delay) => setTimeout(fn, Math.min(delay, 10)), clearTimeout,
    getComputedStyle: () => ({ visibility: 'visible' }),
    document: { querySelectorAll: selector => selector.includes('captcha') ? (env.captcha ? [element] : []) : (env.login ? [element] : []) },
    __LOADABLE_LOADED_CHUNKS__: Object.assign([], { push: entry => entry[2](require) }),
  })
  const probe = vm.runInContext(`(${canvasSessionPage.toString()})`, context)
  return { requests, env, context, require, call: async (sessionURL = url) => JSON.parse(JSON.stringify(await probe({ sessionURL }))) }
}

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
  h.require.m = { anotherBuild: metadataFactory }
  await h.call(); assert.equal(h.requests.length, 4)
})
