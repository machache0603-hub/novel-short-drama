import { spawn } from 'node:child_process'
import { access, cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import net from 'node:net'
import { generateKeyPairSync } from 'node:crypto'
import { chromium } from 'playwright'
import { privateJSON } from './store.mjs'
import { Sessions } from './sessions.mjs'
import { inspectLoginDOM } from './cookies.mjs'

const failure = code => Object.assign(new Error(code), { code })
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function stopProcess(child) {
  if (!child || child.exitCode !== null) return
  child.kill('SIGTERM')
  for (let i = 0; i < 30 && child.exitCode === null; i++) await pause(100)
  if (child.exitCode === null) child.kill('SIGKILL')
}
async function freePort() {
  const server = net.createServer()
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const port = server.address().port
  await new Promise(resolve => server.close(resolve))
  return port
}
async function waitPort(port, child) {
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null) throw failure('launch_failed')
    const ready = await new Promise(resolve => {
      const s = net.connect({ host: '127.0.0.1', port })
      s.setTimeout(150)
      s.once('connect', () => { s.destroy(); resolve(true) })
      s.once('error', () => resolve(false)); s.once('timeout', () => { s.destroy(); resolve(false) })
    })
    if (ready) return
    await pause(100)
  }
  throw failure('launch_failed')
}

export async function prepareExtension(cfg) {
  const dir = path.join(cfg.dataDir, 'extension')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await cp(cfg.extensionDir, dir, { recursive: true, force: true })
  let key
  try { key = (await readFile(path.join(cfg.dataDir, 'extension-public-key'), 'utf8')).trim() }
  catch (e) {
    if (e.code !== 'ENOENT') throw e
    key = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    await writeFile(path.join(cfg.dataDir, 'extension-public-key'), key, { mode: 0o600, flag: 'wx' })
  }
  const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'))
  manifest.key = key
  manifest.name = '墨笺 · 云端豆包账号连接'
  // Hosted-only copy. The distributed personal extension keeps optional,
  // per-origin permission prompts. Existing transfer URL validation is reused.
  manifest.host_permissions = ['https://*/*']
  await privateJSON(path.join(dir, 'manifest.json'), manifest)
  return dir
}

export class BrowserRuntime {
  constructor(cfg, store) { this.cfg = cfg; this.store = store; this.sessions = new Sessions(store); this.active = null; this.error = new Map() }
  async ready() {
    try { await Promise.all([chromium.executablePath(), '/usr/bin/Xvfb', '/usr/bin/x11vnc', '/usr/bin/openbox'].map(p => access(p))); return true }
    catch { return false }
  }
  async start(id, config) {
    if (this.active?.id === id && this.active.context) return this.active
    await this.stop()
    const text = await readFile('/proc/meminfo', 'utf8')
    if (Number(text.match(/^MemAvailable:\s+(\d+)/m)?.[1] || 0) < 768 * 1024) throw failure('memory')
    const running = { id, context: null, xvfb: null, wm: null, vnc: null, vncPort: null, extensionID: '', clients: new Set() }
    this.active = running
    try {
      running.xvfb = spawn('/usr/bin/Xvfb', ['-displayfd', '3', '-screen', '0', '1366x900x24', '-nolisten', 'tcp', '-noreset'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] })
      const display = await new Promise((resolve, reject) => {
        let output = ''
        const timer = setTimeout(() => reject(failure('launch_failed')), 6000)
        running.xvfb.once('error', () => { clearTimeout(timer); reject(failure('launch_failed')) })
        running.xvfb.once('exit', () => { clearTimeout(timer); reject(failure('launch_failed')) })
        running.xvfb.stdio[3].on('data', b => { output += b.toString(); if (/^\d+\n$/.test(output)) { clearTimeout(timer); resolve(`:${output.trim()}`) } })
      })
      const env = { ...process.env, DISPLAY: display }
      running.display = display
      running.wm = spawn('/usr/bin/openbox', ['--sm-disable'], { env, stdio: 'ignore' })
      running.wm.on('error', () => {})
      const session = await this.sessions.load(id)
      running.context = await chromium.launchPersistentContext(path.join(this.store.directory(id), session.revision ? `browser-${session.revision}` : 'browser'), {
        channel: 'chromium', headless: false, chromiumSandbox: true, viewport: null, timeout: 35000, env,
        ignoreDefaultArgs: ['--disable-extensions'],
        args: [`--disable-extensions-except=${this.extension}`, `--load-extension=${this.extension}`, '--no-first-run', '--no-default-browser-check', '--window-size=1366,900', '--window-position=0,0', '--disable-dev-shm-usage', '--restore-last-session'],
      })
      running.context.on('close', () => { if (this.active === running && !running.stopping) { this.error.set(id, 'browser_closed'); void this.stop() } })
      if (session.source === 'cookie' && !session.applied) {
        await running.context.addCookies(session.cookies.filter(c => c.expires === undefined || c.expires > Date.now() / 1000))
        session.applied = true
        await this.sessions.save(id, session)
      }
      const worker = running.context.serviceWorkers().find(w => w.url().endsWith('/background.js')) || await running.context.waitForEvent('serviceworker', { timeout: 10000 })
      running.extensionID = new URL(worker.url()).host
      await worker.evaluate(async config => {
        await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
        await chrome.storage.local.set({ config })
        await chrome.alarms.create('video-queue', { when: Date.now() + 2000, periodInMinutes: 0.5 })
      }, config)
      this.error.delete(id)
      if (!running.context.pages().some(p => p.url().startsWith('https://www.doubao.com/'))) {
        const page = running.context.pages().find(p => p.url() === 'about:blank') || await running.context.newPage()
        // Loading a slow website does not block management or cause recreation.
        void page.goto('https://www.doubao.com/chat', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {})
      }
      return running
    } catch (e) {
      this.error.set(id, 'launch_failed')
      await this.stop()
      throw failure(e.code === 'memory' ? 'memory' : 'launch_failed')
    }
  }
  async stop() {
    const a = this.active
    if (!a) return
    a.stopping = true
    for (const ws of a.clients) ws.close(1000)
    await stopProcess(a.vnc)
    if (a.context) {
      const timer = setTimeout(() => process.exit(1), 12000)
      try { await a.context.close() } catch { /* A disconnected browser is already closed. */ } finally { clearTimeout(timer) }
    }
    await stopProcess(a.wm); await stopProcess(a.xvfb)
    if (this.active === a) this.active = null
  }
  async desktop() {
    const a = this.active
    if (!a?.context) throw failure('missing')
    if (a.vnc && a.vnc.exitCode === null) return a.vncPort
    a.vncPort = await freePort()
    a.vnc = spawn('/usr/bin/x11vnc', ['-display', a.display, '-localhost', '-rfbport', String(a.vncPort), '-nopw', '-forever', '-shared', '-noxdamage', '-nosel', '-noclipboard', '-quiet'], { stdio: 'ignore' })
    a.vnc.on('error', () => {})
    await waitPort(a.vncPort, a.vnc)
    return a.vncPort
  }
  async checkSession(id) {
    const active = this.active
    if (active?.id !== id || !active.context) throw failure('missing')
    const page = await active.context.newPage()
    let status = 'unknown'
    try {
      const response = await page.goto('https://www.doubao.com/chat', { waitUntil: 'domcontentloaded', timeout: 20000 })
      if (response && response.status() >= 500) status = 'network_error'
      else {
        let previous = ''
        for (let n = 0; n < 24; n++) {
          const current = await page.evaluate(inspectLoginDOM)
          if (current !== 'unknown' && current === previous) { status = current; break }
          previous = current
          await pause(500)
        }
      }
    } catch { status = 'network_error' }
    finally { await page.close().catch(() => {}) }
    const cookies = (await active.context.cookies()).filter(c => ['doubao.com', '.doubao.com', 'www.doubao.com', '.www.doubao.com'].includes(c.domain))
    return { status, cookies }
  }
  async navigate(kind) {
    const a = this.active
    if (!a?.context) throw failure('missing')
    const prefix = kind === 'extension' ? `chrome-extension://${a.extensionID}/popup.html` : 'https://www.doubao.com/'
    let page = a.context.pages().find(p => p.url().startsWith(prefix))
    if (!page) { page = await a.context.newPage(); await page.goto(kind === 'extension' ? prefix : 'https://www.doubao.com/chat', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}) }
    await page.bringToFront()
    return page
  }
}
