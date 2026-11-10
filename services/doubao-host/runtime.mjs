import { spawn } from 'node:child_process'
import { access, cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { generateKeyPairSync } from 'node:crypto'
import { chromium } from 'playwright'
import { privateJSON } from './store.mjs'
import { Sessions } from './sessions.mjs'
import { bounded, checkLogin, isDoubaoPage } from './login-check.mjs'
import { DesktopDisplay, stopProcess } from './desktop.mjs'

const failure = code => Object.assign(new Error(code), { code })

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
  // Persistent Chromium profiles can keep the old worker's compiled module
  // graph even after an unpacked manifest changes. A versioned entry forces a
  // fresh registration; its relative imports still use this extension folder.
  const workerFile = `hosted-worker-${manifest.version}.js`
  if (!/^hosted-worker-\d+(?:\.\d+){1,3}\.js$/.test(workerFile) || manifest.background?.service_worker !== 'background.js') throw failure('invalid')
  await writeFile(path.join(dir, workerFile), await readFile(path.join(dir, 'background.js')), { mode: 0o600 })
  manifest.background.service_worker = workerFile
  await privateJSON(path.join(dir, 'manifest.json'), manifest)
  return dir
}

export class BrowserRuntime {
  constructor(cfg, store) { this.cfg = cfg; this.store = store; this.sessions = new Sessions(store); this.active = null; this.error = new Map() }
  async ready() {
    try { await Promise.all([chromium.executablePath(), '/usr/bin/Xvfb', '/usr/bin/x11vnc', '/usr/bin/xauth', '/usr/bin/openbox'].map(p => access(p))); return true }
    catch { return false }
  }
  async start(id, config, { checkOnly = false, deadline = Infinity } = {}) {
    if (this.active?.id === id && this.active.context) return this.active
    await this.stop()
    const text = await readFile('/proc/meminfo', 'utf8')
    if (Number(text.match(/^MemAvailable:\s+(\d+)/m)?.[1] || 0) < 768 * 1024) throw failure('memory')
    const running = { id, context: null, screen: new DesktopDisplay(this.cfg.dataDir), wm: null, vncSocket: null, extensionID: '', clients: new Set() }
    this.active = running
    try {
      const env = await running.screen.start()
      running.wm = spawn('/usr/bin/openbox', ['--sm-disable'], { env, stdio: 'ignore' })
      running.wm.on('error', () => {})
      const session = await this.sessions.load(id)
      if (Date.now() >= deadline) throw failure('check_timeout')
      running.context = await chromium.launchPersistentContext(path.join(this.store.directory(id), session.revision ? `browser-${session.revision}` : 'browser'), {
        channel: 'chromium', headless: false, chromiumSandbox: true, viewport: null, timeout: Math.max(1, Math.min(35000, deadline - Date.now())), env,
        ignoreDefaultArgs: ['--disable-extensions'],
        args: [`--disable-extensions-except=${this.extension}`, `--load-extension=${this.extension}`, '--no-first-run', '--no-default-browser-check', '--window-size=1366,900', '--window-position=0,0', '--disable-dev-shm-usage', ...(checkOnly ? [] : ['--restore-last-session'])],
      })
      running.context.on('close', () => { if (this.active === running && !running.stopping) { this.error.set(id, 'browser_closed'); void this.stop() } })
      if (session.source === 'cookie' && !session.applied) {
        await bounded(() => running.context.addCookies(session.cookies.filter(c => c.expires === undefined || c.expires > Date.now() / 1000)), Math.min(5000, deadline - Date.now()))
        session.applied = true
        await this.sessions.save(id, session)
      }
      const manifest = JSON.parse(await readFile(path.join(this.extension, 'manifest.json'), 'utf8'))
      const isWorker = w => new URL(w.url()).pathname === '/' + manifest.background.service_worker
      const worker = running.context.serviceWorkers().find(isWorker) || await running.context.waitForEvent('serviceworker', { predicate: isWorker, timeout: Math.max(1, Math.min(10000, deadline - Date.now())) })
      running.extensionID = new URL(worker.url()).host
      running.workerURL = worker.url()
      await bounded(() => worker.evaluate(async config => {
        await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
        await chrome.storage.local.set({ config })
        await chrome.alarms.create('video-queue', { when: Date.now() + 2000, periodInMinutes: 0.5 })
      }, config), Math.min(5000, deadline - Date.now()))
      this.error.delete(id)
      if (!checkOnly && !running.context.pages().some(isDoubaoPage)) {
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
    await this.closeDesktop(a.id)
    if (a.context) {
      const timer = setTimeout(() => process.exit(1), 12000)
      try { await a.context.close() } catch { /* A disconnected browser is already closed. */ } finally { clearTimeout(timer) }
    }
    await stopProcess(a.wm); await a.screen.stop()
    if (this.active === a) this.active = null
  }
  async desktop() {
    const a = this.active
    if (!a?.context) throw failure('missing')
    a.vncSocket = await a.screen.open()
    return a.vncSocket
  }
  async closeDesktop(id) {
    const a = this.active
    if (a?.id !== id) return
    a.vncSocket = null
    for (const ws of a.clients) ws.terminate()
    await a.screen.close()
  }
  async checkSession(id, options) {
    const active = this.active
    if (active?.id !== id || !active.context) throw failure('missing')
    return checkLogin(active.context, options)
  }
  async navigate(kind) {
    const a = this.active
    if (!a?.context) throw failure('missing')
    const prefix = kind === 'extension' ? `chrome-extension://${a.extensionID}/popup.html` : 'https://www.doubao.com/'
    let page = a.context.pages().find(kind === 'extension' ? p => p.url().startsWith(prefix) : isDoubaoPage)
    if (!page) {
      // 首页可能仍在重定向；复用启动时的空白页，不再额外打开一份豆包。
      page = (kind === 'doubao' && a.context.pages().find(p => p.url() === 'about:blank')) || await a.context.newPage()
      await page.goto(kind === 'extension' ? prefix : 'https://www.doubao.com/chat', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {})
    }
    await page.bringToFront()
    return page
  }
}
