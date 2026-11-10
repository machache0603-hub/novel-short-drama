import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { profileID, connection } from '../config.mjs'
import { ProfileStore } from '../store.mjs'
import { Leases, createSupervisor, readBody } from '../server.mjs'
import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import net from 'node:net'

async function cleanTestDirectory(dir) {
  const resolved = path.resolve(dir)
  assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()))
  assert.match(path.basename(resolved), /^doubao-host-(test|http)-[a-zA-Z0-9]+$/)
  await rm(resolved, { recursive: true, force: true })
}

const id = 'a'.repeat(24), other = 'b'.repeat(24), origin = 'https://canvas.example.com'
const config = { origin, deviceId: id, token: `bv.pool.${id}.${'f'.repeat(64)}`, scope: 'pool' }

test('isolated persistent credentials reject traversal, unrelated origin and personal credentials', async () => {
  assert.throws(() => profileID('../a')); assert.throws(() => profileID(id + '/..'))
  assert.throws(() => connection({ ...config, token: 'bv.1.personal' }, id, origin))
  assert.throws(() => connection({ ...config, origin: 'https://evil.example.com' }, id, origin))
  assert.throws(() => connection(config, other, origin))
  const dir = await mkdtemp(path.join(os.tmpdir(), 'doubao-host-test-'))
  try {
    const store = new ProfileStore(dir); await store.init(); await store.save(id, config)
    const recovered = new ProfileStore(dir)
    assert.deepEqual(await recovered.load(id), config)
    assert.deepEqual(await recovered.list(), [id])
    if (process.platform !== 'win32') assert.equal((await stat(path.join(store.directory(id), 'connection.json'))).mode & 0o777, 0o600)
    await store.remove(id); assert.deepEqual(await store.list(), [])
    await store.remove(id); assert.deepEqual(await store.list(), [], 'cleanup response loss can be retried')
  } finally { await cleanTestDirectory(dir) }
})

test('remote control is exclusive, bound to administrator and expires', () => {
  let now = 1000
  const leases = new Leases(() => now)
  const first = leases.open(id, 1)
  assert.throws(() => leases.open(id, 2), { code: 'busy' })
  assert.throws(() => leases.open(other, 1), { code: 'busy' })
  assert.throws(() => leases.refresh(id, 2, first.sessionId), { code: 'lease' })
  assert.throws(() => leases.close(id, 2, first.sessionId), { code: 'lease' })
  const renewed = leases.open(id, 1)
  assert.throws(() => leases.close(id, 1, first.sessionId), { code: 'lease' })
  leases.refresh(id, 1, renewed.sessionId)
  now += 91000
  assert.equal(leases.get(id), null)
  const second = leases.open(other, 2); leases.close(other, 2, second.sessionId)
  assert.equal(leases.get(other), null)
})

test('supervisor preserves profiles, limits runtime to one, rejects unleased desktop and redacts failures', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'doubao-host-http-'))
  const store = new ProfileStore(dir); await store.init()
  const endpoint = process.platform === 'win32' ? `\\\\.\\pipe\\doubao-${randomUUID()}` : path.join(dir, 'vnc.sock')
  const clients = new Set()
  let vnc, now = 1000, navigationFails = false
  const runtime = { active: null, error: new Map(), ready: async () => true,
    start: async function (id) { this.active ??= { id, context: {}, clients: new Set() } },
    desktop: async function () {
      vnc = net.createServer(s => { clients.add(s); s.on('close', () => clients.delete(s)); s.write('RFB 003.008\n'); s.on('data', b => s.write(b)) })
      await new Promise(resolve => vnc.listen(endpoint, resolve))
      this.active.vncSocket = endpoint
    },
    closeDesktop: async function (id) {
      if (this.active?.id !== id) return
      this.active.vncSocket = null
      for (const ws of this.active.clients) ws.terminate()
      for (const s of clients) s.destroy()
      if (vnc) { await new Promise(resolve => vnc.close(resolve)); vnc = null }
    },
    navigate: async () => { if (navigationFails) throw new Error('private diagnostic') },
    stop: async function () { if (this.active) await this.closeDesktop(this.active.id); this.active = null } }
  const supervisor = await createSupervisor({ origin }, runtime, store, { now: () => now, sweepInterval: 10 })
  await new Promise(resolve => supervisor.server.listen(0, '127.0.0.1', resolve))
  const root = `http://127.0.0.1:${supervisor.server.address().port}`
  const call = async (method, url, body) => { const r = await fetch(root + url, { method, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() } }
  try {
    assert.equal((await call('PUT', `/profiles/${id}`, config)).status, 200)
    const opened = await call('POST', `/profiles/${id}/open`, { owner: 1 })
    assert.equal(opened.status, 200)
    const sessionId = opened.data.sessionId
    const workerURL = 'chrome-extension://verified/hosted-worker-0.1.31.js'
    let appliedConfig
    const wrongWorker = url => ({ url: () => url, evaluate: () => assert.fail('不能更新旧 worker 或其他扩展') })
    runtime.active.workerURL = workerURL
    runtime.active.context.serviceWorkers = () => [wrongWorker('chrome-extension://verified/background.js'), wrongWorker('chrome-extension://other/hosted-worker-0.1.31.js'), { url: () => workerURL, evaluate: async (_, value) => { appliedConfig = value } }]
    assert.equal((await call('PUT', `/profiles/${id}`, config)).status, 200)
    assert.deepEqual(appliedConfig, config, '活动浏览器接受版本化 worker 的配置更新')
    runtime.active.workerURL = 'chrome-extension://verified/hosted-worker-0.1.32.js'
    assert.equal((await call('PUT', `/profiles/${id}`, config)).data.code, 'unavailable', '不能回落到过时入口，外部错误保持脱敏')
    runtime.active.workerURL = workerURL
    assert.equal((await call('DELETE', `/profiles/${id}`)).data.code, 'busy', 'do not delete an active login window')
    const status = await call('GET', '/status')
    assert.equal(status.data.profiles[0].state, 'running')
    assert.equal(JSON.stringify(status).includes(config.token), false)
    assert.equal((await call('POST', `/profiles/${id}/start`)).data.code, 'busy')
    assert.equal((await call('POST', `/profiles/${id}/close`, { owner: 2, sessionId })).data.code, 'lease')
    const rejected = await new Promise(resolve => {
      const ws = new WebSocket(root.replace('http:', 'ws:') + `/profiles/${id}/desktop`, { headers: { 'X-Host-Owner': '2' } })
      ws.on('unexpected-response', (_, r) => { r.resume(); ws.terminate(); resolve(r.statusCode) }); ws.on('error', () => {})
    })
    assert.equal(rejected, 403)
    const ws = new WebSocket(root.replace('http:', 'ws:') + `/profiles/${id}/desktop`, { headers: { 'X-Host-Owner': '1', 'X-Host-Session': sessionId } })
    const banner = await new Promise((resolve, reject) => { ws.once('message', b => resolve(b.toString())); ws.once('error', reject) })
    assert.equal(banner, 'RFB 003.008\n')
    const echo = new Promise(resolve => ws.once('message', b => resolve(b.toString())))
    ws.send(Buffer.from('binary-input'))
    assert.equal(await echo, 'binary-input')
    const ended = new Promise(resolve => ws.once('close', resolve))
    assert.equal((await call('POST', `/profiles/${id}/close`, { owner: 1, sessionId })).status, 200)
    await ended
    assert.equal(runtime.active.id, id, 'closing viewer keeps browser alive')
    assert.equal(vnc, null, 'close stops the VNC listener')
    assert.equal((await call('GET', '/status')).data.profiles[0].session.checkRequested, true)
    const reopened = await call('POST', `/profiles/${id}/open`, { owner: 1 })
    assert.equal(reopened.status, 200); assert.notEqual(reopened.data.sessionId, sessionId)
    assert.equal((await call('POST', `/profiles/${id}/close`, { owner: 1, sessionId })).data.code, 'lease')
    assert.ok(vnc, 'stale close cannot stop a new control session')
    now += 91000
    for (let i = 0; i < 100 && vnc; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(vnc, null, 'expired lease stops VNC without HTTP or WebSocket traffic')
    assert.equal(runtime.active.id, id, 'expiry keeps the browser alive')
    navigationFails = true
    assert.equal((await call('POST', `/profiles/${id}/open`, { owner: 1 })).data.code, 'unavailable')
    assert.equal(vnc, null, 'failed open cleans up its newly started listener')
    assert.equal(supervisor.leases.get(id), null)
    navigationFails = false
    await call('POST', `/profiles/${id}/stop`, { owner: 1 })
    assert.equal(runtime.active, null)
    assert.deepEqual(await store.load(id), config, 'stop preserves login profile')
    assert.equal((await call('POST', `/profiles/${other}/start`)).data.code, 'missing')
    assert.equal(JSON.stringify(await call('POST', '/bad')).includes(config.token), false)
    await call('POST', `/profiles/${id}/start`)
    assert.equal(runtime.active.id, id)
    assert.equal((await call('DELETE', `/profiles/${id}`)).status, 200)
    assert.equal(runtime.active, null, 'deletion stops its browser')
    assert.deepEqual(await store.list(), [], 'deletion removes private profile files')
    assert.equal((await call('DELETE', `/profiles/${id}`)).status, 200, 'repeated deletion is idempotent')
  } finally { await supervisor.close(); await cleanTestDirectory(dir) }
})

test('body decoder preserves split UTF-8 and enforces the byte limit before concatenation', async () => {
  const value = { name: '豆包账号🌙', cookies: '备注=中文; sessionid=fixture-only' }
  const encoded = Buffer.from(JSON.stringify(value))
  for (let at = 1; at < encoded.length; at++) {
    async function* chunks() { yield encoded.subarray(0, at); yield encoded.subarray(at) }
    assert.deepEqual(await readBody(chunks()), value)
  }
  async function* bytes() { for (const byte of encoded) yield Buffer.from([byte]) }
  assert.deepEqual(await readBody(bytes()), value)
  assert.deepEqual(await readBody([]), {})
  const limit = 300 * 1024
  assert.equal((await readBody([Buffer.from('"' + 'x'.repeat(limit - 2) + '"')])).length, limit - 2)
  await assert.rejects(readBody([Buffer.alloc(limit), Buffer.from('x')]), { code: 'cookie_size' })
  await assert.rejects(readBody([Buffer.from('{')]), SyntaxError)
})
