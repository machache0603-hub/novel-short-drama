import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
// A small deterministic ZIP writer (stored entries), no runtime dependencies.
const root = fileURLToPath(new URL('../../extensions/doubao-browser/', import.meta.url))
const output = fileURLToPath(new URL('../public/extensions/', import.meta.url))
const crc32 = buffer => { let crc = 0xffffffff; for (const byte of buffer) { crc ^= byte; for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0) }; return (crc ^ 0xffffffff) >>> 0 }
const entries = []; const directory = []; let offset = 0
for (const file of (await readdir(root)).filter(name => /\.(js|json|html|css)$/.test(name)).sort()) {
  const name = Buffer.from(file); const data = await readFile(path.join(root, file)); const crc = crc32(data)
  const header = Buffer.alloc(30); header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x21, 12); header.writeUInt32LE(crc, 14); header.writeUInt32LE(data.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(name.length, 26)
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x21, 14); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42)
  entries.push(header, name, data); directory.push(central, name); offset += header.length + name.length + data.length
}
const central = Buffer.concat(directory); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(directory.length / 2, 8); end.writeUInt16LE(directory.length / 2, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16)
await mkdir(output, { recursive: true }); await writeFile(path.join(output, 'doubao-browser.zip'), Buffer.concat([...entries, central, end]))
await import('../../scripts/build-canvas-clients.mjs')
