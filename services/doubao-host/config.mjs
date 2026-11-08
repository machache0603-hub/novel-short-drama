import { readFile } from 'node:fs/promises'
import path from 'node:path'

export async function loadConfig(file) {
  if (!file || !path.isAbsolute(file)) throw new Error('config_required')
  const raw = JSON.parse(await readFile(file, 'utf8'))
  const u = new URL(raw.origin)
  if (u.protocol !== 'https:' || u.origin !== raw.origin || u.username || u.password) throw new Error('invalid_origin')
  for (const key of ['socket', 'dataDir', 'extensionDir']) if (typeof raw[key] !== 'string' || !path.isAbsolute(raw[key])) throw new Error('invalid_path')
  return { socket: raw.socket, dataDir: raw.dataDir, origin: u.origin, extensionDir: raw.extensionDir }
}

export function profileID(id) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw Object.assign(new Error('invalid'), { code: 'invalid' })
  return id
}

export function connection(value, id, origin) {
  if (value?.origin !== origin || value.scope !== 'pool' || value.deviceId !== profileID(id) || !new RegExp(`^bv\\.pool\\.${id}\\.[a-f0-9]{64}$`).test(value.token)) throw Object.assign(new Error('invalid'), { code: 'invalid' })
  return { origin, scope: 'pool', deviceId: id, token: value.token }
}
