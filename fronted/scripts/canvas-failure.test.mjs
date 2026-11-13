import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const module = { exports: {} }
new Function('exports', ts.transpileModule(readFileSync(new URL('../src/pages/storyboard-flow/logic/canvasFailure.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module.exports)
const { canvasFailureMessage } = module.exports
const failed = { status: 'failed', videoProgress: { phase: 'canvas_failed' } }

test('accepted generation failures display their safe stage, task code and node status', () => {
  assert.equal(canvasFailureMessage({ ...failed, canvasFailure: { stage: 'generation_poll', assetStatus: 3, taskCode: 212 } }), '任务已受理，生成过程中失败（任务错误码 212，节点状态 3）。')
  assert.equal(canvasFailureMessage({ ...failed, canvasFailure: { stage: 'generation_submit', httpStatus: 200, businessCode: 712017001 } }), '生成提交被拒绝（HTTP 200，业务码 712017001）。')
})

test('legacy records disclose missing diagnostics without guessing a cause', () => {
  assert.equal(canvasFailureMessage(failed), '生成失败，当前记录缺少详细诊断。')
  assert.equal(canvasFailureMessage({ ...failed, canvasFailure: { stage: 'generation_poll', assetStatus: 3 } }), '任务已受理，生成过程中失败（节点状态 3）。')
  assert.equal(canvasFailureMessage({ ...failed, canvasFailure: { stage: 'generation_poll', assetStatus: 3, taskCode: 0 } }), '任务已受理，生成过程中失败（节点状态 3）。')
})

test('unknown stages and raw errors never enter the rendered message', () => {
  const result = canvasFailureMessage({ ...failed, error: 'https://private/?token=secret', canvasFailure: { stage: 'https://private/', taskCode: 'private', assetCode: NaN, assetStatus: 999, httpStatus: Infinity } })
  assert.equal(result, '生成失败，当前记录缺少详细诊断。')
})

test('API, native, successful and active tasks keep their existing presentation', () => {
  for (const state of [undefined, { status: 'failed' }, { ...failed, status: 'running' }, { ...failed, status: 'done' }, { ...failed, videoProgress: { phase: 'browser_generation' } }]) assert.equal(canvasFailureMessage(state), undefined)
})
