import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { profileID, connection } from '../config.mjs'
import { ProfileStore } from '../store.mjs'
import { Leases, createSupervisor } from '../server.mjs'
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
  const runtime = { active: null, error: new Map(), ready: async () => true,
    start: async function (id) { this.active = { id, context: {}, clients: new Set() } },
    desktop: async () => {}, navigate: async () => {}, stop: async function () { this.active = null } }
  const vnc = net.createServer(s => { s.write('RFB 003.008\n'); s.on('data', b => s.write(b)) })
  await new Promise(resolve => vnc.listen(0, '127.0.0.1', resolve))
  const supervisor = await createSupervisor({ origin }, runtime, store)
  await new Promise(resolve => supervisor.server.listen(0, '127.0.0.1', resolve))
  const root = `http://127.0.0.1:${supervisor.server.address().port}`
  const call = async (method, url, body) => { const r = await fetch(root + url, { method, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() } }
  try {
    assert.equal((await call('PUT', `/profiles/${id}`, config)).status, 200)
    const opened = await call('POST', `/profiles/${id}/open`, { owner: 1 })
    assert.equal(opened.status, 200)
    const sessionId = opened.data.sessionId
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
    runtime.active.vncPort = vnc.address().port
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
  } finally { await supervisor.close(); await new Promise(resolve => vnc.close(resolve)); await cleanTestDirectory(dir) }
})
