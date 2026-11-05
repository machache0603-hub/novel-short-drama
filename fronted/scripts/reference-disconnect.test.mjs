import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src/pages/storyboard-flow/logic')
const require = createRequire(import.meta.url), cache = new Map()
function load(path) {
  if (cache.has(path)) return cache.get(path).exports
  const module = { exports: {} }; cache.set(path, module)
  const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const localRequire = name => {
    if (!name.startsWith('.')) return require(name)
    const base = resolve(dirname(path), name)
    return load([base, base + '.ts'].find(existsSync))
  }
  new Function('require', 'module', 'exports', js)(localRequire, module, module.exports)
  return module.exports
}
const { disconnectReferenceSource } = load(resolve(root, 'disconnectReference.ts'))
const { recordEdit, travelEdit } = load(resolve(root, 'editHistory.ts'))
const image = (assetId, name = assetId + '.png') => ({ assetId, name, kind: 'img', mime: 'image/png' })
const node = (id, role = 'image', extra = {}) => ({ id, role, title: id, icon: 'image', io: false, x: 0, y: 0, model: '', instructions: '', instr: '', input: '', reads: [], writes: [], ...extra })
const edge = (from, to, extra = {}) => ({ from, to, ...extra })
const graph = (nodes, edges) => ({ nodes, edges, groups: [{ id: 'group', name: 'test', nodeIds: nodes.map(item => item.id), collapsed: false }] })
function freeze(value) { if (value && typeof value === 'object') { Object.freeze(value); for (const child of Object.values(value)) freeze(child) } return value }
const get = (g, id) => g.nodes.find(item => item.id === id)

test('断开聚合端口连线，仅修改目标节点并保留版本线、其他分支和历史', () => {
  const a = node('a', 'image', { title: '人物 柳玉柔', attachments: [image('old')], imageCurrentId: 'new', imageHistory: [{ id: 'old', attachment: image('old') }, { id: 'new', attachment: image('current') }] })
  const target = node('target', 'image', { input: '参考{{图片:a:old.png}}继续', instructions: '隐藏{{图片:a:old.png}}', image: { prompt: '修复{{图片:a:old.png}}，参考{{参考图:old}}', references: [image('own')] }, imageHistory: [{ id: 'result', attachment: image('result'), prompt: '{{图片:a:old.png}}' }] })
  const other = node('other', 'image', { image: { prompt: '{{图片:a:old.png}}' } })
  const g = freeze(graph([a, target, other], [edge('a', 'target', { fromPort: 'p1' }), edge('a', 'target', { fromPort: 'p2' }), edge('a', 'target', { kind: 'version' }), edge('a', 'other')]))
  const next = disconnectReferenceSource(g, 'target', 'a')
  assert.deepEqual(next.edges, g.edges.slice(2))
  assert.equal(get(next, 'target').image.prompt, '修复人物 柳玉柔，参考人物 柳玉柔')
  assert.equal(get(next, 'target').input, '参考人物 柳玉柔继续')
  assert.equal(get(next, 'target').instructions, '隐藏人物 柳玉柔')
  assert.equal(get(next, 'target').image.references, target.image.references)
  assert.equal(get(next, 'target').imageHistory, target.imageHistory)
  assert.equal(get(next, 'a'), a); assert.equal(get(next, 'other'), other); assert.equal(next.groups, g.groups)
  const step = { before: g, after: next }, undo = travelEdit(recordEdit({ past: [], future: [] }, step), false)
  assert.equal(undo.graph, g)
  assert.equal(travelEdit(undo.history, true).graph, next)
})

test('首尾帧及历史资产记号只在断线后不可达时清理', () => {
  const a = node('a', 'image', { title: '场景 青阳镇', attachments: [image('current')], imageCurrentId: 'new', imageHistory: [{ id: 'old', attachment: image('old') }, { id: 'new', attachment: image('current') }] })
  const b = node('b', 'image', { attachments: [image('still')] })
  const target = node('target', 'video', { videoInputOverride: '{{参考图:old}} {{参考图:current}} {{参考图:still}} {{参考图:already-missing}}', video: { mode: 'frames', firstFrameAssetId: 'old', lastFrameAssetId: 'still', durationSec: 15 } })
  const g = freeze(graph([a, b, target], [edge('a', 'target'), edge('b', 'target')]))
  const next = get(disconnectReferenceSource(g, 'target', 'a'), 'target')
  assert.equal(next.videoInputOverride, '场景 青阳镇 场景 青阳镇 {{参考图:still}} {{参考图:already-missing}}')
  assert.deepEqual(next.video, { mode: 'frames', firstFrameAssetId: '', lastFrameAssetId: 'still', durationSec: 15 })
})

test('共享当前资产、共享别名及本任务素材继续可用，不误清首尾帧', () => {
  const a = node('a', 'image', { title: '被断开', attachments: [image('shared')], imageHistory: [{ id: 'old', attachment: image('old') }, { id: 'new', attachment: image('shared') }], imageCurrentId: 'new' })
  const b = node('b', 'image', { title: '仍连线', attachments: [image('shared')], imageHistory: [{ id: 'old', attachment: image('old') }, { id: 'new', attachment: image('shared') }], imageCurrentId: 'new' })
  const target = node('target', 'video', { attachments: [image('own')], videoInputOverride: '{{图片:a:shared.png}} {{参考图:shared}} {{参考图:old}} {{参考图:own}}', video: { firstFrameAssetId: 'shared', lastFrameAssetId: 'old' } })
  const g = freeze(graph([a, b, target], [edge('a', 'target'), edge('b', 'target')]))
  const next = get(disconnectReferenceSource(g, 'target', 'a'), 'target')
  assert.equal(next.videoInputOverride, '被断开 {{参考图:shared}} {{参考图:old}} {{参考图:own}}')
  assert.equal(next.video, target.video); assert.equal(next.attachments, target.attachments)
  const local = { ...target, attachments: [image('shared'), image('old')] }
  const localGraph = graph([a, local], [edge('a', 'target')])
  assert.equal(get(disconnectReferenceSource(localGraph, 'target', 'a'), 'target').video, local.video)
})

test('普通多图任务按节点断开全部图片，保留同名独立来源与目标正文', () => {
  const a = node('a', 'work', { title: '上游文字', attachments: [image('a1', '同名.png'), image('a2', '另图.png')] })
  const b = node('b', 'work', { attachments: [image('b1', '同名.png')] })
  const target = node('target', 'work', { input: '{{图片:a:同名.png}} 和 {{图片:a:另图.png}}，继续{{图片:b:同名.png}}；{{任务:a:旧标题}}', instructions: '{{图片： a ：另图.png }}', instr: '{{角色:角色名}} {{附件:本地.png}}', attachments: [image('own', '本地.png')] })
  const g = freeze(graph([a, b, target], [edge('a', 'target'), edge('b', 'target')]))
  const next = get(disconnectReferenceSource(g, 'target', 'a'), 'target')
  assert.equal(next.input, '同名.png 和 另图.png，继续{{图片:b:同名.png}}；上游文字')
  assert.equal(next.instructions, '另图.png'); assert.equal(next.instr, target.instr)
})

test('旧数字引用按断线前槽位转稳定身份，不发生图片序号漂移', () => {
  const own = image('own'), a = node('a', 'image', { title: '场景 山谷', attachments: [image('a')] }), b = node('b', 'image', { attachments: [image('b')] })
  const target = node('target', 'image', { image: { references: [own], prompt: '@图片1 @图片2 @图片3 @图片12 @图片0 {{图片:b:@图片2.png}} {{角色:@图片1}}' } })
  const g = freeze(graph([a, b, target], [edge('a', 'target'), edge('b', 'target')]))
  assert.equal(get(disconnectReferenceSource(g, 'target', 'a'), 'target').image.prompt, '{{参考图:own}} 场景 山谷 {{图片:b:b.png}} @图片12 @图片0 {{图片:b:@图片2.png}} {{角色:@图片1}}')
})

test('不存在普通连线、目标缺失不产生修改，纯断线保留节点数组身份', () => {
  const a = node('a', 'image', { attachments: [image('a')] }), target = node('target', 'video', { videoInputOverride: null, image: { prompt: null }, video: { firstFrameAssetId: 'already-missing' } })
  const onlyVersion = freeze(graph([a, target], [edge('a', 'target', { kind: 'version' })]))
  assert.equal(disconnectReferenceSource(onlyVersion, 'target', 'a'), onlyVersion)
  assert.equal(disconnectReferenceSource(onlyVersion, 'target', 'missing'), onlyVersion)
  const missingTarget = graph([a], [edge('a', 'target')])
  assert.equal(disconnectReferenceSource(missingTarget, 'target', 'a'), missingTarget)
  const g = freeze(graph([a, target], [edge('a', 'target')]))
  assert.equal(disconnectReferenceSource(g, 'target', 'a').nodes, g.nodes)
})

test('连线音视频素材的附件记号不再重新引用断开的资源，同名本地附件保留', () => {
  const a = node('a', 'video', { mediaDisplayOnly: true, attachments: [{ assetId: 'clip', name: '片段.mp4', kind: 'video' }, { assetId: 'audio', name: '配乐.mp3', kind: 'audio' }] })
  const target = node('target', 'video', { input: '{{附件:片段.mp4}} {{附件:配乐.mp3}}', attachments: [{ assetId: 'own-audio', name: '配乐.mp3', kind: 'audio' }] })
  const g = freeze(graph([a, target], [edge('a', 'target')]))
  assert.equal(get(disconnectReferenceSource(g, 'target', 'a'), 'target').input, '片段.mp4 {{附件:配乐.mp3}}')
})
