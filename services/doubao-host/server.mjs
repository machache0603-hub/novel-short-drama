import http from 'node:http'
import net from 'node:net'
import { chmod, mkdir, lstat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { WebSocketServer, WebSocket } from 'ws'
import { loadConfig, profileID, connection } from './config.mjs'
import { ProfileStore } from './store.mjs'
import { BrowserRuntime, prepareExtension } from './runtime.mjs'
import { Sessions } from './sessions.mjs'
import { sessionSummary } from './cookies.mjs'

export const invalid = code => Object.assign(new Error(code), { code })
export async function readBody(req) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (bytes > 300 * 1024) throw invalid('cookie_size')
    chunks.push(buffer)
  }
  return bytes ? JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')) : {}
}
export class Leases {
  constructor(now = Date.now) { this.items = new Map(); this.now = now }
  get(id) { const l = this.items.get(id); return l && l.until > this.now() ? l : null }
  open(id, owner) {
    if (!Number.isSafeInteger(owner) || owner < 1) throw invalid('invalid')
    for (const [key] of this.items) { const l = this.get(key); if (l && (key !== id || l.owner !== owner)) throw invalid('busy') }
    const l = { owner, sessionId: randomUUID(), until: this.now() + 90000 }; this.items.set(id, l); return l
  }
  check(id, owner, sessionId) { const l = this.get(id); if (!l || l.owner !== owner || l.sessionId !== sessionId) throw invalid('lease'); return l }
  refresh(id, owner, sessionId) { const l = this.check(id, owner, sessionId); l.until = this.now() + 90000; return l }
  close(id, owner, sessionId) { this.check(id, owner, sessionId); this.items.delete(id) }
}

export async function createSupervisor(cfg, runtime, store, { now = Date.now, sweepInterval = 1000 } = {}) {
  const leases = new Leases(now)
  const sessions = new Sessions(store)
  await sessions.recoverChecks()
  let sequence = Promise.resolve()
  const serial = fn => { const next = sequence.then(fn, fn); sequence = next.catch(() => {}); return next }
  const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)) }
  const expireLeases = async () => {
    for (const [id, lease] of leases.items) {
      if (leases.get(id)) continue
      await runtime.closeDesktop(id)
      // 心跳丢失导致的关窗也需要重新检查登录状态。
      await sessions.request(id)
      if (leases.items.get(id) === lease) leases.items.delete(id)
    }
  }
  let closing = false, sweepQueued = false
  const sweep = setInterval(() => {
    if (closing || sweepQueued) return
    sweepQueued = true
    void serial(expireLeases).catch(() => { /* 保留过期租约，下一轮继续清理。 */ }).finally(() => { sweepQueued = false })
  }, sweepInterval)
  sweep.unref()
  const server = http.createServer(async (req, res) => {
    try {
      if (closing) throw invalid('unavailable')
      const url = new URL(req.url, 'http://browser-host')
      if (url.search) throw invalid('invalid')
      if (req.method === 'GET' && url.pathname === '/status') {
        const ids = await store.list()
        const profiles = await Promise.all(ids.map(async id => ({ id, state: runtime.active?.id === id ? runtime.active.context ? 'running' : 'starting' : 'stopped', error: runtime.error.get(id) || '', controlUntil: leases.get(id)?.until || 0, session: sessionSummary(await sessions.load(id)) })))
        return json(res, 200, { enabled: true, ready: await runtime.ready(), maxActive: 1, profiles })
      }
      if (req.method === 'POST' && url.pathname === '/cookies/validate') {
        const value = await readBody(req)
        await serial(() => sessions.validate(value.cookies, value.id))
        return json(res, 200, { ok: true })
      }
      const parts = url.pathname.split('/')
      if (parts[1] !== 'profiles' || parts.length < 3 || parts.length > 4) throw invalid('invalid')
      const id = profileID(parts[2]), action = parts[3]
      const value = await readBody(req)
      const result = await serial(async () => {
        if (closing) throw invalid('unavailable')
        await expireLeases()
        if (action === 'cookies') {
          if (req.method === 'GET') {
            const session = await sessions.load(id)
            return { ...sessionSummary(session), cookies: session.cookies || [] }
          }
          if (req.method !== 'PUT') throw invalid('invalid')
          if (leases.get(id)) throw invalid('busy')
          return { session: await sessions.replace(id, value, async target => { if (runtime.active?.id === target) await runtime.stop() }) }
        }
        if (req.method === 'PUT' && !action) {
          const config = connection(value, id, cfg.origin)
          await store.save(id, config)
          if (runtime.active?.id === id) {
            // 托管入口随版本变化，只更新启动时核验过的本扩展 worker。
            const w = runtime.active.context.serviceWorkers().find(w => w.url() === runtime.active.workerURL)
            if (!w) throw invalid('launch_failed')
            await w.evaluate(async config => chrome.storage.local.set({ config }), config)
          }
          return
        }
        if (req.method === 'DELETE' && !action) {
          if (leases.get(id)) throw invalid('busy')
          if (runtime.active?.id === id) await runtime.stop()
          await store.remove(id); return
        }
        if (req.method !== 'POST') throw invalid('invalid')
        if (action === 'check') return { session: await sessions.request(id) }
        if (action === 'check-now') {
          if ([...leases.items.keys()].some(key => leases.get(key))) throw invalid('busy')
          const config = connection(await store.load(id), id, cfg.origin)
          await sessions.checking(id)
          const startedForCheck = runtime.active?.id !== id || !runtime.active?.context
          const deadline = Date.now() + 55000
          let failed = false
          try {
            await runtime.start(id, config, { checkOnly: true, deadline })
            const result = await runtime.checkSession(id, { timeoutMs: Math.max(1, deadline - Date.now()) })
            failed = result.status === 'network_error' || result.recycleBrowser === true
            // 只记录固定阶段码，不记录账号、Cookie、URL 或网页原始异常。
            if (result.status === 'network_error') console.warn('login_check_failed', result.reason || 'browser', Date.now() - (deadline - 55000))
            if (result.recycleBrowser) console.warn('login_check_cleanup_failed', result.cleanupReason)
            return { session: await sessions.finish(id, result.status, result.cookies) }
          } catch {
            failed = true
            // 包含浏览器 Cookie 回写校验异常，不让最后的持久状态停在 checking。
            return { session: await sessions.finish(id, 'network_error') }
          } finally {
            // 冷启动检查后回收；超时/通信异常也回收空闲浏览器，避免后续检查继续卡死。
            // 能到达此处须无管理租约，网站调度另外保证无已派发任务。
            if ((startedForCheck || failed) && runtime.active?.id === id) await runtime.stop()
          }
        }
        if (action === 'keepalive') { leases.refresh(id, value.owner, value.sessionId); return }
        if (action === 'close') {
          const lease = leases.check(id, value.owner, value.sessionId)
          lease.until = 0
          await runtime.closeDesktop(id)
          await sessions.request(id)
          leases.items.delete(id)
          return
        }
        if (action === 'stop') {
          if (leases.get(id)) throw invalid('busy')
          leases.items.delete(id)
          if (runtime.active?.id === id) await runtime.stop()
          return
        }
        if (action === 'doubao' || action === 'extension') { leases.check(id, value.owner, value.sessionId); if (runtime.active?.id !== id) throw invalid('missing'); await runtime.navigate(action); return }
        if (action !== 'start' && action !== 'open') throw invalid('invalid')
        for (const [key] of leases.items) { const lease = leases.get(key); if (lease && (action === 'start' || key !== id || lease.owner !== value.owner)) throw invalid('busy') }
        let config
        try { config = connection(await store.load(id), id, cfg.origin) } catch { throw invalid('missing') }
        if (action === 'open') { await runtime.closeDesktop(id); leases.open(id, value.owner) }
        try {
          await runtime.start(id, config)
          if (action === 'open') {
            await runtime.desktop(); await runtime.navigate('doubao')
            if (!leases.get(id)) throw invalid('lease')
          }
        } catch (e) {
          if (action === 'open') {
            const lease = leases.items.get(id)
            if (lease) lease.until = 0
            await runtime.closeDesktop(id)
            leases.items.delete(id)
          }
          throw e
        }
        if (action === 'open') return { sessionId: leases.get(id).sessionId }
      })
      json(res, 200, { ok: true, ...result })
    } catch (e) { json(res, e.code === 'busy' || e.code === 'lease' ? 409 : 503, { code: ['busy', 'lease', 'memory', 'missing', 'invalid', 'cookie_size', 'cookie_format', 'cookie_domain', 'cookie_duplicate_key', 'cookie_duplicate', 'cookie_conflict'].includes(e.code) ? e.code : 'unavailable' }) }
  })
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 128 * 1024 })
  server.on('upgrade', (req, socket, head) => {
    try {
      const match = /^\/profiles\/([a-f0-9]{24})\/desktop$/.exec(req.url)
      if (!match) throw invalid('invalid')
      const id = match[1], owner = Number(req.headers['x-host-owner'])
      const sessionId = req.headers['x-host-session']
      leases.check(id, owner, sessionId)
      const active = runtime.active
      if (closing || active?.id !== id || !active.vncSocket || active.clients.size >= 2) throw invalid('busy')
      const vncSocket = active.vncSocket
      wss.handleUpgrade(req, socket, head, ws => {
        active.clients.add(ws)
        const target = net.connect({ path: vncSocket })
        let closed = false
        const valid = () => { const lease = leases.get(id); return lease?.owner === owner && lease.sessionId === sessionId && runtime.active === active && active.vncSocket === vncSocket }
        const close = () => { if (closed) return; closed = true; target.destroy(); ws.terminate(); active.clients.delete(ws) }
        target.on('data', data => { if (!valid()) return close(); if (ws.readyState === WebSocket.OPEN) { if (ws.bufferedAmount > 8 * 1024 * 1024) return close(); ws.send(data) } })
        ws.on('message', (data, binary) => {
          if (!binary || !valid()) return close()
          if (!target.write(data)) ws.pause()
        })
        target.on('drain', () => ws.resume())
        target.on('error', close); target.on('close', close); ws.on('error', close); ws.on('close', close)
        const timer = setInterval(() => { if (!valid()) close() }, 1000)
        ws.once('close', () => clearInterval(timer))
      })
    } catch { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n') }
  })
  server.requestTimeout = 60000
  server.headersTimeout = 10000
  return { server, leases, close: async () => { closing = true; clearInterval(sweep); for (const ws of wss.clients) ws.terminate(); await sequence; await runtime.stop(); await new Promise(resolve => server.close(resolve)) } }
}

async function main() {
  if (process.platform !== 'linux' || process.getuid?.() === 0) throw new Error('requires_unprivileged_linux_user')
  process.umask(0o007)
  const cfg = await loadConfig(process.argv[2])
  await mkdir(cfg.dataDir, { recursive: true, mode: 0o700 }); await chmod(cfg.dataDir, 0o700)
  const store = new ProfileStore(cfg.dataDir); await store.init()
  const runtime = new BrowserRuntime(cfg, store); runtime.extension = await prepareExtension(cfg)
  const supervisor = await createSupervisor(cfg, runtime, store)
  await mkdir(path.dirname(cfg.socket), { recursive: true, mode: 0o750 })
  try { const st = await lstat(cfg.socket); if (!st.isSocket() || st.uid !== process.getuid()) throw new Error('invalid_socket'); await unlink(cfg.socket) } catch (e) { if (e.code !== 'ENOENT') throw e }
  await new Promise((resolve, reject) => { supervisor.server.once('error', reject); supervisor.server.listen(cfg.socket, resolve) })
  await chmod(cfg.socket, 0o660)
  console.log('browser-host ready')
  let stopping = false
  const shutdown = async () => { if (stopping) return; stopping = true; const timeout = setTimeout(() => process.exit(1), 15000); await supervisor.close(); await unlink(cfg.socket).catch(() => {}); clearTimeout(timeout); process.exit(0) }
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(() => { console.error('browser-host startup failed'); process.exit(1) })
