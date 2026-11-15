import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { webcrypto } from 'node:crypto'
import { directReferencePage } from '../doubao-browser/direct-reference-page.js'
import { preparationStatus } from '../doubao-browser/preparation-status.js'
import { installPageRuntime } from '../doubao-browser/page-runtime.js'
import { accountFactory, accountExports, serviceFactory, serviceExports, resourceTypeFactory, resourceType } from './page-runtime-fixture.mjs'

function fixture(host, uri = 'service/reference.png') {
  let requests = 0
  const runtime = { getAttachmentParams: () => ({ chatId: 'input-engine-one' }), actions: { addAttachmentDirectly() {}, getAttachments: () => [] }, attachmentsStore: {} }
  const input = { __reactFiber$test: { dependencies: { firstContext: { memoizedValue: runtime } } } }
  const composer = { dataset: { canvasGenerationItemId: 'node' }, getClientRects: () => [1], contains: el => el === input, querySelector: () => input }
  const node = { dataset: { id: 'node' }, querySelector: selector => selector === '[data-canvas-open-resource-id]' ? { dataset: { canvasGenerationState: 'pending' } } : null }
  const surface = { getClientRects: () => [1], querySelectorAll: selector => selector.startsWith('.react-flow__node') ? [node] : [composer] }
  const uploader = { tokenExpired: false, stsToken: { AccessKeyId: 'test-id', SecretAccessKey: 'test-secret', SessionToken: 'test-session' }, authToken: { service_id: 'test-service' }, client: { config: { region: 'test-region' } } }
  const modules = { MMT: { H: { ResourceRegister() {}, GetFileURL() {} } }, account: accountExports(() => 'account-one'), service: serviceExports(async () => ({ getUploader: async () => uploader })), resourceType: { renamed: resourceType } }
  const require = id => { if (!modules[id]) throw new TypeError('unknown module'); return modules[id] }
  require.m = { account: accountFactory, service: serviceFactory, resourceType: resourceTypeFactory, MMT: function resourceModule() { return { ResourceRegister() {}, GetFileURL() {} } } }
  const chunks = []
  chunks.push = entry => entry[2](require)
  const sandbox = {
    location: { href: 'https://www.doubao.com/chat/123' }, document: { querySelectorAll: () => [surface] },
    __LOADABLE_LOADED_CHUNKS__: chunks, crypto: webcrypto, TextEncoder, URL, AbortSignal,
    setTimeout() {}, fetch: async url => {
      requests++
      assert.equal(new URL(url, sandbox.location.href).searchParams.get('Action'), 'ApplyImageUpload')
      return { ok: true, json: async () => ({ Result: { UploadAddress: { StoreInfos: [{ StoreUri: uri, Auth: 'single-file-auth' }], UploadHosts: [host], SessionKey: 'one-upload-session' } } }) }
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(`(${installPageRuntime.toString()})()`, sandbox)
  const run = vm.runInContext(`(${directReferencePage.toString()})`, sandbox)
  const payload = { canvasURL: sandbox.location.href, nodeId: 'node', index: 0, job: { id: 'job' }, meta: { sha256: 'same-image', mime: 'image/png', size: 1024 } }
  return { run, payload, sandbox, modules, require, runtime, get requests() { return requests } }
}

for (const id of ['bl', 'future-resource-module']) {
  test(`resource API discovers ${id} without the old bundle ID or export name`, async () => {
    const f = fixture('tos-d-x-lf.snssdk.com')
    f.modules[id] = { renamed: f.modules.MMT.H }
    f.require.m[id] = f.require.m.MMT
    delete f.modules.MMT; delete f.require.m.MMT
    const result = await f.run('prepare', f.payload)
    assert.equal(result.ok, true)
    assert.equal(f.requests, 1)
  })
}

test('resource API refuses absent, incomplete or ambiguous services before applying an upload', async () => {
  for (const mode of ['missing', 'incomplete', 'ambiguous']) {
    const f = fixture('tos-d-x-lf.snssdk.com')
    if (mode === 'missing') delete f.require.m.MMT
    if (mode === 'incomplete') delete f.modules.MMT.H.GetFileURL
    if (mode === 'ambiguous') {
      f.require.m.another = f.require.m.MMT
      f.modules.another = { api: { ResourceRegister() {}, GetFileURL() {} } }
    }
    const result = await f.run('prepare', f.payload)
    assert.equal(result.code, 'direct_reference_adapter', mode)
    assert.equal(result.ticket, undefined)
    assert.equal(f.requests, 0)
  }
})

test('resource service cache revalidates changed module factories and restores the original ticket', async () => {
  const f = fixture('tos-d-x-lf.snssdk.com')
  const first = await f.run('prepare', f.payload)
  assert.equal(first.ok, true)
  const api = f.modules.MMT.H
  f.require.m.replacement = f.require.m.MMT
  f.modules.replacement = { api }
  delete f.require.m.MMT; delete f.modules.MMT
  f.sandbox.__mojianDirectReferences.records.clear()
  const restored = await f.run('prepare', { ...f.payload, savedTicket: first.ticket })
  assert.equal(restored.ok, true)
  assert.equal(restored.ticket.id, first.ticket.id)
  assert.equal(f.requests, 1)
})

test('JPEG 元数据决定直传文件后缀和资源格式，原 .png 名称不参与推断',async()=>{
  const f=fixture('tos-d-x-lf.snssdk.com');
  f.payload.job.referenceMode='canvas-v1';f.payload.job.references=[{name:'原素材.png',mime:'image/png'}];f.payload.meta.mime='image/jpeg';
  f.sandbox.fetch=async raw=>{
    const url=new URL(raw,f.sandbox.location.href);assert.equal(url.searchParams.get('FileExtension'),'.jpg');
    return {ok:true,json:async()=>({Result:{UploadAddress:{StoreInfos:[{StoreUri:'service/reference.png',Auth:'fixture-auth'}],UploadHosts:['tos-d-x-lf.snssdk.com'],SessionKey:'fixture-session'}}})};
  };
  const prepared=await f.run('prepare',f.payload);assert.equal(prepared.ok,true);
  f.sandbox.fetch=async()=>({ok:true,json:async()=>({Result:{Results:[{Uri:'service/reference.png',UriStatus:2000}]}})});
  f.modules.MMT.H.ResourceRegister=async request=>{
    const info=request.resource_list[0].meta.image_meta.image_info;
    assert.equal(info.format,'jpeg');assert.equal(info.file_name,'原素材.jpg');
    return {code:0,data:{'service/reference.png':{resource_id:'registered'}}};
  };
  const payload={...f.payload,ticketId:prepared.ticket.id};
  assert.equal((await f.run('commit',payload)).ok,true);assert.equal((await f.run('register',payload)).ok,true);
});

test('native registration commits the existing upload without adding an attachment or returning credentials', async () => {
  const f = fixture('tos-d-x-lf.snssdk.com')
  f.payload.job.referenceMode = 'canvas-v1'
  f.sandbox.rspackChunkapp_flow_chat = f.sandbox.__LOADABLE_LOADED_CHUNKS__
  delete f.sandbox.__LOADABLE_LOADED_CHUNKS__
  f.modules.NE = { HelmetTitle: () => assert.fail('old ID is unrelated') }
  f.modules.M0 = { a: Symbol('unrelated') }
  f.modules.ev = { a: () => assert.fail('old enum ID must not run') }
  f.runtime.actions.addAttachmentDirectly = () => assert.fail('native mode must not add an ordinary attachment')
  let registrations = 0
  f.modules.MMT.H.ResourceRegister = async request => {
    registrations++
    assert.equal(request.resource_list[0].uri, 'service/reference.png')
    assert.equal(request.resource_list[0].resource_type, resourceType.Image)
    return { code: 0, data: { 'service/reference.png': { resource_id: 'registered' } } }
  }
  const prepared = await f.run('prepare', f.payload)
  assert.equal(prepared.ok, true)
  const payload = { ...f.payload, ticketId: prepared.ticket.id }
  assert.equal((await f.run('register', payload)).ok, false, 'cannot register before successful commit')
  f.sandbox.fetch = async raw => {
    assert.equal(new URL(raw, f.sandbox.location.href).searchParams.get('Action'), 'CommitImageUpload')
    return { ok: true, json: async () => ({ Result: { Results: [{ Uri: 'service/reference.png', UriStatus: 2000 }] } }) }
  }
  assert.equal((await f.run('commit', payload)).ok, true)
  const result = await f.run('register', payload)
  assert.equal(result.ok, true)
  assert.deepEqual(Object.keys(result.resource).sort(), ['ownerHash', 'resourceId', 'sha256', 'uri'])
  assert.equal(result.resource.uri, 'service/reference.png')
  assert.equal((await f.run('register', payload)).ok, true)
  assert.equal(registrations, 1)
})

test('同名参考图按原URI绑定，用户名称用于原生登记与旧组件附件而非技术序号', async () => {
  for (const native of [true, false]) {
    const f = fixture('tos-d-x-lf.snssdk.com'), attachments = [], infos = []
    const store = { state: { preprocessTaskMap: {} }, getState() { return this.state }, setState(change) { this.state = change(this.state) } }
    const oldRuntime = f.sandbox.__mojianPageRuntimeV1.get()
    f.sandbox.__mojianPageRuntimeV1 = { get: () => ({ ...oldRuntime, resolve(kind) {
      if (kind === 'store') return () => store
      if (kind === 'attachmentStates') return entries => entries.map(entry => ({ ...entry, status: 'Normal', uploadPercent: 100 }))
      return oldRuntime.resolve(kind)
    } }) }
    f.runtime.actions.getAttachments = () => attachments
    f.runtime.actions.addAttachmentDirectly = input => {
      const localKey = 'local-' + attachments.length
      attachments.push({ ...input, localKey })
      store.state.preprocessTaskMap[localKey] = { key: input.fileKey }
    }
    f.payload.job.referenceMode = native ? 'canvas-v1' : 'legacy'
    f.payload.job.references = ['a', 'b'].map(sha256 => ({ name: '人物 林昭.png', sha256 }))
    f.modules.MMT.H.ResourceRegister = async request => {
      infos.push(request.resource_list[0])
      return { code: 0, data: { [request.resource_list[0].uri]: { resource_id: 'resource-' + infos.length } } }
    }
    for (let index = 0; index < 2; index++) {
      const uri = `service/reference-${index}.png`
      f.sandbox.fetch = async raw => {
        const action = new URL(raw, f.sandbox.location.href).searchParams.get('Action')
        return { ok: true, json: async () => ({ Result: action === 'ApplyImageUpload'
          ? { UploadAddress: { StoreInfos: [{ StoreUri: uri, Auth: 'auth' }], UploadHosts: ['tos-d-x-lf.snssdk.com'], SessionKey: 'session-' + index } }
          : { Results: [{ Uri: uri, UriStatus: 2000 }] } }) }
      }
      const payload = { ...f.payload, index, meta: { ...f.payload.meta, sha256: index ? 'b' : 'a', preview: 'data:image/jpeg;base64,YQ==' } }
      const first = await f.run('prepare', payload)
      assert.equal(first.ok, true)
      payload.ticketId = first.ticket.id
      assert.equal((await f.run('commit', payload)).ok, true)
      assert.equal((await f.run(native ? 'register' : 'bind', payload)).ok, true)
      assert.equal(infos[index].uri, uri)
      assert.equal(infos[index].meta.image_meta.image_info.file_name, '人物 林昭.png')
      if (!native) {
        assert.equal((await f.run('bind', payload)).ok, true, '重复核对只认原URI')
        infos.pop()
        assert.equal(attachments[index].fileName, '人物 林昭.png')
        assert.equal(attachments[index].fileKey, uri)
      }
    }
    assert.equal(native ? attachments.length : new Set(attachments.map(item => item.localKey)).size, native ? 0 : 2)
  }
})

test('参考图名字截断保留正确扩展名，SHA不一致在上传前拒绝', async () => {
  const f = fixture('tos-d-x-lf.snssdk.com')
  f.payload.job.referenceMode = 'canvas-v1'
  f.payload.job.references = [{ name: '人物'.repeat(180) + '.webp', sha256: 'different' }]
  assert.equal((await f.run('prepare', f.payload)).code, 'uncertain')
  assert.equal(f.requests, 0)
  f.payload.job.references[0].sha256 = f.payload.meta.sha256
  const first = await f.run('prepare', f.payload), payload = { ...f.payload, ticketId: first.ticket.id }
  f.sandbox.fetch = async () => ({ ok: true, json: async () => ({ Result: { Results: [{ Uri: 'service/reference.png', UriStatus: 2000 }] } }) })
  f.modules.MMT.H.ResourceRegister = async request => {
    const name = request.resource_list[0].meta.image_meta.image_info.file_name
    assert.ok(name.length <= 255)
    assert.ok(name.endsWith('.png'))
    assert.ok(!/[\uD800-\uDBFF]$/.test(name.slice(0, -4)))
    return { code: 0, data: { 'service/reference.png': { resource_id: 'r' } } }
  }
  assert.equal((await f.run('commit', payload)).ok, true)
  assert.equal((await f.run('register', payload)).ok, true)
})

for (const host of ['tos-hl-x.snssdk.com', 'tos-lf-x.snssdk.com', 'tos-d-x-lf.snssdk.com', 'tos-lq-x.bytedancevod.com', 'tos-d-cm-hl.snssdk.com', 'tos-d-ct-lf.snssdk.com', 'tos-d-cu-lq.bytedancevod.com', 'tos-nc2-slb1.bytecdn.cn', 'tos-nc2-slb2.bytecdn.cn', 'tos-lf-x-tob.bytecdn.cn', 'tos-lq-x-tob.bytecdn.cn', 'tos-hl-x-tob.bytecdn.cn']) {
  test(`网页分配 ${host} 时准备成功，页面重载后恢复同一上传授权`, async () => {
    const f = fixture(host)
    const first = await f.run('prepare', f.payload)
    assert.equal(first.ok, true)
    assert.equal(first.ticket.url, `https://${host}/upload/v1/service/reference.png`)
    assert.equal(f.requests, 1)
    f.sandbox.__mojianDirectReferences.records.clear()
    const recovered = await f.run('prepare', { ...f.payload, savedTicket: first.ticket })
    assert.equal(recovered.ok, true)
    assert.equal(recovered.ticket.id, first.ticket.id)
    assert.equal(recovered.ticket.url, first.ticket.url)
    assert.equal(f.requests, 1)
  })
}

test('新授权拒绝未核验主机与异常单文件路径', async () => {
  const invalid = [
    ['tos-d-x-lf.snssdk.com.evil.example'], ['unverified.snssdk.com'], ['127.0.0.1'], ['tos-lq-x.bytedancevod.com.evil.example'], ['unverified.bytedancevod.com'], ['unverified.bytecdn.cn'],
    ['tos-d-x-lf.snssdk.com:443'], ['user@tos-d-x-lf.snssdk.com'],
    ['tos-unknown.snssdk.com'], ['tos-d-unknown-hl.snssdk.com'], ['tos-d-cm-unknown.snssdk.com'], ['tos-d-cm-hl.snssdk.com.evil.example'],
    ['tos-d-x-lf.snssdk.com', 'service/../reference.png'], ['tos-d-x-lf.snssdk.com', 'service/%2e%2e/reference.png'],
    ['tos-d-x-lf.snssdk.com', 'service/reference.png?token=secret'], ['tos-d-x-lf.snssdk.com', 'service//reference.png'],
  ]
  for (const [host, uri] of invalid) {
    const f = fixture(host, uri)
    const result = await f.run('prepare', f.payload)
    assert.equal(result.ok, false, `${host}/${uri}`)
    assert.equal(result.code, 'direct_reference_adapter')
    assert.equal(result.ticket, undefined)
  }
})

test('恢复授权时校验主机、路径、账号与原素材，不重新申请上传', async () => {
  const f = fixture('tos-d-x-lf.snssdk.com')
  const first = await f.run('prepare', f.payload)
  for (const patch of [
    { url: first.ticket.url.replace('https:', 'http:') }, { url: first.ticket.url + '?key=secret' },
    { url: first.ticket.url.replace('tos-d-x-lf.snssdk.com', 'unverified.snssdk.com') },
    { uri: 'service/different.png' }, { ownerHash: 'other-account' }, { sha256: 'different-image' },
  ]) {
    f.sandbox.__mojianDirectReferences.records.clear()
    const result = await f.run('prepare', { ...f.payload, savedTicket: { ...first.ticket, ...patch } })
    assert.equal(result.ok, false, JSON.stringify(patch))
    assert.equal(result.code, 'uncertain')
    assert.equal(f.requests, 1)
  }
})

test('上传准备与适配错误不会要求用户寻找授权按钮', () => {
  const job = { references: [{}], preparation: { step: 'direct-prepare', referenceNumber: 1 } }
  assert.match(preparationStatus({}, job), /准备素材上传/)
  assert.match(preparationStatus({ errorCode: 'direct_reference_adapter' }, job), /无需手动授权/)
})
