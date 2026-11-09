import path from 'node:path'
import { readFile, readdir, lstat, rm } from 'node:fs/promises'
import { privateJSON } from './store.mjs'
import { parseCookies, sessionSummary } from './cookies.mjs'

const fail = code => Object.assign(new Error(code), { code })

export class Sessions {
  constructor(store) { this.store = store }
  async load(id) {
    await this.store.load(id)
    try { return JSON.parse(await readFile(path.join(this.store.directory(id), 'session.json'), 'utf8')) }
    catch (e) { if (e.code === 'ENOENT') return {}; throw e }
  }
  async save(id, value) { await privateJSON(path.join(this.store.directory(id), 'session.json'), value); return sessionSummary(value) }
  async validate(input, id) {
    const parsed = parseCookies(input)
    for (const other of await this.store.list()) {
      if (other === id) continue
      const s = await this.load(other)
      if (s.fingerprints?.some(f => parsed.fingerprints.includes(f))) throw fail('cookie_duplicate')
    }
    return parsed
  }
  async replace(id, value, stop) {
    const parsed = await this.validate(value.cookies, id)
    const current = await this.load(id)
    if (!/^[a-zA-Z0-9-]{20,64}$/.test(value.requestId || '')) throw fail('invalid')
    if (current.requestId === value.requestId) {
      if (current.importHash !== parsed.hash) throw fail('cookie_conflict')
      return sessionSummary(current)
    }
    if (!Number.isSafeInteger(value.revision) || value.revision !== (current.revision || 0)) throw fail('cookie_conflict')
    await stop(id)
    // 每次替换采用新的浏览器目录，避免另一个账号的 localStorage/IndexedDB 混入。
    const next = { ...parsed, importHash: parsed.hash, requestId: value.requestId, revision: (current.revision || 0) + 1, source: 'cookie', status: 'unchecked', updatedAt: Date.now(), checkedAt: 0, nextCheckAt: 0, checkRequested: true, applied: false }
    const result = await this.save(id, next)
    await this.prune(id, next.revision)
    return result
  }
  async prune(id, keep) {
    const root = this.store.directory(id)
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!/^(browser|browser-[1-9][0-9]*)$/.test(entry.name) || entry.name === `browser-${keep}`) continue
      const target = path.resolve(root, entry.name)
      if (path.dirname(target) !== root || (await lstat(target)).isSymbolicLink()) throw fail('invalid')
      await rm(target, { recursive: true, force: true })
    }
  }
  async request(id) {
    const s = await this.load(id)
    s.checkRequested = true
    return this.save(id, s)
  }
  async recoverChecks() {
    for (const id of await this.store.list()) {
      const session = await this.load(id)
      if (session.status !== 'checking') continue
      // 进程重启后旧检查已不存在；保留原 Cookie，重新排队一次只读检查。
      session.status = 'network_error'; session.checkRequested = true; session.nextCheckAt = 0
      await this.save(id, session)
    }
  }
  async checking(id) {
    const s = await this.load(id)
    s.status = 'checking'; s.checkRequested = false; s.nextCheckAt = Date.now() + 120000
    await this.save(id, s)
  }
  async finish(id, status, cookies) {
    const s = await this.load(id)
    s.status = status; s.checkedAt = Date.now(); s.checkRequested = false
    s.nextCheckAt = s.checkedAt + ({ valid: 30 * 60000, expired: 6 * 3600000, verification: 6 * 3600000, network_error: 5 * 60000, unknown: 15 * 60000 }[status] || 15 * 60000)
    if (cookies?.length && s.source === 'cookie') {
      const normalized = parseCookies(cookies)
      s.cookies = normalized.cookies; s.expiresAt = normalized.expiresAt
      s.fingerprints = [...new Set([...(s.fingerprints || []), ...normalized.fingerprints])].slice(-32)
    }
    return this.save(id, s)
  }
}
