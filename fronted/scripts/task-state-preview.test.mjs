import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'
import React from 'react'
import { renderToString } from 'react-dom/server'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url), cache = new Map()
function load(path) {
  if (cache.has(path)) return cache.get(path).exports
  const module = { exports: {} }; cache.set(path, module)
  const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', js)(name => {
    if (name.endsWith('/api/asset')) return { assetRawUrl: id => '/asset/' + id, assetPreviewUrl: id => '/asset/' + id + '/preview' }
    if (name.endsWith('.css')) return new Proxy({}, { get: (_, key) => key === '__esModule' ? false : String(key) })
    if (name.endsWith('.ico')) return { default: name }
    if (!name.startsWith('.')) return require(name)
    const base = resolve(dirname(path), name)
    return load([base, base + '.ts', base + '.tsx'].find(existsSync))
  }, module, module.exports)
  return module.exports
}
const logic = name => load(resolve(root, 'src/pages/storyboard-flow/logic', name + '.ts'))
const { taskStatePreviewDefinition, taskStatePreviewViews, taskStateSections } = logic('taskStatePreview')
const { buildNodeViews } = logic('nodeViews')
const { taskCardStatus } = logic('taskCardFeedback')
function fixture() {
  const workflow = taskStatePreviewDefinition()
  const options = { nodes: workflow.nodes, nodeById: new Map(workflow.nodes.map(n => [n.id, n])), upstreamIdsByNode: new Map(), runStates: {}, runStatus: 'idle', selected: null, multiSelected: new Set(), settingsOpen: false, instrNodeId: null, inputNodeId: null, renamingNodeId: null, modelNames: new Map(), videoModelNames: new Map() }
  return { workflow, base: buildNodeViews(options) }
}

test('preview definition is an owned idle graph without generated state, models or real assets', () => {
  const { workflow, base } = fixture(), before = structuredClone(workflow)
  const views = taskStatePreviewViews(base)
  assert.ok(views.length > 100)
  assert.equal(new Set(workflow.nodes.map(n => n.id)).size, workflow.nodes.length)
  assert.equal(new Set(workflow.nodes.map(n => n.role)).size, 6)
  assert.equal(taskStateSections.length, workflow.groups.length)
  assert.deepEqual(new Set(workflow.groups.flatMap(g => g.nodeIds)), new Set(workflow.nodes.map(n => n.id)))
  for (const node of workflow.nodes) {
    assert.equal(node.model, '')
    assert.equal(node.imageGeneration, undefined)
    assert.equal(node.resultHistory, undefined)
    assert.equal(node.attachments, undefined)
  }
  assert.deepEqual(workflow, before, 'display fixtures must never mutate saved graph')
  assert.ok(base.every(n => n.statusCls === 'stIdle'))
  assert.ok(views.every(n => n.statePreview && n.runDisabled && !n.canResume))
})

test('all six empty types, queues, pauses, decimal progress and saved results use real task feedback', () => {
  const { base } = fixture(), views = taskStatePreviewViews(base)
  const byId = new Map(views.map(n => [n.id, n]))
  for (const role of ['input', 'output', 'work', 'universal', 'image', 'video']) assert.equal(taskCardStatus(byId.get(`preview_${role}-empty`)), undefined)
  assert.equal(taskCardStatus(byId.get('preview_video-queue')).queue, '3/12')
  assert.equal(taskCardStatus(byId.get('preview_browser-progress-37.5')).progress, 37.5)
  assert.equal(taskCardStatus(byId.get('preview_browser-progress-100')).label, '等待成片就绪')
  assert.equal(taskCardStatus(byId.get('preview_browser-indeterminate')).progressKind, 'indeterminate')
  assert.equal(taskCardStatus(byId.get('preview_video-done')).tone, 'done')
  assert.equal(taskCardStatus(byId.get('preview_video-failed-history')).full, false)
  assert.equal(taskCardStatus(byId.get('preview_video-error-review')).full, true)
  const Feedback = load(resolve(root, 'src/pages/storyboard-flow/components/TaskCardFeedback.tsx')).default
  const markup = renderToString(React.createElement(Feedback, { node: byId.get('preview_browser-page_changed') }))
  assert.match(markup, /已暂停/)
  assert.match(markup, /disabled=""/)
  assert.match(markup, /结束本次任务/)
  assert.doesNotMatch(markup, /progressbar/)
})
