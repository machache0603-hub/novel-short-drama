import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import ts from 'typescript'
const cache = new Map()
function load(file) {
  file = resolve(file); if (cache.has(file)) return cache.get(file)
  const module = { exports: {} }; cache.set(file, module.exports)
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('module', 'exports', 'require', source)(module, module.exports, name => load(resolve(dirname(file), name + '.ts')))
  return module.exports
}
const root = new URL('../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const { searchDocs } = load(resolve(root, 'pages/docs/logic/docsSearch.ts'))
test('文档检索返回现有章节原文、可定位链接和最多五个结果', () => {
  const matches = searchDocs('怎么连接任务和断开连线')
  assert.ok(matches.length >= 3 && matches.length <= 5)
  assert.equal(matches[0].section, 'ports')
  assert.match(matches[0].text, /重复连接|环路/)
  assert.equal(matches[0].link, '#/docs?topic=workflow&section=ports')
  assert.deepEqual(searchDocs('zyxw987123-unavailable'), [])
  assert.deepEqual(searchDocs('  '), [])
  assert.ok(Buffer.byteLength(JSON.stringify({ sections: matches })) < 65536)
})
