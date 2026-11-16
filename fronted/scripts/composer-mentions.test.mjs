import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = fileURLToPath(new URL('../src/pages/storyboard-flow/logic/', import.meta.url)), cache = new Map()
function load(path) {
  if (path.endsWith('/api/asset.ts') || path.endsWith('\\api\\asset.ts')) return { assetPreviewUrl: id => '/preview/' + id }
  if (cache.has(path)) return cache.get(path)
  const module = { exports: {} }; cache.set(path, module.exports)
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('module', 'exports', 'require', code)(module, module.exports, name => load(resolve(dirname(path), name + '.ts')))
  return module.exports
}
const { mentionReferencePatch } = load(resolve(root, 'mentionReferencePatch.ts'))
const image = (id, size = 100) => ({ assetId: id, name: id + '.png', kind: 'img', mime: 'image/png', size })
const model = { protocol: 'doubao-browser', modes: [{ id: 'omni', imageMax: 9 }] }
const video = { id: 'video', role: 'video', input: '保留正文', attachments: [image('own')] }
const source = { id: 'source', title: '连线图片', role: 'image', attachments: [image('linked')] }
const edges = [{ from: 'source', to: 'video' }]
test('linked, existing and duplicate assets stay deduplicated; source graph is untouched', () => {
  const before = structuredClone([video, source, edges])
  assert.deepEqual(mentionReferencePatch(video, [video, source], edges, [image('own'), image('linked'), image('new'), image('new')], model), { attachments: [image('own'), image('new')] })
  assert.deepEqual([video, source, edges], before)
  assert.deepEqual(mentionReferencePatch(video, [video, source], edges, [image('linked')], model), {})
})
test('image references never replace current result or its history', () => {
  const node = { id: 'target', role: 'image', image: { prompt: '原文', references: [image('own')] }, imageCurrentId: 'version', attachments: [image('result')], imageHistory: [{ id: 'version', attachment: image('result') }] }
  const patch = mentionReferencePatch(node, [node], [], [image('new')], undefined, 2)
  assert.deepEqual(Object.keys(patch), ['image'])
  assert.deepEqual(patch.image, { prompt: '原文', references: [image('own'), image('new')] })
  assert.throws(() => mentionReferencePatch(node, [node], [], [image('a'), image('b')], undefined, 2), /2 张/)
})
test('invalid type, per-model count, individual size, total size and format reject atomically', () => {
  const node = { id: 'v', role: 'video', attachments: [] }, mb = 1024 * 1024
  const patch = (items, selected = model) => mentionReferencePatch(node, [node], [], items, selected)
  assert.throws(() => patch([{ ...image('a'), kind: 'video' }]), /图片/)
  assert.throws(() => patch(Array.from({ length: 10 }, (_, i) => image('a' + i))), /9 张/)
  assert.throws(() => patch([image('a', 31 * mb)]), /30MB/)
  assert.throws(() => patch(Array.from({ length: 7 }, (_, i) => image('a' + i, 30 * mb))), /200MB/)
  assert.throws(() => patch([{ ...image('a'), mime: 'image/svg+xml' }]), /JPG/)
  assert.throws(() => patch([image('a'), image('b')], { ...model, modes: [{ imageMax: 1 }] }), /1 张/)
  assert.deepEqual(node.attachments, [])
})
