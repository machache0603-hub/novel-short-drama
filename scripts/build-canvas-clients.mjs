import { readFile, readdir, mkdir, writeFile, copyFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { createRequire } from 'node:module'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(root, 'extensions/doubao-canvas-bridge')
const unpacked = path.join(root, 'artifacts/extensions/doubao-canvas-bridge')
const downloads = path.join(root, 'fronted/public/extensions')
const shared = path.join(root, 'packages/canvas-protocol')
const require = createRequire(import.meta.url)
async function sha256(file) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  return hash.digest('hex')
}

async function files(dir, prefix = '') {
  const result = []
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === 'node_modules' || entry.name === 'tests' || entry.name.startsWith('.')) continue
    const relative = prefix + entry.name
    if (entry.isDirectory()) result.push(...await files(path.join(dir, entry.name), relative + '/'))
    else if (entry.isFile() && /\.(?:js|json|html|css|png|svg)$/.test(entry.name)) result.push({ name: relative, data: await readFile(path.join(dir, entry.name)) })
  }
  return result
}
function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0) }
  return (crc ^ 0xffffffff) >>> 0
}
function zip(entries) {
  const chunks = [], directory = []; let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name), data = entry.data, crc = crc32(data)
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(0x21, 12); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x800, 8); central.writeUInt16LE(0x21, 14); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42)
    chunks.push(local, name, data); directory.push(central, name); offset += local.length + name.length + data.length
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, central, end])
}

await mkdir(unpacked, { recursive: true }); await mkdir(downloads, { recursive: true })
const entries = await files(source)
for (const name of ['upload-diagnostics.js', 'references.js', 'core.js', 'client.js', 'reference-transfer.js', 'progress.js', 'worker-runtime.js', 'scheduler.js']) entries.push({ name: 'shared/' + name, data: await readFile(path.join(shared, name)) })
const manifest = JSON.parse(entries.find(entry => entry.name === 'manifest.json')?.data.toString() || '{}')
const names = new Set(entries.map(entry => entry.name))
if (manifest.manifest_version !== 3 || !names.has(manifest.background?.service_worker) || !names.has(manifest.action?.default_popup) || !names.has('offscreen.html') || !names.has('offscreen.js')) throw new Error('Canvas bridge source is incomplete')
entries.sort((a, b) => a.name.localeCompare(b.name))
for (const entry of entries) {
  const target = path.join(unpacked, ...entry.name.split('/')); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, entry.data)
}
await writeFile(path.join(downloads, 'doubao-canvas-bridge.zip'), zip(entries))
// The desktop packager is explicit; an ordinary web build never downloads or
// launches Electron. If its reviewed package exists, expose that exact package.
const desktop = path.join(root, 'artifacts/clients/mojian-canvas-helper-win-x64.zip')
let desktopFound = false
try {
  if ((await stat(desktop)).isFile()) {
    desktopFound = true
    const target = path.join(root, 'fronted/public/clients'); await mkdir(target, { recursive: true })
    const metadataFile = path.join(root, 'artifacts/clients/mojian-canvas-helper-win-x64.json')
    const metadata = JSON.parse(await readFile(metadataFile, 'utf8'))
    if ((await stat(desktop)).size !== metadata.bytes || await sha256(desktop) !== metadata.sha256) throw Error('Desktop portable ZIP verification failed')
    await copyFile(desktop, path.join(target, path.basename(desktop)))
    if (!metadata.installer) throw Error('Rebuild the Windows installer before publishing desktop downloads')
    if (metadata.installer) {
      const { verifyManifest } = require('../clients/desktop-canvas-helper/app/updater.cjs')
      const publicKey = require('../clients/desktop-canvas-helper/app/update-key.cjs')
      const packet = await readFile(path.join(root, 'artifacts/clients/updates/latest.json'))
      const manifest = verifyManifest(packet, publicKey)
      if (manifest.version !== metadata.version || metadata.installer.sha256 !== manifest.sha256) throw Error('Desktop installer release identity mismatch')
      const filename = `MojianCanvasHelper-Setup-${manifest.version}.exe`
      const input = path.join(root, 'artifacts/clients/updates', filename)
      if ((await stat(input)).size !== manifest.bytes || await sha256(input) !== manifest.sha256) throw Error('Desktop installer verification failed')
      const updates = path.join(target, 'updates'); await mkdir(updates, { recursive: true })
      await copyFile(input, path.join(updates, filename))
      await copyFile(input, path.join(target, 'mojian-canvas-helper-setup.exe'))
      // The signed latest pointer is written only after its immutable installer.
      await writeFile(path.join(updates, 'latest.json'), packet)
    }
  }
} catch (error) { if (desktopFound || error.code !== 'ENOENT') throw error }
console.log(`Canvas bridge: ${entries.length} files; unpacked artifact and ZIP ready`)
