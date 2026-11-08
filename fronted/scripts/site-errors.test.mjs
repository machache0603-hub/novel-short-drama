import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cache = new Map()
function load(path) {
  if (path.endsWith('.json')) return { __esModule: true, default: JSON.parse(readFileSync(path, 'utf8')) }
  if (cache.has(path)) return cache.get(path)
  const module = { exports: {} }
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', code)(name => load(resolve(dirname(path), name.endsWith('.json') ? name : name + '.ts')), module, module.exports)
  cache.set(path, module.exports)
  return module.exports
}
const { generationError, apiErrorMessage } = load(resolve(root, 'src/utils/siteErrors.ts'))
const { publicWorkflowResponse } = load(resolve(root, 'src/utils/workflowPublicErrors.ts'))

test('frontend and backend use the same closed site-owned error messages', () => {
  const cases = JSON.parse(readFileSync(resolve(root, '../backend/internal/pkg/publicerr/testdata/cases.json'), 'utf8'))
  for (const item of cases) {
    assert.equal(generationError(item.raw), item.want)
    assert.equal(generationError(item.want), item.want)
  }
  assert.equal(apiErrorMessage(140002, '可用余额不足，请充值'), '可用余额不足，请充值')
  for (const code of [60016, 60019, 60020, 60024, 60027, 10000]) assert.doesNotMatch(apiErrorMessage(code, '喵呜 https://private.example private-secret'), /喵呜|https|private/)
})

test('old workflow responses are sanitized at every read entry without rewriting prompt/output/billing', () => {
  const raw = 'generate video task: 喵呜 HTTP 403：insufficient user quota https://private.example private-secret'
  const content = '用户正文中讨论喵呜和 https://user.example 应保留'
  const state = { status: 'failed', error: raw, output: content, usage: { actualCost: '0', refundedCost: '3' } }
  const node = { id: 'n', input: content, imageGeneration: { error: raw, notice: raw }, resultHistory: [{ state }] }
  const run = { id: 'run', states: { n: state }, logs: [{ level: 'error', message: raw }, { level: 'info', message: '开始执行(接入 私密服务)' }] }
  const detail = { workflow: { nodes: [node] }, lastRun: run }
  const inputs = [
    ['/api/workflows/a?preview=1', detail], ['/api/workflows/example', { detail }],
    ['/api/workflows/a/runs/run', run], ['/api/workflows/a/runs/run/updates?since=1&offset=0', run],
    ['/api/workflows/a/history', [run]], ['/api/workflows/a/history/run', run],
    ['/api/workflows/a/runs/run/outputs', { n: state }],
    ['/api/workflows/a/nodes/n/image-generation', node], ['/api/workflows/a/nodes/n/image-generation/pause', node], ['/api/workflows/a/nodes/n/image-generation/resume', node],
    ['/api/workflows/video-models', { list: [{ configError: raw }] }], ['/api/workflows/video-models/m', { configError: raw }],
  ]
  for (const [path, data] of inputs) {
    const before = structuredClone(data), result = publicWorkflowResponse(path, data)
    assert.doesNotMatch(JSON.stringify(result), /generate video task|insufficient user quota|private\.example|private-secret|私密服务/)
    assert.deepEqual(data, before)
    assert.deepEqual(publicWorkflowResponse(path, result), result)
  }
  const result = publicWorkflowResponse(inputs[0][0], detail)
  assert.equal(result.workflow.nodes[0].input, content)
  assert.equal(result.lastRun.states.n.output, content)
  assert.deepEqual(result.lastRun.states.n.usage, state.usage)
  assert.equal(publicWorkflowResponse('/api/admin/usage', detail), detail)
  assert.equal(publicWorkflowResponse('/api/workflows/assist', { instr: raw }).instr, raw)
  assert.deepEqual(publicWorkflowResponse('/api/workflows/a/history?summary=1', [{ id: 'run' }]), [{ id: 'run' }])
  assert.equal(publicWorkflowResponse('/api/workflows/a', null), null)
})
