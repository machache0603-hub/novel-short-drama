import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const logic = new URL('../src/pages/storyboard-flow/logic/', import.meta.url)
function load(name, imports) {
  const module = { exports: {} }
  const source = ts.transpileModule(readFileSync(new URL(name + '.ts', logic), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  new Function('require', 'module', 'exports', source)(name => {
    assert.ok(name in imports, `unexpected import: ${name}`)
    return imports[name]
  }, module, module.exports)
  return module.exports
}
class ApiError extends Error { constructor(status) { super(`HTTP ${status}`); this.status = status } }
const { resultFromRun } = load('nodeResults', { '../../../api/asset': { assetRawUrl: id => '/assets/' + id }, './imageTask': { imageVersions: node => node.imageHistory ?? [] }, './imageNaming': { imageNodeName: node => node.title } })
const fullState = {
  status: 'done', output: '', outputAssetId: 'asset-v1', outputMime: 'video/mp4', generationId: 'gen-v1',
  videoSnapshot: { prompt: '第一段\n第二段', model: 'video:model', params: { durationSec: 15 }, references: [] },
}
const preview = () => resultFromRun('node-1', 'run-1', '', {
  ...fullState, snapshotTruncated: true, videoSnapshot: { ...fullState.videoSnapshot, prompt: '' },
})
function setup(api = {}) {
  const calls = []
  const { createNodeResultDetails } = load('nodeResultDetails', {
    '../../../api/workflow': {
      async fetchNodeResult(workflowId, nodeId, resultId, signal) {
        if (!api.detail) throw new ApiError(404)
        calls.push({ kind: 'detail', workflowId, nodeId, resultId })
        return api.detail(signal)
      },
      async fetchRunOutputs(workflowId, runId, nodes, signal) {
        calls.push({ kind: 'output', workflowId, runId, nodes })
        return api.outputs ? api.outputs(signal) : { 'node-1': structuredClone(fullState) }
      },
      async getWorkflow(workflowId, full, signal) {
        calls.push({ kind: 'workflow', workflowId, full })
        return api.workflow ? api.workflow(signal) : { workflow: { nodes: [{ id: 'node-1', resultHistory: [{ id: 'gen-v1', state: structuredClone(fullState) }] }] } }
      },
    },
    '../../../api/http': { ApiError }, './nodeResults': { resultFromRun },
    '../../../utils/mediaPreview': {},
  })
  return { details: createNodeResultDetails('workflow-1'), calls }
}

test('video details request only the selected run/node and reuse the verified snapshot', async () => {
  const { details, calls } = setup(), item = preview()
  assert.equal(details.read(item), item)
  assert.deepEqual(calls, [], 'reading summary metadata never starts a request')
  const result = await details.load(item)
  assert.equal(result.prompt, '第一段\n第二段')
  assert.equal(result.truncated, undefined)
  assert.equal(details.read(item), result)
  assert.equal(await details.load(item), result)
  assert.deepEqual(calls, [{ kind: 'output', workflowId: 'workflow-1', runId: 'run-1', nodes: ['node-1'] }])
})

test('concurrent reads merge; a changed source snapshot does not reuse stale details', async () => {
  let finish
  const { details, calls } = setup({ outputs: () => new Promise(resolve => { finish = resolve }) })
  const item = preview(), first = details.load(item), second = details.load(item)
  await new Promise(setImmediate)
  assert.equal(calls.length, 1)
  finish({ 'node-1': fullState })
  assert.equal(await first, await second)
  assert.equal(details.read({ ...item, state: { ...item.state } }).truncated, true)
})

test('expired run falls back to the exact persisted result without losing prompt data', async () => {
  const { details, calls } = setup({ outputs: () => { throw new ApiError(404) } })
  assert.equal((await details.load(preview())).prompt, fullState.videoSnapshot.prompt)
  assert.deepEqual(calls.map(call => call.kind), ['output', 'workflow'])
})

test('mismatched generation or asset cannot restore another version', async () => {
  for (const changed of [{ generationId: 'another-generation' }, { outputAssetId: 'another-asset' }]) {
    const bad = { ...fullState, ...changed }
    const { details } = setup({ outputs: () => ({ 'node-1': bad }), workflow: () => ({ workflow: { nodes: [{ id: 'node-1', resultHistory: [{ id: 'gen-v1', state: bad }] }] } }) })
    await assert.rejects(details.load(preview()), /完整记录已不可用/)
  }
})

test('missing or truncated run state uses persisted history; legacy history without run ID still works', async () => {
  for (const state of [undefined, { ...fullState, snapshotTruncated: true }]) {
    const { details, calls } = setup({ outputs: () => ({ 'node-1': state }) })
    assert.equal((await details.load(preview())).prompt, fullState.videoSnapshot.prompt)
    assert.deepEqual(calls.map(call => call.kind), ['output', 'workflow'])
  }
  const { details, calls } = setup()
  assert.equal((await details.load({ ...preview(), runId: '' })).prompt, fullState.videoSnapshot.prompt)
  assert.deepEqual(calls.map(call => call.kind), ['workflow'])
})

test('network and permission failures do not download the whole canvas; explicit retry works', async () => {
  for (const error of [new Error('offline'), new ApiError(403), new ApiError(503)]) {
    let failed = true
    const { details, calls } = setup({ outputs: () => { if (failed) throw error; return { 'node-1': fullState } } })
    const item = preview()
    await assert.rejects(details.load(item), error)
    assert.equal(details.read(item), item)
    failed = false
    assert.equal((await details.load(item)).prompt, fullState.videoSnapshot.prompt)
    assert.deepEqual(calls.map(call => call.kind), ['output', 'output'])
  }
})

test('text result edits take precedence over original run output', async () => {
  const text = { status: 'done', output: 'edited result', generationId: 'gen-v1', inputSnapshot: { prompt: 'prompt', model: 'text:model' } }
  const { details, calls } = setup({ workflow: () => ({ workflow: { nodes: [{ id: 'node-1', resultHistory: [{ id: 'gen-v1', state: text }] }] } }) })
  const item = resultFromRun('node-1', 'run-1', '', { ...text, output: 'edited', outputTruncated: true })
  assert.equal((await details.load(item)).output, 'edited result')
  assert.deepEqual(calls.map(call => call.kind), ['workflow'])
})

test('stalled detail request times out and releases the pending entry for retry', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  let failed = true, aborted = false
  const { details, calls } = setup({ outputs: signal => failed ? new Promise((_, reject) => {
    signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) }, { once: true })
  }) : { 'node-1': fullState } })
  const item = preview(), pending = details.load(item)
  await new Promise(setImmediate)
  context.mock.timers.tick(20_000)
  await assert.rejects(pending, /读取版本超时，请重试/)
  assert.equal(aborted, true)
  failed = false
  assert.equal((await details.load(item)).prompt, fullState.videoSnapshot.prompt)
  assert.deepEqual(calls.map(call => call.kind), ['output', 'output'])
})

test('新接口只读取一个版本，不加载整张画布或运行', async () => {
  const { details, calls } = setup({ detail: () => ({ resultHistory: [{ id: 'gen-v1', state: fullState }] }) })
  assert.equal((await details.load(preview())).prompt, fullState.videoSnapshot.prompt)
  assert.deepEqual(calls, [{ kind:'detail', workflowId:'workflow-1', nodeId:'node-1', resultId:'gen-v1' }])
})

test('图片版本采用前补齐多行提示词、参数和完整参考素材；空提示词也恢复', async () => {
  for (const prompt of ['第一段\n\n  第二段\t特殊字符', undefined]) {
    const version = { id:'image-1', attachment:{ assetId:'asset-1', name:'图片.png' }, params:{resolution:'2K'}, references:[{assetId:'reference',name:'参考图.png'}], model:'image-model', prompt }
    const { details, calls } = setup({ detail: () => ({ imageHistory:[version] }) })
    const item = { id:'image-1', nodeId:'node-1', assetId:'asset-1', imageVersion:{id:'image-1',snapshotTruncated:true}, truncated:true }
    assert.equal(details.read(item),item)
    const full = await details.load(item)
    assert.equal(full.imageVersion.prompt,prompt ?? '')
    assert.deepEqual(full.imageVersion.references,version.references)
    assert.deepEqual(full.params,version.params)
    assert.equal(full.truncated,false)
    assert.equal(await details.load(item),full)
    assert.equal(calls.length,1)
  }
})

test('单版本接口拒绝时不回退读取完整画布', async () => {
  const { details, calls } = setup({ detail: () => { throw new ApiError(403) } })
  await assert.rejects(details.load(preview()),/HTTP 403/)
  assert.deepEqual(calls.map(call=>call.kind),['detail'])
})

test('素材副本只按保留目标的新版本ID读取完整快照，不冒充来源generated或回读已删来源', async () => {
  const version = { id:'copied-version', source:'asset', attachment:{ assetId:'same-original-asset', name:'用户命名.png', kind:'img' }, prompt:'源完整提示词', model:'source-image-model', params:{resolution:'2K'}, references:[{assetId:'reference',name:'参考图'}] }
  const { details, calls } = setup({ detail: () => ({ imageHistory:[version] }) })
  const item = { id:'copied-version', nodeId:'retained-target', assetId:'same-original-asset', imageVersion:{id:'copied-version',source:'asset',snapshotTruncated:true}, truncated:true }
  const full = await details.load(item)
  assert.equal(full.imageVersion.source,'asset'); assert.equal(full.imageVersion.prompt,'源完整提示词'); assert.deepEqual(full.imageVersion.params,version.params)
  assert.deepEqual(calls,[{kind:'detail',workflowId:'workflow-1',nodeId:'retained-target',resultId:'copied-version'}])
})
