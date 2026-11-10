import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { randomUUID } from 'node:crypto'
import { installPageRuntime } from '../doubao-browser/page-runtime.js'
import { accountFactory, accountExports, serviceFactory, serviceExports, resourceTypeFactory, resourceType } from './page-runtime-fixture.mjs'

function fixture(name = 'rspackChunkapp_flow_chat') {
  const env = { account: 'one', calls: 0 }
  const modules = { FA: accountExports(() => env.account), upload: serviceExports(async key => { env.calls++; return { key } }), type: { enum: resourceType } }
  const require = id => { assert.ok(modules[id], id); return modules[id] }
  require.m = { FA: accountFactory, upload: serviceFactory, type: resourceTypeFactory }
  let captures = 0
  const chunks = Object.assign([], { push: entry => { captures++; entry[2](require) } })
  const sandbox = vm.createContext({ [name]: chunks, crypto: { randomUUID } })
  vm.runInContext(`(${installPageRuntime.toString()})()`, sandbox)
  return { env, modules, require, chunks, sandbox, get: () => sandbox.__mojianPageRuntimeV1.get(), captures: () => captures }
}

for (const runtime of ['__LOADABLE_LOADED_CHUNKS__', 'rspackChunkapp_flow_chat']) test(`${runtime}: renamed capabilities retain account identity without side effects`, async () => {
  const f = fixture(runtime), a = f.get()
  assert.equal(a.accountOf(), 'one')
  f.env.account = 'two'; assert.equal(a.accountOf(), 'two')
  assert.equal(a.resolve('resourceType').Image, 2)
  const service = a.resolve('service'); assert.equal(f.env.calls, 0, 'discovery never loads upload services')
  assert.equal((await service('attachmentUploadStoreService')).key, 'attachmentUploadStoreService')
  assert.equal(f.env.calls, 1)
  assert.equal(f.get().accountOf, a.accountOf); assert.equal(f.captures(), 1)
})

test('unrecognized runtime, colliding old IDs, ambiguous account and service fail without calling unrelated functions', () => {
  const unsupported = fixture('unknownChunks'); assert.throws(() => unsupported.get(), /direct_reference_adapter/)
  const f = fixture()
  f.modules.NE = { a: () => assert.fail('old id') }; f.require.m.NE = function unrelated() {}
  assert.equal(f.get().accountOf(), 'one')
  const duplicate = fixture(); duplicate.require.m.second = accountFactory; duplicate.modules.second = accountExports(() => 'two')
  assert.throws(() => duplicate.get(), /direct_reference_adapter/)
  const s = fixture(); s.require.m.second = serviceFactory; s.modules.second = serviceExports(() => assert.fail('ambiguous service called'))
  assert.throws(() => s.get().resolve('service'), /direct_reference_adapter/)
  assert.equal(s.env.calls, 0)
})

test('changed factory invalidates identity cache and two distinct runtimes cannot mix accounts', () => {
  const f = fixture(); const first = f.get().accountOf
  delete f.require.m.FA; delete f.modules.FA
  f.require.m.newIdentity = accountFactory; f.modules.newIdentity = accountExports(() => 'new')
  assert.notEqual(f.get().accountOf, first); assert.equal(f.get().accountOf(), 'new')
  f.sandbox.__LOADABLE_LOADED_CHUNKS__ = f.chunks
  assert.equal(f.get().accountOf(), 'new', 'same runtime alias is harmless')
  const other = fixture('__LOADABLE_LOADED_CHUNKS__')
  f.sandbox.__LOADABLE_LOADED_CHUNKS__ = other.chunks
  assert.throws(() => f.get(), /direct_reference_adapter/)
})

test('legacy attachment store and selector are resolved by their own contracts, not old IDs', () => {
  const f = fixture(), store = { getState: () => ({ ready: true }) }
  f.require.m.newStore = function () { return ['chat-ioc-manager: cannot bind empty store', 'storeContainer', 'getAsyncStore'] }
  f.modules.newStore = { renamed: name => { if (name !== 'attachmentUploadStore') throw Error('not found; use getAsyncStore'); return store } }
  f.require.m.newSelector = function () { return ['attachmentStatesSelector', 'preprocessTaskMap', 'uploadPercent'] }
  const selector = (items, state) => items.map(item => ({ ...item, uploadPercent: state.preprocessTaskMap[item.id]?.percent }))
  f.modules.newSelector = { attachmentStatesSelector: selector }
  assert.equal(f.get().resolve('store')('attachmentUploadStore'), store)
  assert.equal(f.get().resolve('attachmentStates'), selector)
  assert.equal(f.env.calls, 0)
})
