// Installed in MAIN before the page adapters. Only the two observed Doubao
// runtimes are supported; module IDs/export letters are build artifacts.
// Resolving a capability never calls a service, uploads a file or submits work.
export function installPageRuntime() {
  if (globalThis.__mojianPageRuntimeV1?.version === 1) return
  const runtimes = new WeakMap(), capabilities = new WeakMap()
  const sourceOf = value => typeof value === 'function' ? Function.prototype.toString.call(value) : ''
  const contracts = {
    account: {
      module: s => s.includes('.getState().userInfo') && s.includes('user_id_str') && s.includes('isUserInfoLoaded') && s.includes('.subscribe('),
      value: v => typeof v === 'function' && v.length === 0 && sourceOf(v).includes('.getState().userInfo') && sourceOf(v).includes('user_id_str') && !/setState|subscribe|useState|useEffect/.test(sourceOf(v)),
    },
    service: {
      module: s => s.includes('chat-ioc-manager: cannot bind empty service') && s.includes('serviceContainer') && s.includes('resourceStore'),
      value: v => /^async\b/.test(sourceOf(v)) && sourceOf(v).includes('.load('),
    },
    resourceType: {
      module: s => s.includes('WaitForParse') && s.includes('RiskControl') && s.includes('Image') && s.includes('Video'),
      value: v => v && typeof v === 'object' && ['Unknown', 'File', 'Image', 'Audio', 'Video', 'URL'].every(k => Number.isInteger(v[k]) && v[v[k]] === k),
    },
    store: {
      module: s => s.includes('chat-ioc-manager: cannot bind empty store') && s.includes('storeContainer') && s.includes('getAsyncStore'),
      value: v => typeof v === 'function' && !/^async\b/.test(sourceOf(v)) && sourceOf(v).includes('getAsyncStore') && sourceOf(v).includes('not found'),
    },
    attachmentStates: {
      module: s => s.includes('attachmentStatesSelector') && s.includes('preprocessTaskMap') && s.includes('uploadPercent'),
      value: v => typeof v === 'function' && sourceOf(v).includes('preprocessTaskMap') && sourceOf(v).includes('uploadPercent'),
      name: 'attachmentStatesSelector',
    },
  }
  function resolve(require, kind) {
    const contract = contracts[kind]
    if (!contract) throw Error('direct_reference_adapter')
    let cache = capabilities.get(require)
    if (!cache) { cache = new Map(); capabilities.set(require, cache) }
    const saved = cache.get(kind)
    if (saved && require.m?.[saved.id] === saved.factory && contract.value(saved.value)) return saved.value
    cache.delete(kind)
    const modules = Object.entries(require.m || {})
    if (!modules.length || modules.length > 20000) throw Error('direct_reference_adapter')
    const candidates = modules.filter(([, factory]) => contract.module(sourceOf(factory)))
    if (!candidates.length || candidates.length > 16) throw Error('direct_reference_adapter')
    const matches = new Map()
    for (const [id, factory] of candidates) {
      const exported = require(id)
      const values = contract.name ? [exported?.[contract.name]] : typeof exported === 'function' ? [exported] : Object.values(exported || {})
      if (values.length > 200) throw Error('direct_reference_adapter')
      for (const value of values) if (contract.value(value)) matches.set(value, { id, factory, value })
    }
    if (matches.size !== 1) throw Error('direct_reference_adapter')
    const match = [...matches.values()][0]
    cache.set(kind, match)
    return match.value
  }
  function get() {
    const chunks = [...new Set([globalThis.__LOADABLE_LOADED_CHUNKS__, globalThis.rspackChunkapp_flow_chat].filter(Array.isArray))]
    const found = new Set()
    for (const chunk of chunks) {
      let captured = runtimes.get(chunk)
      if (!captured || captured.push !== chunk.push) {
        let require
        chunk.push([[`mojian-runtime-${crypto.randomUUID()}`], {}, value => { require = value }])
        if (typeof require !== 'function' || !require.m || typeof require.m !== 'object') continue
        captured = { require, push: chunk.push }; runtimes.set(chunk, captured)
      }
      found.add(captured.require)
    }
    // Coexisting unrelated builds must not select a different account/store.
    if (found.size !== 1) throw Error('direct_reference_adapter')
    const require = [...found][0], accountOf = resolve(require, 'account')
    return { require, accountOf, resolve: kind => resolve(require, kind) }
  }
  globalThis.__mojianPageRuntimeV1 = { version: 1, get }
}
