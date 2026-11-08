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
const { safeResourceUrl } = load(resolve(root, 'src/pages/workbench/logic/resourceUrl.ts'))
const { markdownToHtml } = load(resolve(root, 'src/pages/workbench/logic/markdown.ts'))
const { adminViewAPIPath } = load(resolve(root, 'src/utils/adminView.ts'))
function location(url) { globalThis.window = { location: new URL(url) } }

test('Markdown filters unsafe protocols before rendering', () => {
  location('https://app.test/')
  for (const value of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'java\nscript:alert(1)', 'vbscript:evil', 'data:text/html,test', 'data:image/svg+xml;base64,PHN2Zz4=']) {
    assert.equal(safeResourceUrl(value), null)
    assert.equal(safeResourceUrl(value, true), null)
  }
  assert.equal(safeResourceUrl('./pictures/file.png', true), './pictures/file.png')
  assert.equal(safeResourceUrl('https://images.test/a.png', true), 'https://images.test/a.png')
  assert.ok(!markdownToHtml('[link](javascript:evil)').includes('href='))
  assert.ok(!markdownToHtml('![image](data:image/svg+xml;base64,PHN2Zz4=)').includes('<img'))
})

test('Admin viewer blocks tracking images and scopes asset reads to its delegated session', () => {
  const session = 'a'.repeat(64)
  location('https://app.test/?adminView=7&viewSession=' + session)
  for (const value of ['https://tracker.test/a', '//tracker.test/a', 'https://app.test@tracker.test/a', 'http://app.test/a']) assert.equal(safeResourceUrl(value, true), null)
  assert.equal(safeResourceUrl('/api/assets/a/raw', true), '/api/assets/a/raw')
  assert.ok(!markdownToHtml('![image](https://tracker.test/pixel.png)').includes('<img'))
  assert.equal(adminViewAPIPath('/api/assets/media-manifest?ids=a'), `/api/user-view/${session}/data/assets/media-manifest?ids=a`)
  location('https://app.test/')
  assert.equal(adminViewAPIPath('/api/users/me'), '/api/users/me')
})
