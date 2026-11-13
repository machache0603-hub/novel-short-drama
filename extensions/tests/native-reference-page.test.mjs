import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { webcrypto, createHash } from 'node:crypto'
import { nativeReferencePage } from '../doubao-browser/native-reference-page.js'
import { installPageRuntime } from '../doubao-browser/page-runtime.js'
import { accountFactory, accountExports } from './page-runtime-fixture.mjs'

const sha = text => createHash('sha256').update(text).digest('hex')

test('升级后的批次能恢复旧素材计划和原绑定，不重新上传或创建', async () => {
  const f = fixture(), p = f.payload(0), { plan } = await f.run('plan-image', p)
  f.job.batch = { id: 'legacy-batch' }
  const bound = await f.run('bind-image', { ...f.payload(0), plan })
  assert.equal(bound.ok, true)
  f.resetRuntime()
  const found = await f.run('find-image', f.payload(0))
  assert.equal(found.binding.itemId, bound.binding.itemId)
  assert.equal((await f.run('verify-reference', { ...f.payload(0), bindings: [bound.binding] })).ok, true)
  assert.equal(f.created, 1); assert.equal(f.urlReads, 1)
})

test('同批同账号同画布的相同资产复用，其他批次不共享标记', async () => {
  const f = fixture()
  f.job.batch = { id: 'batch-one' }
  const first = await f.bind(0)
  f.job.id = 'second-job'
  const found = await f.run('find-image', f.payload(0))
  assert.equal(found.binding.itemId, first.binding.itemId)
  assert.equal((await f.run('verify-reference', { ...f.payload(0), bindings: [found.binding] })).ok, true)
  assert.equal(f.created, 1); assert.equal(f.urlReads, 1)
  f.job.batch.id = 'batch-two'
  assert.equal((await f.run('find-image', f.payload(0))).binding, undefined)
  assert.equal((await f.run('verify-reference', { ...f.payload(0), bindings: [found.binding] })).ok, false)
})
test('旧扩展按元数据 jpeg 格式绑定原 .png 名称，不修改摘要和原引用身份',async()=>{
  const f=fixture(),payload=f.payload(0);
  payload.meta.mime='image/jpeg';
  f.modules.MMT.H.GetFileURL=async request=>{
    assert.equal(request.format,'jpeg');
    return {data:{file_urls:[{main_url:'https://image.example/original.jpg'}]}};
  };
  const planned=await f.run('plan-image',payload);assert.equal(planned.ok,true);
  const result=await f.run('bind-image',{...payload,plan:planned.plan});assert.equal(result.ok,true);
  const item=f.projection.document.itemsById[result.binding.itemId];
  assert.equal(item.asset.meta.mime,'image/jpeg');assert.equal(item.asset.imageMeta.original.format,'jpeg');
  assert.equal(f.job.references[0].name,'同名.png');assert.equal(f.job.references[0].mime,'image/png');
  assert.equal((await f.run('verify-reference',{...payload,bindings:[result.binding]})).ok,true);
});

function fixture(count = 1) {
  let account = 'account-one', created = 0, urlReads = 0, persisted = 0
  let document = { type: 'doc', content: [{ type: 'paragraph', content: [] }] }
  let draft = { prompt: '', references: [], attachments: [], actionValues: { 'video-model': 'seedance' } }
  const key = { canvasId: 'canvas', generation: 1 }
  const projection = { key, status: { phase: 'ready', readonly: false }, viewport: { zoom: 1 }, document: { itemsById: { video: { id: 'video', transform: { x: 0, y: 0 } } } } }
  const editor = { getJSON: () => structuredClone(document), schema: { nodes: { canvasReferenceChip: {} }, nodeFromJSON: value => value }, view: { dispatch(tr) { document = { type: 'doc', content: structuredClone(tr.content) } } },
    getText: () => document.content.map(p => (p.content || []).map(n => n.type === 'text' ? n.text : `{{canvas_ref:${encodeURIComponent(n.attrs.targetId)}}}`).join('')).join('\n') }
  Object.defineProperty(editor, 'state', { get: () => ({ doc: { content: { size: 1 } }, tr: { replaceWith(_a, _b, content) { this.content = content; return this }, setMeta() { return this } } }) })
  const service = { canvasId: 'canvas', ensureItemPersisted: async () => { persisted++ }, drafts: { get: () => draft, save: (_id, value) => { draft = value } } }
  const controller = { phase: 'idle', submitInFlight: false }
  const runtime = { key, itemCreation: { create(request) {
    const old = Object.values(projection.document.itemsById).find(n => n.ext?.mojian_reference_v1 === request.draft.ext.mojian_reference_v1)
    if (old) return { status: 'created', ref: { entityId: old.id } }
    created++; const id = 'image-' + created
    projection.document.itemsById[id] = { ...structuredClone(request.draft), id }
    return { status: 'created', ref: { entityId: id } }
  } } }
  const env = { runtime, binding: { getProjectionState: () => projection } }
  const composer = { dataset: { canvasGenerationItemId: 'video' }, getClientRects: () => [1], querySelector: selector => selector === '[contenteditable="true"]' ? { editor } : null,
    __reactFiber$test: { memoizedProps: { itemId: 'video', service, services: service, controller } } }
  const resource = { dataset: { canvasOpenResourceId: 'video:video', canvasGenerationState: 'pending' } }
  const node = { dataset: { id: 'video' }, querySelector: s => s === '[data-canvas-open-resource-id]' ? resource : null }
  const surface = { getClientRects: () => [1], querySelectorAll: s => s.startsWith('[data-canvas-generation-composer') ? [composer] : [node], __reactFiber$test: { dependencies: { firstContext: { memoizedValue: env } } } }
  const modules = { account: accountExports(() => account), MMT: { H: { ResourceRegister() {}, GetFileURL: async () => { urlReads++; return { data: { file_urls: [{ main_url: 'https://image.example/original.png' }] } } } } } }
  const require = id => { if (!modules[id]) throw new TypeError('unknown module'); return modules[id] }
  require.m = { account: accountFactory, MMT: function resourceModule() { return { ResourceRegister() {}, GetFileURL() {} } } }
  const chunks = []; chunks.push = entry => entry[2](require)
  const sandbox = { document: { querySelectorAll: () => [surface] }, location: { href: 'https://www.doubao.com/chat/123' }, __LOADABLE_LOADED_CHUNKS__: chunks, crypto: webcrypto, TextEncoder, setTimeout }
  vm.createContext(sandbox)
  vm.runInContext(`(${installPageRuntime.toString()})()`, sandbox)
  const run = vm.runInContext(`(${nativeReferencePage.toString()})`, sandbox)
  const job = { id: 'job', referenceMode: 'canvas-v1', references: Array.from({ length: count }, (_, i) => ({ assetId: 'asset-' + i, name: '同名.png', mime: 'image/png', sha256: sha('image-' + i) })), promptParts: [{ text: '😀引用：' }, { assetId: 'asset-0' }, { text: '\n重复：' }, { assetId: 'asset-0' }, { text: '，手写【图片1】 & <tag>。' }] }
  const payload = i => ({ job, nodeId: 'video', canvasURL: sandbox.location.href, index: i, meta: { sha256: job.references[i].sha256, width: 640, height: 480, mime: 'image/png', preview: 'data:image/jpeg;base64,dGVzdA==' }, resource: { resourceId: 'resource-' + i, uri: 'service/image-' + i, ownerHash: sha(account), sha256: job.references[i].sha256 } })
  const bind = async i => {
    const p = payload(i), planned = await run('plan-image', p)
    assert.equal(planned.ok, true, JSON.stringify(planned))
    const result = await run('bind-image', { ...p, plan: planned.plan })
    assert.equal(result.ok, true, JSON.stringify(result))
    return { binding: result.binding, plan: planned.plan }
  }
  return { run, job, payload, bind, sandbox, modules, require, projection, resource, controller, resetRuntime: () => { env.binding = { getProjectionState: () => projection } }, get document() { return document }, set document(v) { document = v }, get draft() { return draft }, set draft(v) { draft = v }, get created() { return created }, get urlReads() { return urlReads }, get persisted() { return persisted }, changeAccount: () => { account = 'other' } }
}

test('native canvas references use the renamed resource service after upload registration', async () => {
  const f = fixture(4)
  f.sandbox.rspackChunkapp_flow_chat = f.sandbox.__LOADABLE_LOADED_CHUNKS__
  delete f.sandbox.__LOADABLE_LOADED_CHUNKS__
  f.modules.NE = { HelmetTitle: () => assert.fail('old account ID must not run') }
  f.modules.bl = { renamed: f.modules.MMT.H }; f.require.m.bl = f.require.m.MMT
  delete f.modules.MMT; delete f.require.m.MMT
  const bindings = []
  for (let i = 0; i < 4; i++) bindings.push((await f.bind(i)).binding)
  assert.equal((await f.run('prepare-prompt', { ...f.payload(0), bindings })).ok, true)
  assert.equal((await f.run('verify-prompt', { ...f.payload(0), bindings })).ok, true)
  assert.equal(f.urlReads, 4)
  assert.equal(f.created, 4)
})

test('ambiguous resource services cannot create a canvas image', async () => {
  const f = fixture()
  f.require.m.other = f.require.m.MMT
  f.modules.other = { api: { ResourceRegister() {}, GetFileURL() {} } }
  const result = await f.run('plan-image', f.payload(0))
  assert.equal(result.code, 'direct_reference_adapter')
  assert.equal(f.urlReads, 0)
  assert.equal(f.created, 0)
})

test('native references preserve repeated positions, names and literal text; unmentioned selections become chips', async () => {
  const f = fixture(2), a = await f.bind(0), b = await f.bind(1)
  const p = { ...f.payload(0), bindings: [a.binding, b.binding] }
  assert.equal((await f.run('prepare-prompt', p)).ok, true)
  assert.equal((await f.run('verify-prompt', p)).ok, true)
  assert.equal(f.draft.references.length, 2)
  assert.equal(f.draft.attachments.length, 0)
  assert.equal(f.draft.actionValues['video-model'], 'seedance')
  const chips = f.document.content.flatMap(p => p.content).filter(n => n.type === 'canvasReferenceChip')
  assert.deepEqual(chips.map(n => n.attrs.targetId), ['image-2', 'image-1', 'image-1'])
  assert.match(f.draft.prompt, /手写【图片1】 & <tag>/)
  assert.equal(f.urlReads, 2, 'only URL metadata is read; no original media fetch')
  assert.equal(f.created, 2)
  assert.equal((await f.run('prepare-prompt', p)).ok, true, 'identical prepare is idempotent')
  assert.equal(f.created, 2)
})

test('lost creation replies and fresh page state recover original item; missing item across runtime is not recreated', async () => {
  const f = fixture(), a = await f.bind(0), p = f.payload(0)
  assert.equal((await f.run('bind-image', { ...p, plan: a.plan })).binding.itemId, a.binding.itemId)
  delete f.sandbox.__mojianNativeReferencesV1
  f.resetRuntime()
  assert.equal((await f.run('find-image', p)).binding.itemId, a.binding.itemId)
  delete f.projection.document.itemsById[a.binding.itemId]
  assert.equal((await f.run('bind-image', { ...p, plan: a.plan })).code, 'uncertain')
  assert.equal(f.created, 1)
})

test('draft loss is rebuilt without changing parameter selection or uploading again', async () => {
  const f = fixture(), a = await f.bind(0), p = { ...f.payload(0), bindings: [a.binding] }
  assert.equal((await f.run('prepare-prompt', p)).ok, true)
  assert.equal((await f.run('check-draft', p)).empty, false)
  f.document = { type: 'doc', content: [{ type: 'paragraph' }] }
  f.draft = { prompt: '', attachments: [], references: [], actionValues: { 'video-model': 'changed-model' } }
  assert.equal((await f.run('check-draft', p)).empty, true)
  assert.equal(f.draft.references.length, 0, 'inspection does not change the draft')
  assert.equal((await f.run('prepare-prompt', p)).ok, true)
  assert.equal(f.draft.actionValues['video-model'], 'changed-model')
  assert.equal(f.created, 1)
})

test('native verification tolerates ProseMirror merging adjacent text while retaining reference identity', async () => {
  const f = fixture(), a = await f.bind(0)
  f.job.promptParts = [{ text: '文字' }, { text: '合并' }, { assetId: 'asset-0' }]
  const p = { ...f.payload(0), bindings: [a.binding] }
  assert.equal((await f.run('prepare-prompt', p)).ok, true)
  const content = f.document.content[0].content
  content[0].text += content[1].text
  content.splice(1, 1)
  assert.equal((await f.run('verify-prompt', p)).ok, true)
})

test('manual prompt edits, foreign references and ordinary attachments cannot be silently overwritten', async () => {
  for (const mutate of [
    f => { f.document.content[0].content.push({ type: 'text', text: '用户修改' }) },
    f => { f.draft.references[0].uri = 'service/other' },
    f => { f.draft.attachments.push({ fileKey: 'unexpected' }) },
  ]) {
    const f = fixture(), a = await f.bind(0), p = { ...f.payload(0), bindings: [a.binding] }
    assert.equal((await f.run('prepare-prompt', p)).ok, true)
    mutate(f)
    assert.equal((await f.run('verify-prompt', p)).ok, false)
    assert.equal((await f.run('prepare-prompt', p)).ok, false)
  }
})

test('changed image is rejected even after local receipts are lost; version, owner and node are checked', async () => {
  const f = fixture(), a = await f.bind(0), p = f.payload(0)
  f.projection.document.itemsById[a.binding.itemId].asset.uri = 'service/replaced'
  assert.equal((await f.run('find-image', p)).code, 'uncertain')
  f.projection.document.itemsById[a.binding.itemId].asset.uri = a.binding.uri
  assert.equal((await f.run('find-image', { ...p, meta: { ...p.meta, sha256: sha('other') } })).code, 'uncertain')
  f.changeAccount()
  assert.equal((await f.run('find-image', p)).code, 'uncertain')
  f.resource.dataset.canvasGenerationState = 'generating'
  assert.equal((await f.run('prepare-prompt', { ...p, bindings: [a.binding] })).code, 'uncertain')
  assert.equal(f.created, 1)
})
