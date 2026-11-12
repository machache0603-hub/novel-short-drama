import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const source = readFileSync('src/pages/storyboard-flow/logic/runAvailability.ts', 'utf8')
const module = { exports: {} }
const adapter = { exports: {} }
new Function('module', 'exports', ts.transpileModule(readFileSync('src/pages/storyboard-flow/logic/videoExecutionAdapters.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(adapter, adapter.exports)
new Function('module', 'exports', 'require', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module, module.exports, name => { if (name === './videoExecutionAdapters') return adapter.exports; throw Error('Unexpected dependency '+name) })
const { runActivityReason, nodeRunActive } = module.exports
const image = (phase, paused = false) => ({ id: 'image', title: '营地', role: 'image', imageGeneration: { status: 'running', phase, paused } })

test('legacy browser attention is explained as paused rather than still generating', () => {
  const nodes=[{id:'video',title:'38'}], states={video:{status:'running',videoProgress:{phase:'browser_page_changed'}}}
  assert.match(runActivityReason(nodes,{status:'running',states}), /38.*已暂停.*结束本次任务/)
  assert.equal(runActivityReason(nodes,{status:'stopped',states}), '')
})
test('all active image phases block video; finished, failed and idle images release it', () => {
  for (const phase of ['queued', 'submitting', 'generating', 'downloading', 'saving', 'publishing']) assert.match(runActivityReason([image(phase)]), /图片任务「营地」/)
  for (const status of ['succeeded', 'failed', 'stopped']) assert.equal(runActivityReason([{ ...image('completed'), imageGeneration: { status } }]), '')
  assert.equal(runActivityReason([]), '')
})
test('paused unrelated images stay usable while paused execution targets and unfinished deliveries block', () => {
  assert.equal(runActivityReason([image('submitting', true)], undefined, new Set(['video'])), '')
  assert.match(runActivityReason([image('submitting', true)], undefined, new Set(['image'])), /已暂停/)
  for (const phase of ['downloading', 'saving', 'publishing']) assert.match(runActivityReason([image(phase, true)], undefined, new Set(['video'])), /正在处理/)
})
test('an active run identifies the task; terminal historical running states never block', () => {
  const nodes = [{ id: 'video', title: '镜头36' }, { id: 'other', title: '镜头35' }]
  assert.match(runActivityReason(nodes, { status: 'running', states: { other: { status: 'running' } } }), /镜头35/)
  assert.equal(runActivityReason(nodes, { status: 'done', states: { other: { status: 'running' } } }), '')
})


test('only the current queued/running workflow node blocks independent image editing', () => {
  const run = { status: 'running', states: { video: { status: 'running' }, image: { status: 'idle' } } }
  assert.equal(nodeRunActive('image', run), false)
  assert.equal(nodeRunActive('new-image', run), false)
  for (const status of ['queued', 'running']) assert.equal(nodeRunActive('image', { ...run, states: { image: { status } } }), true)
  for (const status of ['idle', 'done', 'failed', 'stopped']) assert.equal(nodeRunActive('image', { ...run, states: { image: { status } } }), false)
  assert.equal(nodeRunActive('image', { status: 'done', states: { image: { status: 'running' } } }), false)
})
