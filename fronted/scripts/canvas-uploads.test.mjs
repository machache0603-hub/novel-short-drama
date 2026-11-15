import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url), cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const exports = {}; cache.set(file, exports)
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('exports', 'require', js)(exports, name => {
    if (!name.startsWith('.')) return require(name)
    const base = resolve(dirname(file), name)
    return load([base, `${base}.ts`].find(existsSync))
  })
  return exports
}
const { createCanvasUploads, CANVAS_UPLOAD_TIMEOUT_MS } = load(resolve(root, 'src/pages/storyboard-flow/logic/canvasUploadState.ts'))
const { canvasImageNodes } = load(resolve(root, 'src/pages/storyboard-flow/logic/canvasImages.ts'))
const settle = () => new Promise(resolve => setImmediate(resolve))
const target = { workflowId: 'wf_a', sequence: 1, worldX: 10, worldY: 20 }
const file = (name = '营地.png') => new File(['image bytes'], name, { type: 'image/png' })
const asset = (id = 'asset-a') => ({ id, name: `${id}.png`, kind: 'img', mime: 'image/png', size: 11 })
function fixture(context, extra = {}) {
  let previews = [], counter = 0, current = true
  const pending = [], uploaded = [], notices = [], snapshots = []
  const controller = createCanvasUploads({
    dir: '工作流附件', canUpload: () => true, isCurrent: () => current,
    onChange: value => { previews = value; snapshots.push(value) },
    onUploading: delta => { counter += delta; assert.ok(counter >= 0) },
    onNotice: value => notices.push(value),
    onUploaded: (assets, destination, positions) => uploaded.push({ assets, destination, positions }),
    upload: (_dir, files, _paths, _conflict, signal) => new Promise((resolve, reject) => pending.push({ files, signal, resolve, reject })),
    ...extra,
  })
  controller.activate()
  context.after(() => controller.dispose())
  return { controller, pending, uploaded, notices, snapshots, get previews() { return previews }, get counter() { return counter }, invalidate: () => { current = false } }
}

test('uploading previews move without mutating a published React snapshot or publishing each move', async context => {
  const state = fixture(context)
  state.controller.start([file()], target)
  const preview = state.previews[0], changes = state.snapshots.length
  assert.deepEqual(state.controller.beginMove(preview.id), { x: 10, y: 20 })
  state.controller.move(preview.id, { x: -80, y: 190 })
  assert.equal(state.snapshots.length, changes)
  assert.deepEqual({ x: preview.x, y: preview.y }, { x: 10, y: 20 })
  state.controller.endMove(preview.id)
  assert.deepEqual({ x: state.previews[0].x, y: state.previews[0].y }, { x: -80, y: 190 })
  assert.equal(state.uploaded.length, 0)
  state.pending[0].resolve([asset()]); await settle()
  assert.deepEqual(state.uploaded[0].positions.get('asset-a'), { x: -80, y: 190 })
  assert.equal(state.previews.length, 0)
  assert.equal(state.counter, 0)
})

test('a completed transfer waits for the gesture and places at the final position without another upload', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const state = fixture(context)
  state.controller.start([file()], target)
  const id = state.previews[0].id
  state.controller.beginMove(id)
  state.pending[0].resolve([asset()]); await settle()
  assert.equal(state.previews[0].status, 'ready')
  assert.equal(state.controller.isBusy(), false)
  assert.equal(state.counter, 0)
  assert.equal(state.uploaded.length, 0)
  context.mock.timers.tick(CANVAS_UPLOAD_TIMEOUT_MS + 1)
  assert.equal(state.previews[0].status, 'ready')
  state.controller.move(id, { x: 310, y: 240 })
  state.controller.endMove(id)
  assert.deepEqual(state.uploaded[0].positions.get('asset-a'), { x: 310, y: 240 })
  assert.equal(state.pending.length, 1)
})

test('each image in a batch keeps its own moved position and server attachment order', async context => {
  const state = fixture(context)
  state.controller.start([file('第一张.png'), file('第二张.png')], target)
  const [first, second] = state.previews
  state.controller.beginMove(first.id); state.controller.move(first.id, { x: 90, y: 300 }); state.controller.endMove(first.id)
  state.controller.beginMove(second.id); state.controller.move(second.id, { x: -210, y: -70 }); state.controller.endMove(second.id)
  state.pending[0].resolve([asset('a'), asset('b')]); await settle()
  const placed = state.uploaded[0]
  let next = 0
  const nodes = canvasImageNodes(placed.assets.map(a => ({ assetId: a.id, name: a.name, kind: a.kind })), target, () => `node-${++next}`, '', placed.positions)
  assert.deepEqual(nodes.map(node => ({ x: node.x, y: node.y })), [{ x: 90, y: 300 }, { x: -210, y: -70 }])
  assert.deepEqual(nodes.map(node => node.attachments[0].assetId), ['a', 'b'])
  assert.deepEqual(nodes.map(node => node.title), ['第一张.png', '第二张.png'])
  assert.deepEqual(nodes.map(node => node.attachments[0].name), ['第一张.png', '第二张.png'])
})

test('network failure and manual retry retain preview identity and position', async context => {
  const state = fixture(context)
  state.controller.start([file()], target)
  const preview = state.previews[0]
  state.pending[0].reject(new Error('无法连接服务器')); await settle()
  assert.equal(state.previews[0].status, 'failed')
  state.controller.beginMove(preview.id); state.controller.move(preview.id, { x: 500, y: 600 }); state.controller.endMove(preview.id)
  state.controller.retry(preview.batchId)
  assert.equal(state.previews[0].id, preview.id)
  assert.equal(state.previews[0].url, preview.url)
  assert.equal(state.previews[0].status, 'uploading')
  state.pending[1].resolve([asset()]); await settle()
  assert.deepEqual(state.uploaded[0].positions.get('asset-a'), { x: 500, y: 600 })
  assert.equal(state.counter, 0)
})

test('timeout aborts and releases even a transport that never honors AbortSignal', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const state = fixture(context)
  state.controller.start([file()], target)
  const batch = state.previews[0].batchId
  context.mock.timers.tick(CANVAS_UPLOAD_TIMEOUT_MS); await settle()
  assert.equal(state.previews[0].status, 'failed')
  assert.match(state.previews[0].error, /超时.*资产库/)
  assert.equal(state.counter, 0)
  assert.equal(state.controller.isBusy(), false)
  assert.equal(state.pending[0].signal.aborted, true)
  state.controller.retry(batch)
  state.pending[0].resolve([asset('late')]); await settle()
  assert.equal(state.uploaded.length, 0)
  assert.equal(state.counter, 1)
  state.pending[1].resolve([asset('current')]); await settle()
  assert.equal(state.uploaded[0].assets[0].id, 'current')
  assert.equal(state.counter, 0)
})

test('cancellation unlocks immediately and an old finally cannot release a new upload', async context => {
  const state = fixture(context)
  state.controller.start([file()], target)
  const preview = state.previews[0]
  state.controller.cancel(preview.batchId)
  assert.equal(state.counter, 0)
  assert.equal(state.previews[0].status, 'cancelled')
  state.controller.retry(preview.batchId)
  await settle()
  assert.equal(state.counter, 1)
  assert.equal(state.controller.isBusy(), true)
  state.pending[0].resolve([asset('late')]); await settle()
  assert.equal(state.uploaded.length, 0)
  state.pending[1].resolve([asset()]); await settle()
  assert.equal(state.uploaded.length, 1)
  assert.equal(state.counter, 0)
})

test('switching away and returning cannot attach a stale result or change the new upload counter', async context => {
  const state = fixture(context)
  state.controller.start([file('旧.png')], target)
  state.controller.reset()
  assert.equal(state.counter, 0)
  assert.equal(state.previews.length, 0)
  state.controller.start([file('新.png')], { ...target, sequence: 3 })
  state.pending[0].resolve([asset('old')]); await settle()
  assert.equal(state.uploaded.length, 0)
  assert.equal(state.counter, 1)
  state.pending[1].resolve([asset('new')]); await settle()
  assert.equal(state.uploaded[0].destination.sequence, 3)
  assert.equal(state.counter, 0)
})

test('an invalidated destination discards the placeholder instead of leaving it uploading forever', async context => {
  const state = fixture(context)
  state.controller.start([file()], target)
  state.invalidate()
  state.pending[0].resolve([asset()]); await settle()
  assert.equal(state.uploaded.length, 0)
  assert.deepEqual(state.previews, [])
  assert.equal(state.counter, 0)
})

test('partial or malformed asset responses retain failed previews without claiming success', async context => {
  for (const response of [[], undefined, [asset('a'), asset('b')], [{ id: 'a', kind: 'doc' }]]) {
    const state = fixture(context)
    state.controller.start([file()], target)
    state.pending[0].resolve(response); await settle()
    assert.equal(state.uploaded.length, 0)
    assert.equal(state.previews[0].status, 'failed')
    assert.match(state.previews[0].error, /完整素材/)
    assert.equal(state.counter, 0)
  }
})

test('placement errors are recoverable using already uploaded assets without repeating the POST', async context => {
  let fail = true, placed = 0
  const state = fixture(context, { onUploaded: () => { if (fail) throw new Error('placement unavailable'); placed++ } })
  state.controller.start([file()], target)
  const id = state.previews[0].batchId
  state.pending[0].resolve([asset()]); await settle()
  assert.equal(state.previews[0].status, 'failed')
  assert.match(state.previews[0].error, /素材已上传/)
  assert.equal(state.counter, 0)
  fail = false; state.controller.retry(id)
  assert.equal(placed, 1)
  assert.equal(state.pending.length, 1)
  assert.equal(state.previews.length, 0)
})

test('reset, removal and disposal release blob URLs and counters once', async context => {
  const revoked = []
  context.mock.method(URL, 'revokeObjectURL', value => revoked.push(value))
  const state = fixture(context)
  state.controller.start([file(), file('第二张.png')], target)
  const urls = state.previews.map(preview => preview.url)
  state.controller.dispose(); state.controller.dispose()
  assert.equal(state.counter, 0)
  assert.deepEqual(revoked, urls)
  state.pending[0].resolve([asset('a'), asset('b')]); await settle()
  assert.equal(state.uploaded.length, 0)
})

test('read-only or invalid input never starts a transfer; old grid positions remain compatible', context => {
  const state = fixture(context, { canUpload: () => false })
  state.controller.start([file()], target)
  assert.equal(state.pending.length, 0)
  const invalid = fixture(context)
  invalid.controller.start([file('bad.exe')], target)
  assert.equal(invalid.pending.length, 0)
  assert.match(invalid.notices[0], /不支持/)
  let next = 0
  const nodes = canvasImageNodes([{ assetId: 'a', name: 'A.png', kind: 'img' }, { assetId: 'b', name: 'B.png', kind: 'img' }], target, () => `node-${++next}`, '')
  assert.deepEqual(nodes.map(node => ({ x: node.x, y: node.y })), [{ x: 10, y: 20 }, { x: 330, y: 20 }])
})
