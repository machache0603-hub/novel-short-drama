import { mkdir, readFile, writeFile, rename, chmod, readdir, lstat, rm } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { profileID } from './config.mjs'

export async function privateJSON(file, value) {
  const tmp = `${file}.${randomUUID()}.tmp`
  await writeFile(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
  await rename(tmp, file)
  await chmod(file, 0o600)
}

export class ProfileStore {
  constructor(root) { this.root = path.resolve(root, 'profiles') }
  async init() { await mkdir(this.root, { recursive: true, mode: 0o700 }); await chmod(this.root, 0o700) }
  directory(id) { return path.join(this.root, profileID(id)) }
  async load(id) {
    const dir = this.directory(id)
    if ((await lstat(dir)).isSymbolicLink()) throw new Error('invalid')
    return JSON.parse(await readFile(path.join(dir, 'connection.json'), 'utf8'))
  }
  async save(id, value) {
    const dir = this.directory(id)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if ((await lstat(dir)).isSymbolicLink()) throw new Error('invalid')
    await privateJSON(path.join(dir, 'connection.json'), value)
  }
  async list() { return (await readdir(this.root, { withFileTypes: true })).filter(e => e.isDirectory() && /^[a-f0-9]{24}$/.test(e.name)).map(e => e.name) }
  async remove(id) {
    const dir = this.directory(id)
    if (!dir.startsWith(this.root + path.sep)) throw new Error('invalid')
    let info
    try { info = await lstat(dir) } catch (error) { if (error.code === 'ENOENT') return; throw error }
    if (info.isSymbolicLink()) throw new Error('invalid')
    await rm(dir, { recursive: true, force: true })
  }
}
