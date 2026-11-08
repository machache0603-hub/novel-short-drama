import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file).exports
  const module = { exports: {} }; cache.set(file, module)
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', code)((name) => {
    if (!name.startsWith('.')) return require(name)
    const path = resolve(dirname(file), name)
    return load(existsSync(path) ? path : path + '.ts')
  }, module, module.exports)
  return module.exports
}
const { adminViewAPIPath } = load(resolve(root, 'src/utils/adminView.ts'))
function location(url) { globalThis.window = { location: new URL(url) } }

test('Admin viewer scopes asset reads to its delegated session', () => {
  const session = 'a'.repeat(64)
  location('https://app.test/?adminView=7&viewSession=' + session)
  assert.equal(adminViewAPIPath('/api/assets/media-manifest?ids=a'), `/api/user-view/${session}/data/assets/media-manifest?ids=a`)
  location('https://app.test/')
  assert.equal(adminViewAPIPath('/api/users/me'), '/api/users/me')
})
