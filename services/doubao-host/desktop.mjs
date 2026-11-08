import { spawn } from 'node:child_process'
import { chmod, lstat, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import path from 'node:path'

const failure = () => Object.assign(new Error('launch_failed'), { code: 'launch_failed' })
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const alive = child => child?.pid && child.exitCode === null && child.signalCode === null

export async function stopProcess(child) {
  if (!alive(child)) return
  child.kill('SIGTERM')
  for (let i = 0; i < 30 && alive(child); i++) await pause(100)
  if (alive(child)) child.kill('SIGKILL')
  for (let i = 0; i < 30 && alive(child); i++) await pause(100)
  if (alive(child)) throw failure()
}

// 随机 Cookie 只经标准输入传递，不进入命令行、环境变量或日志。
async function authorize(file, commands) {
  const child = spawn('/usr/bin/xauth', ['-q', '-f', file, 'source', '-'], { stdio: ['pipe', 'ignore', 'ignore'] })
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(failure()) }, 5000)
      child.once('error', () => { clearTimeout(timer); reject(failure()) })
      child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(failure()) })
      child.stdin.on('error', () => {})
      child.stdin.end(commands)
    })
    await chmod(file, 0o600)
  } finally { await stopProcess(child) }
}

export class DesktopDisplay {
  constructor(root) { this.root = path.resolve(root); this.directory = null; this.xvfb = null; this.vnc = null; this.socket = null }
  async start() {
    this.directory = await mkdtemp(path.join(this.root, 'display-'))
    await chmod(this.directory, 0o700)
    this.authority = path.join(this.directory, 'Xauthority')
    try {
      await writeFile(this.authority, '', { mode: 0o600, flag: 'wx' })
      const cookie = randomBytes(16).toString('hex')
      // -displayfd 自动选择空闲屏幕；启动前先写授权，再将同一 Cookie
      // 绑定至实际屏幕编号，最后才启动客户端，全程不关闭访问控制。
      await authorize(this.authority, `add :0 MIT-MAGIC-COOKIE-1 ${cookie}\n`)
      this.xvfb = spawn('/usr/bin/Xvfb', ['-auth', this.authority, '-displayfd', '3', '-screen', '0', '1366x900x24', '-nolisten', 'tcp', '-noreset'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] })
      this.display = await new Promise((resolve, reject) => {
        let output = ''
        const timer = setTimeout(() => reject(failure()), 6000)
        this.xvfb.once('error', () => { clearTimeout(timer); reject(failure()) })
        this.xvfb.once('exit', () => { clearTimeout(timer); reject(failure()) })
        this.xvfb.stdio[3].on('data', b => {
          output += b.toString('ascii')
          if (/^\d+\n$/.test(output)) { clearTimeout(timer); resolve(`:${output.trim()}`) }
          else if (output.length > 32) { clearTimeout(timer); reject(failure()) }
        })
      })
      await authorize(this.authority, `remove :0\nadd ${this.display} MIT-MAGIC-COOKIE-1 ${cookie}\n`)
      this.env = { ...process.env, DISPLAY: this.display, XAUTHORITY: this.authority }
      return this.env
    } catch { await this.stop(); throw failure() }
  }
  async open() {
    if (!alive(this.xvfb)) throw failure()
    if (alive(this.vnc) && this.socket) return this.socket
    await this.close()
    const socket = path.join(this.directory, 'vnc.sock')
    // x11vnc 0.9.16 不支持 -unixsockonly，需显式关闭 IPv4/IPv6 端口。
    // 本地授权使用文件权限，禁用用户 rc 和 X 属性控制等旁路。
    this.vnc = spawn('/usr/bin/x11vnc', ['-norc', '-display', this.display, '-auth', this.authority, '-unixsock', socket, '-rfbport', '0', '-rfbportv6', '0', '-no6', '-noipv6', '-novncconnect', '-noremote', '-nopw', '-forever', '-shared', '-noxdamage', '-nosel', '-noclipboard', '-quiet'], { env: this.env, stdio: 'ignore' })
    this.vnc.on('error', () => {})
    try {
      for (let i = 0; i < 80; i++) {
        if (!alive(this.vnc)) throw failure()
        try {
          if (!(await lstat(socket)).isSocket()) throw failure()
          await chmod(socket, 0o600)
          this.socket = socket
          return socket
        } catch (e) { if (e.code !== 'ENOENT') throw e }
        await pause(100)
      }
      throw failure()
    } catch { await this.close(); throw failure() }
  }
  async close() {
    this.socket = null
    await stopProcess(this.vnc)
    this.vnc = null
    if (this.directory) await unlink(path.join(this.directory, 'vnc.sock')).catch(e => { if (e.code !== 'ENOENT') throw e })
  }
  async stop() {
    await this.close()
    await stopProcess(this.xvfb)
    this.xvfb = null
    if (this.directory) {
      if (path.dirname(this.directory) !== this.root || !path.basename(this.directory).startsWith('display-')) throw failure()
      await rm(this.directory, { recursive: true, force: true })
      this.directory = null
    }
  }
}
