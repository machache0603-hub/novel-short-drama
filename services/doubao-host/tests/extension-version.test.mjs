import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { prepareExtension } from '../runtime.mjs'

test('hosted upgrades change the worker entry and preserve the extension identity and personal source', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'doubao-extension-version-'))
  const source = path.join(root, 'source'), dataDir = path.join(root, 'data')
  try {
    await mkdir(source); await mkdir(dataDir)
    const manifest = { manifest_version: 3, name: 'fixture', version: '0.1.26', background: { service_worker: 'background.js', type: 'module' }, host_permissions: ['https://www.doubao.com/*'] }
    await writeFile(path.join(source, 'manifest.json'), JSON.stringify(manifest))
    await writeFile(path.join(source, 'background.js'), 'globalThis.build = "old"')
    const dir = await prepareExtension({ dataDir, extensionDir: source })
    const old = JSON.parse(await readFile(path.join(dir, 'manifest.json')))
    assert.equal(old.background.service_worker, 'hosted-worker-0.1.26.js')
    manifest.version = '0.1.27'
    await writeFile(path.join(source, 'manifest.json'), JSON.stringify(manifest))
    await writeFile(path.join(source, 'background.js'), 'globalThis.build = "new"')
    await prepareExtension({ dataDir, extensionDir: source })
    const updated = JSON.parse(await readFile(path.join(dir, 'manifest.json')))
    assert.equal(updated.background.service_worker, 'hosted-worker-0.1.27.js')
    assert.equal(updated.key, old.key)
    assert.equal(await readFile(path.join(dir, updated.background.service_worker), 'utf8'), 'globalThis.build = "new"')
    assert.deepEqual(JSON.parse(await readFile(path.join(source, 'manifest.json'))), manifest)
    assert.deepEqual(updated.host_permissions, ['https://*/*'])
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()))
    assert.ok(path.basename(root).startsWith('doubao-extension-version-'))
    await rm(root, { recursive: true, force: true })
  }
})
