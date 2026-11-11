import vm from 'node:vm'
import { webcrypto, createHash } from 'node:crypto'
import { installNativeVideoRuntime } from '../doubao-browser/native-video-runtime.js'
import { nativeVideoPage } from '../doubao-browser/native-video-page.js'
import { nativeReferencePage } from '../doubao-browser/native-reference-page.js'
import { videoNodePage } from '../doubao-browser/video-node-page.js'
import { batchPage } from '../doubao-browser/batch-page.js'

const sha = value => createHash('sha256').update(value).digest('hex')
// 只含已核验契约，不包含真实账号、素材、提示词或网页模块编号。
export function nativeFixture() {
  let account = 'fixture', persists = 0, afterPersist = () => {}, mounted = new Set(), imageCount = 0
  const items = {}, nodes = new Map(), drafts = new Map(), inputs = new Map(), props = new Map(), created = [], submitted = []
  const canvasURL = 'https://www.doubao.com/chat/123', key = { canvasId: 'canvas', generation: 1 }
  const projection = { key, status: { phase: 'ready' }, viewport: { x: 0, y: 0, zoom: 1 }, document: { itemsById: items } }
  const instruction = { item_id: 'instruction', instruction_conf: { instruction_item_list: [{ template: JSON.stringify({ selector_list: [
    { template: JSON.stringify({ key: 'video-model', id: 99, option_list: [
      { id: 42, option_key: 'dynamic-fast', display_text: 'Seedance 2.0 Fast' },
      { id: 43, option_key: 'dynamic-standard', display_text: 'Seedance 2.0', subscribe_config: { need_upgrade: true } },
    ] }) },
    { template: JSON.stringify({ collaborated_dropdown_box_id: 99, configs: { 42: { id: 'dynamic-fast', selectors: [
      { template: JSON.stringify({ key: 'video-ratio', option_list: ['16:9','9:16','1:1'].map((value,i) => ({ id: 20+i, option_key: value, display_text: value, message_text: value })) }) },
      { template: JSON.stringify({ key: 'video-duration', lower_bound: 4, upper_bound: 15, step_length: 1 }) },
    ] } } }) },
  ] }) }] } }
  const services = { canvasId: key.canvasId, conversationId: '123', instructionSets: { getSnapshot: () => ({ status: 'ready', data: { video: instruction } }) },
    ensureItemPersisted: async () => { persists++; await afterPersist() }, referenceSelection: { getSnapshot: () => ({ active: false }) },
    drafts: { get: id => drafts.get(id), save: (id, value) => drafts.set(id, value), getPhase: () => 'idle' } }
  const env = { binding: { getProjectionState: () => projection, getViewportSize: () => ({ width: 1200, height: 900 }) },
    viewportRevealRequests: { request: () => { throw Error('禁止抢占视角') } },
    runtime: { key, getStatus: () => ({ phase: 'ready', active: true }), itemCreation: { create(request) {
      const old = Object.values(items).find(n => n.ext?.mojian_video_v1 && n.ext.mojian_video_v1 === request.draft.ext?.mojian_video_v1 || n.ext?.mojian_reference_v1 && n.ext.mojian_reference_v1 === request.draft.ext?.mojian_reference_v1)
      if (old) return { status: 'created', ref: { entityId: old.id } }
      created.push(request)
      const id = request.draft.kind === 'video' ? `new-${created.length}` : `image-${++imageCount}`
      items[id] = { ...structuredClone(request.draft), id, transform: { x: 0, y: 0, ...request.size } }
      if (request.draft.kind === 'video') component(id)
      return { status: 'created', ref: { entityId: id } }
    } } } }
  function component(id) {
    const controller = { generator: true, phase: 'idle', submitInFlight: false, updateGeneratorRatio(ratio) {
      const [w,h] = ratio.split(':').map(Number), old = items[id].transform
      items[id] = { ...items[id], transform: { ...old, width: 1600, height: 1600*h/w } }
    }, submit: async payload => { submitted.push({ id, payload }) } }
    const p = { node: { data: { entityId: id }, canEdit: true }, controller, services }
    props.set(id, p)
    const resource = { dataset: { canvasOpenResourceId: `video:${id}` }, __reactFiber$t: { memoizedProps: p } }
    nodes.set(id, { dataset: { id }, querySelector: () => resource })
  }
  function mount(id) {
    const initial = drafts.get(id), state = { editorValue: {}, actionValue: initial?.actionValues || {}, editorV2Document: initial?.editorV2Document?.document || { type: 'doc', content: [{ type: 'paragraph', content: [] }] } }
    const engine = { runtime: { identity: { inputId: `canvas-generator:canvas:${id}`, chatId: '123' }, stores: { input: { getState: () => state, setState: patch => Object.assign(state, patch) } } },
      editorRuntime: { getDocument: () => state.editorV2Document, runProgrammaticUpdate: fn => fn(), setDocument: doc => { state.editorV2Document = doc.document; state.editorValue = { data: [{ type: 'text', text: doc.textMirror }] } } } }
    inputs.set(id, engine); mounted.add(id)
    return engine
  }
  const surface = { getClientRects: () => [1], __reactFiber$t: { dependencies: { firstContext: { memoizedValue: env } } }, querySelectorAll(selector) {
    if (selector.startsWith('.react-flow')) return [...nodes.values()]
    if (selector.startsWith('[data-canvas-generation-composer')) return [...mounted].map(id => ({ dataset: { canvasGenerationItemId: id }, querySelectorAll: () => [], __reactFiber$t: { dependencies: { firstContext: { memoizedValue: inputs.get(id) } } } }))
    return []
  } }
  const resources = { ResourceRegister() {}, GetFileURL: async () => ({ data: { file_urls: [{ main_url: 'https://example.test/image.png' }] } }) }
  const require = () => ({ resources }); require.m = { dynamic: function() { return { ResourceRegister() {}, GetFileURL() {} } } }
  const sandbox = { document: { querySelectorAll: s => s.startsWith('[role=') ? [surface] : [] }, location: { href: canvasURL }, crypto: webcrypto, TextEncoder,
    __mojianPageRuntimeV1: { get: () => ({ accountOf: () => account, require }) }, setTimeout: (fn,ms) => { const timer = setTimeout(fn,ms); timer.unref(); return timer }, clearTimeout }
  vm.createContext(sandbox)
  vm.runInContext(`(${installNativeVideoRuntime.toString()})()`, sandbox)
  const run = vm.runInContext(`(${nativeVideoPage.toString()})`, sandbox), reference = vm.runInContext(`(${nativeReferencePage.toString()})`, sandbox), node = vm.runInContext(`(${videoNodePage.toString()})`, sandbox), batch = vm.runInContext(`(${batchPage.toString()})`, sandbox)
  function add(id = 'job', count = 0) {
    const job = { id, deviceId: 'device', workflowId: 'workflow', title: id, attempt: 1, batch: { id: 'batch', layout: true, command: 'prepare' }, referenceMode: 'canvas-v1', model: 'seedance-2.0-fast', params: { aspectRatio: '16:9', durationSec: 15, resolution: '720p' }, references: Array.from({ length: count }, (_,i) => ({ assetId: `asset-${i}`, sha256: sha(`image-${i}`), name: `参考${i}.png` })), promptParts: [{ text: `测试正文 ${id}` }] }
    items[id] = { id, title: id, kind: 'video', editor: true, transform: { x: 0, y: 0, width: 2048, height: 2048 }, asset: { kind: 'video', status: 'init' }, ext: { mojian_video_v1: sha(JSON.stringify([sha(account), 'canvas', id, 1])) } }
    component(id)
    return { job, nodeId: id, canvasURL, nativeDraft: true, bindings: [] }
  }
  async function bind(payload, index) {
    const ref = payload.job.references[index], meta = { sha256: ref.sha256, mime: 'image/png', width: 640, height: 480, preview: 'data:image/jpeg;base64,dGVzdA==' }, resource = { uri: `test/${ref.assetId}`, sha256: ref.sha256, ownerHash: sha(account), resourceId: 'resource' }
    const base = { ...payload, index, meta, resource }, planned = await reference('plan-image', base)
    if (!planned.ok) throw Error(JSON.stringify(planned))
    const bound = await reference('bind-image', { ...base, plan: planned.plan })
    if (!bound.ok) throw Error(JSON.stringify(bound))
    payload.bindings[index] = bound.binding
  }
  return { run, reference, node, batch, add, bind, mount, sandbox, env, projection, items, drafts, props, services, inputs, nodes, created, submitted, instruction, canvasURL,
    changeAccount: () => { account = 'different' }, setAfterPersist: fn => { afterPersist = fn }, get persists() { return persists } }
}
