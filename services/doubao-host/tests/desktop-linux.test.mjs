import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, stat, readFile, readdir, readlink, rm } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { DesktopDisplay } from '../desktop.mjs'

const banner = socket => new Promise((resolve, reject) => {
  const client = net.connect({ path: socket })
  client.setTimeout(5000, () => { client.destroy(); reject(new Error('VNC timeout')) })
  client.once('data', data => { client.destroy(); resolve(data.toString()) }); client.once('error', reject)
})
const xdpyinfo = env => spawnSync('/usr/bin/xdpyinfo', [], { env, timeout: 5000, stdio: 'pipe' }).status
async function tcpListeners(pid) {
  const sockets = new Set()
  for (const fd of await readdir(`/proc/${pid}/fd`)) {
    try { const link = await readlink(`/proc/${pid}/fd/${fd}`); const match = /^socket:\[(\d+)\]$/.exec(link); if (match) sockets.add(match[1]) } catch { /* fd closed */ }
  }
  let count = 0
  for (const name of ['tcp', 'tcp6']) for (const line of (await readFile(`/proc/${pid}/net/${name}`, 'utf8')).trim().split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/)
    if (fields[3] === '0A' && sockets.has(fields[9])) count++
  }
  return count
}

test('private X authority and Unix VNC enforce access and release listeners', { skip: process.platform !== 'linux', timeout: 30000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'doubao-display-test-'))
  const screen = new DesktopDisplay(root), other = new DesktopDisplay(root)
  try {
    const env = await screen.start()
    assert.equal((await stat(screen.directory)).mode & 0o777, 0o700)
    assert.equal((await stat(screen.authority)).mode & 0o777, 0o600)
    assert.equal(xdpyinfo(env), 0, 'authorized client can access the virtual display')
    assert.notEqual(xdpyinfo({ ...env, XAUTHORITY: '/dev/null' }), 0, 'client without cookie is rejected')
    await other.start()
    assert.notDeepEqual(await readFile(screen.authority), await readFile(other.authority))
    assert.notEqual(xdpyinfo({ ...env, XAUTHORITY: other.authority }), 0, 'another display cookie is rejected')
    assert.equal(await tcpListeners(screen.xvfb.pid), 0)
    const socket = await screen.open(), first = screen.vnc
    assert.match(await banner(socket), /^RFB 003\./)
    assert.equal((await stat(socket)).mode & 0o777, 0o600)
    assert.equal(await tcpListeners(first.pid), 0, 'no IPv4 or IPv6 VNC listener')
    await screen.close()
    assert.ok(first.exitCode !== null || first.signalCode !== null)
    await assert.rejects(stat(socket), { code: 'ENOENT' })
    await assert.rejects(banner(socket))
    assert.equal(xdpyinfo(env), 0, 'closing control preserves the browser display')
    assert.match(await banner(await screen.open()), /^RFB 003\./)
    assert.notEqual(screen.vnc.pid, first.pid)
    const privateDir = screen.directory
    await screen.stop()
    await assert.rejects(stat(privateDir), { code: 'ENOENT' })
  } finally {
    await screen.stop(); await other.stop()
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^doubao-display-test-/)
    await rm(root, { recursive: true, force: true })
  }
})
