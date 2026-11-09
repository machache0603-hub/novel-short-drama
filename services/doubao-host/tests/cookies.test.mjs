import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseCookies, sessionSummary } from '../cookies.mjs'
import { ProfileStore } from '../store.mjs'
import { Sessions } from '../sessions.mjs'
import { createSupervisor } from '../server.mjs'

const id = 'c'.repeat(24), other = 'd'.repeat(24), origin = 'https://canvas.example.com'
const cookie = { name: 'sessionid', value: 'test-only-cookie-never-real', domain: '.doubao.com', path: '/', httpOnly: true, secure: true, sameSite: 'no_restriction', session: false, expirationDate: 2000000000 }
const config = id => ({ origin, deviceId: id, token: `bv.pool.${id}.${'0'.repeat(64)}`, scope: 'pool' })
const fractionalCookie = { ...cookie, expirationDate: 1795749357.270474 }
const assertTimestamps = summary => {
  for (const field of ['expiresAt', 'updatedAt', 'checkedAt', 'nextCheckAt']) assert.equal(Number.isSafeInteger(summary[field]), true, `${field} must fit the backend integer timestamp contract`)
}

test('Cookie-Editor, Playwright and header inputs preserve semantics and reject foreign or ambiguous input', () => {
  const parsed = parseCookies([cookie]).cookies[0]
  assert.equal(parsed.sameSite, 'None'); assert.equal(parsed.expires, cookie.expirationDate); assert.equal(parsed.httpOnly, true)
  assert.deepEqual(parseCookies({ cookies: [parsed] }).cookies, [parsed])
  assert.equal(parseCookies('sessionid=abc==; sid_tt=def').cookies[0].value, 'abc==')
  assert.equal(parseCookies([{ ...cookie, hostOnly: true, session: true }]).cookies[0].domain, 'doubao.com')
  assert.equal(parseCookies([{ ...cookie, session: true }]).cookies[0].expires, undefined)
  assert.equal(parseCookies([{ ...cookie, expirationDate: 1 }]).expiresAt, 1000, '过期不是格式错误，交给登录检查判断')
  for (const invalid of [[{ ...cookie, domain: 'doubao.com.evil.test' }], [{ ...cookie, domain: '.bytedance.com' }], [{ ...cookie, path: '/' + '\r\n' }], [cookie, cookie], [{ ...cookie, expirationDate: 'tomorrow' }], [{ ...cookie, partitionKey: { topLevelSite: 'https://evil.test' } }], 'sessionid=a\nother=b', [], 'a=' + 's'.repeat(300000)]) assert.throws(() => parseCookies(invalid))
})

test('fractional Cookie expiry keeps browser precision and returns integer millisecond metadata', () => {
  const parsed = parseCookies([fractionalCookie])
  assert.equal(parsed.cookies[0].expires, fractionalCookie.expirationDate)
  assert.equal(parsed.expiresAt, 1795749357270)
  // 已经保存的旧摘要也必须可读，不能让一个小数时间戳阻断整个账号池。
  const old = sessionSummary({ expiresAt: fractionalCookie.expirationDate * 1000 })
  assertTimestamps(old)
  assert.equal(old.expiresAt, 1795749357270)
  for (const expiresAt of [undefined, null, -1, NaN, Infinity]) assert.equal(sessionSummary({ expiresAt }).expiresAt, 0)
})

test('Cookie replacement is durable, revision checked, idempotent and removes old browser state only for its account', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'doubao-cookies-'))
  try {
    const store = new ProfileStore(root); await store.init(); await store.save(id, config(id)); await store.save(other, config(other))
    const sessions = new Sessions(store)
    await mkdir(path.join(store.directory(id), 'browser')); await writeFile(path.join(store.directory(id), 'browser', 'old-session'), 'old')
    await mkdir(path.join(store.directory(other), 'browser'))
    const value = { cookies: [cookie], requestId: 'request-cookie-first-12345', revision: 0 }
    let stopped = 0
    const first = await sessions.replace(id, value, async () => { stopped++ })
    assert.equal(first.status, 'unchecked'); assert.equal(first.checkRequested, true); assert.equal(first.revision, 1)
    await assert.rejects(stat(path.join(store.directory(id), 'browser')), { code: 'ENOENT' })
    await stat(path.join(store.directory(other), 'browser'))
    assert.equal(JSON.stringify(first).includes(cookie.value), false)
    assert.deepEqual(await sessions.replace(id, value, async () => { stopped++ }), first)
    assert.equal(stopped, 1)
    await assert.rejects(sessions.replace(id, { ...value, cookies: 'sessionid=changed' }, async () => {}), { code: 'cookie_conflict' })
    await assert.rejects(sessions.replace(id, { ...value, requestId: 'request-cookie-second-1234' }, async () => {}), { code: 'cookie_conflict' })
    await assert.rejects(sessions.validate([cookie], other), { code: 'cookie_duplicate' })
    await sessions.checking(id); await sessions.finish(id, 'network_error')
    const recovered = new Sessions(new ProfileStore(root))
    const saved = await recovered.load(id)
    assert.equal(saved.status, 'network_error'); assert.equal(saved.cookies[0].value, cookie.value)
    assert.equal(saved.nextCheckAt - saved.checkedAt, 5 * 60000)
    await recovered.finish(id, 'valid')
    assert.equal(sessionSummary(await recovered.load(id)).status, 'valid')
    if (process.platform !== 'win32') assert.equal((await stat(path.join(store.directory(id), 'session.json'))).mode & 0o777, 0o600)
  } finally { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^doubao-cookies-/); await rm(root, { recursive: true, force: true }) }
})

test('supervisor exports cookies only through explicit endpoint, idle checks never submit, management lease blocks replacement', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'doubao-cookies-'))
  const store = new ProfileStore(root); await store.init(); await store.save(id, config(id))
  let checked = 0
  const runtime = { active: null, error: new Map(), ready: async () => true, start: async function(id) { this.active = { id, context: {}, clients: new Set() } }, stop: async function() { this.active = null }, checkSession: async () => { checked++; return { status: 'expired' } } }
  const supervisor = await createSupervisor({ origin }, runtime, store)
  await new Promise(resolve => supervisor.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${supervisor.server.address().port}`
  const call = async (method, url, value) => { const r = await fetch(base + url, { method, body: value === undefined ? undefined : JSON.stringify(value) }); return { status: r.status, body: await r.json() } }
  try {
    const value = { cookies: [fractionalCookie], revision: 0, requestId: 'request-cookie-http-12345' }
    const imported = await call('PUT', `/profiles/${id}/cookies`, value)
    assert.equal(imported.status, 200); assert.equal(checked, 0)
    assertTimestamps(imported.body.session)
    const sessions = new Sessions(store)
    const legacy = await sessions.load(id)
    legacy.expiresAt = fractionalCookie.expirationDate * 1000
    await sessions.save(id, legacy)
    assertTimestamps((await call('GET', '/status')).body.profiles[0].session)
    const editable = (await call('GET', `/profiles/${id}/cookies`)).body
    assertTimestamps(editable)
    assert.equal(editable.cookies[0].expires, fractionalCookie.expirationDate)
    const retried = (await call('PUT', `/profiles/${id}/cookies`, value)).body.session
    assertTimestamps(retried); assert.equal(retried.revision, 1, '旧回执恢复复用原账号版本')
    assert.equal((await call('POST', `/profiles/${id}/check`)).status, 200); assert.equal(checked, 0)
    assert.equal((await call('POST', `/profiles/${id}/check-now`)).body.session.status, 'expired'); assert.equal(checked, 1)
    assert.equal(runtime.active, null, '为检查冷启动的浏览器完成后释放内存')
    await runtime.start(id)
    assert.equal((await call('POST', `/profiles/${id}/check-now`)).body.session.status, 'expired')
    assert.ok(runtime.active, '已有浏览器的正常检查不会停止它')
    runtime.checkSession = async () => ({ status: 'expired', recycleBrowser: true, cleanupReason: 'close_page' })
    assert.equal((await call('POST', `/profiles/${id}/check-now`)).body.session.status, 'expired')
    assert.equal(runtime.active, null, '检查页清理失败时回收浏览器，不改写已确认的登录结果')
    runtime.checkSession = async () => ({ status: 'valid', cookies: [{ name: 'invalid', value: 'fixture-only', domain: 'outside.invalid' }] })
    assert.equal((await call('POST', `/profiles/${id}/check-now`)).body.session.status, 'network_error')
    assert.equal(runtime.active, null, 'Cookie 回写异常同样收尾，不永久保留 checking')
    assert.equal((await sessions.load(id)).cookies[0].value, fractionalCookie.value, '异常不得覆盖原 Cookie')
    runtime.checkSession = async () => ({ status: 'expired' })
    await call('POST', `/profiles/${id}/check-now`)
    const status = await call('GET', '/status')
    assert.equal(status.body.profiles[0].session.status, 'expired'); assert.equal(JSON.stringify(status).includes(cookie.value), false)
    assert.equal((await call('GET', `/profiles/${id}/cookies`)).body.cookies[0].value, cookie.value)
    supervisor.leases.open(id, 1)
    assert.equal((await call('POST', `/profiles/${id}/check-now`)).body.code, 'busy')
    assert.equal((await call('PUT', `/profiles/${id}/cookies`, { cookies: [cookie], revision: 1, requestId: 'request-cookie-replace-12345' })).body.code, 'busy')
  } finally { await supervisor.close(); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^doubao-cookies-/); await rm(root, { recursive: true, force: true }) }
})

test('进程重启恢复遗留检查，保留 Cookie 和版本，不重排已完成检查', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'doubao-cookies-'))
  const store = new ProfileStore(root); await store.init(); await store.save(id, config(id)); await store.save(other, config(other))
  try {
    const sessions = new Sessions(store)
    await sessions.save(id, { revision: 7, source: 'cookie', cookies: [cookie], status: 'checking', checkedAt: 123, checkRequested: false })
    await sessions.save(other, { status: 'valid', checkedAt: 456 })
    await sessions.recoverChecks()
    const recovered = await sessions.load(id)
    assert.equal(recovered.status, 'network_error'); assert.equal(recovered.checkRequested, true)
    assert.equal(recovered.revision, 7); assert.equal(recovered.checkedAt, 123); assert.deepEqual(recovered.cookies, [cookie])
    assert.deepEqual(await sessions.load(other), { status: 'valid', checkedAt: 456 })
  } finally { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^doubao-cookies-/); await rm(root, { recursive: true, force: true }) }
})
