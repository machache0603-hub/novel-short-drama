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
  if (path.endsWith('.json')) return JSON.parse(readFileSync(path, 'utf8'))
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
const logic = name => load(resolve(root, name + '.ts'))
const attachment = (id, name = id + '.png') => ({ assetId: id, name, kind: 'img', mime: 'image/png', size: 20 })
const node = (id, extra = {}) => ({ id, title: '用户命名', role: 'image', attachments: [], icon: 'image', io: false, x: 0, y: 0, model: '', instructions: '', instr: '', input: '', reads: [], writes: [], ...extra })
const version = (id, name) => ({ id: 'v-' + id, source: 'asset', attachment: attachment(id, name), createdAt: '' })

test('多版本只采用明确选择项，旧附件指向B时仍可识别，歧义不取第一张', () => {
  const { currentImage } = logic('imageTask'), versions = [version('a'), version('b')]
  const source = node('source', { imageHistory: versions, imageCurrentId: 'v-b', attachments: [versions[0].attachment] })
  assert.equal(currentImage(source).attachment.assetId, 'b')
  assert.equal(currentImage({ ...source, imageCurrentId: 'missing' }), undefined)
  assert.equal(currentImage({ ...source, imageCurrentId: undefined, attachments: [] }), undefined)
  assert.equal(currentImage({ ...source, imageCurrentId: undefined, attachments: [versions[1].attachment] }).id, 'v-b')
  assert.equal(currentImage(node('legacy', { attachments: [attachment('legacy')] })).attachment.assetId, 'legacy')
})

test('图片和视频的新连线参考使用用户标题与采用B，历史原名和旧快照不变', () => {
  const source = node('source', { title: '人物 林昭', imageHistory: [version('a', '1.png'), version('b', '2.png')], imageCurrentId: 'v-b', attachments: [attachment('a', '1.png')] })
  const before = structuredClone(source), target = node('target', { image: { references: [attachment('fixed', '固定参考.png')] } })
  const video = node('video', { role: 'video', attachments: [attachment('fixed', '固定参考.png')] })
  const refs = [logic('imageReferences').collectImageReferences(target, [source, target], [{ from: source.id, to: target.id }]), logic('videoModes').collectVideoReferences(video.id, [source, video], [{ from: source.id, to: video.id }])]
  for (const items of refs) {
    assert.deepEqual(items.map(item => [item.assetId, item.name]), [['fixed', '固定参考.png'], ['b', '人物 林昭']])
    assert.equal(items[1].nodeId, source.id)
  }
  assert.deepEqual(source, before)
  const picker = logic('composerReferenceSources').composerReferenceSources({ nodes: [source, target], wfId: 'canvas' }, target.id)
  assert.equal(picker.canvas()[0].image.assetId, 'b')
  assert.equal(picker.canvas()[0].image.name, source.title)
})

test('数字及特殊字符的用户命名保留，节点记号安全标签仍按ID绑定', () => {
  const { imageNodeName, imageNodeReference, imageNodeToken } = logic('imageNaming')
  const source = node('n', { title: '1', attachments: [attachment('a')] })
  assert.equal(imageNodeName(source), '1')
  assert.equal(imageNodeReference(source).name, '1')
  assert.equal(imageNodeToken('n', '场景 {一}\n版本'), '{{图片:n:场景  一  版本}}')
  const { referenceMetaResolver } = logic('refInput')
  const metas = ['a', 'b'].map(id => ({ name: '同名', kind: 'img', thumb: id, nodeId: id, token: imageNodeToken(id, '同名') }))
  assert.equal(referenceMetaResolver(metas)('{{图片:b:旧名字}}').thumb, 'b')
})

test('旧附件名称记号遇同名不认其中一张，新资产ID记号各自准确', () => {
  const { referenceMetaResolver } = logic('refInput')
  const metas = ['a', 'b'].map(id => ({ name: '同名.png', kind: 'img', thumb: id }))
  assert.equal(referenceMetaResolver(metas)('{{附件:同名.png}}'), undefined)
  assert.equal(referenceMetaResolver(metas.map(meta => ({ ...meta, token: `{{参考图:${meta.thumb}}}` })))('{{参考图:b}}').thumb, 'b')
  assert.equal(referenceMetaResolver(metas.map(meta => ({ ...meta, token: '{{参考图:旧共享图}}' })))('{{参考图:旧共享图}}'), undefined)
})

test('同名上传按请求序号保留原名，资产ID与存储名不改写，响应不全拒绝', () => {
  const { uploadedAttachmentNames } = logic('uploadedAttachmentNames')
  const assets = ['a', 'b'].map((id, i) => ({ id, name: `图片 (${i + 1}).png`, path: `目录/图片 (${i + 1}).png`, kind: 'img', mime: 'image/png', size: 20 }))
  const before = structuredClone(assets)
  assert.deepEqual(uploadedAttachmentNames(assets, [{ name: '图片.png' }, { name: '图片.png' }]).map(item => [item.assetId, item.name]), [['a', '图片.png'], ['b', '图片.png']])
  assert.deepEqual(assets, before)
  assert.throws(() => uploadedAttachmentNames(assets, [{ name: '图片.png' }]), /结果不完整/)
})

test('手动命名和未知旧标题不被提示词自动改名，新自动标题可采用上传名', () => {
  const { imageTaskTitle } = logic('imageTaskTitle'), { appendImage } = logic('imageTask')
  for (const title of ['1', '图片', '图片 1', '人物 林昭']) {
    const source = node('n', { title, titleSource: 'user' })
    assert.equal(imageTaskTitle(source, '人物名称：林强'), '')
    assert.equal(appendImage(source, attachment('a', '上传.png'), 'upload', 'v', '').title, title)
    assert.equal(imageTaskTitle({ ...source, titleSource: undefined }, '人物名称：林强'), '')
  }
  const automatic = node('n', { title: '图片 1', titleSource: 'auto' })
  assert.equal(imageTaskTitle(automatic, '人物名称：林强'), '林强')
  assert.equal(appendImage(automatic, attachment('a', '上传.png'), 'upload', 'v', '').title, '上传.png')
  const configured = logic('taskDefaults').applyTaskDefaults(automatic, { items: { image: { enabled: true, title: '图片 1', prompt: '' } } })
  assert.equal(configured.titleSource, 'user')
  assert.equal(imageTaskTitle(configured, '人物名称：林强'), '')
})
