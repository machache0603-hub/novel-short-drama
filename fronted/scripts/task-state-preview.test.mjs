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
  if (path.endsWith('.json')) return { __esModule: true, default: JSON.parse(readFileSync(path, 'utf8')) }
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
const { videoTaskPaused, videoGenerationProgress, videoPauseReason } = logic('videoGenerationProgress')

test('canvas estimated progress stays local to the card and legacy jobs keep their original display', () => {
  const Notice=load(resolve(root,'src/pages/storyboard-flow/components/TaskCardNotice.tsx')).default
  const state={status:'running',videoProgress:{phase:'canvas_generating',kind:'browser',progress:43,generationStartedAt:'original-start',generationElapsedMs:30000,generationAverageMs:120000}}
  const view=videoGenerationProgress(state,'running')
  assert.deepEqual(view.generationEstimate,{key:'original-start',elapsedMs:30000,averageMs:120000})
  const html=renderToString(React.createElement(Notice,{label:view.label,progress:view.value,progressKind:view.kind,compactProgress:true,generationEstimate:view.generationEstimate}))
  assert.match(html,/43(?:<!-- -->)?%/)
  assert.match(html,/时间估算/)
  assert.doesNotMatch(html,/100%/)
  const legacy=videoGenerationProgress({status:'running',videoProgress:{phase:'canvas_generating',kind:'browser',progress:37.5}},'running')
  assert.equal(legacy.value,37.5)
  assert.equal(legacy.generationEstimate,undefined)
  assert.equal(videoGenerationProgress({...state,status:'failed'},'running'),undefined)
})

test('compact canvas feedback shows one progress label and keeps upload completion distinct from task completion',()=>{
  const Notice=load(resolve(root,'src/pages/storyboard-flow/components/TaskCardNotice.tsx')).default
  const node={role:'video',mediaItems:[],statusCls:'stRunning',videoProgressKind:'upload',videoProgress:100,videoProgressLabel:'上传素材 3/3',videoProgressCompact:true}
  const status=taskCardStatus(node)
  assert.equal(status.label,'上传素材 3/3')
  assert.notEqual(status.tone,'done')
  const html=renderToString(React.createElement(Notice,status))
  assert.match(html,/value="100"/)
  assert.match(html,/上传素材 3\/3/)
  assert.doesNotMatch(html,/<small>|处理中|阶段进度|100%|豆包|画布协议/)
  const generating=renderToString(React.createElement(Notice,{label:'视频生成中',progressKind:'indeterminate',compactProgress:true}))
  assert.match(generating,/aria-label="视频生成进度"/)
  assert.doesNotMatch(generating,/<small>|value=|处理中|豆包|画布协议/)
  const existing=renderToString(React.createElement(Notice,{label:'生成中',progressKind:'browser',progress:45}))
  assert.match(existing,/45(?:<!-- -->)?%/)
  assert.match(existing,/<small>生成进度<\/small>/)
})

test('error and pause notices expose the complete reason in details instead of a clipped scroll box',()=>{
  const Notice=load(resolve(root,'src/pages/storyboard-flow/components/TaskCardNotice.tsx')).default
  for(const tone of ['error','paused']){
    const message='请检查提示词和参考素材；可选择原节点重试或重新生成，原会话可用性需先核对。'
    const html=renderToString(React.createElement(Notice,{label:'审核不通过',message,tone,actionLabel:'选择重试方式'}))
    assert.match(html,/data-details="true"/)
    assert.match(html,/data-summary="true"/)
    assert.doesNotMatch(html,/data-scroll=|title="请检查/)
    assert.ok(html.includes(message))
    assert.match(html,/查看详情/)
    assert.match(html,/选择重试方式/)
  }
  const progress=renderToString(React.createElement(Notice,{label:'视频生成中',progressKind:'indeterminate',tone:'status'}))
  assert.doesNotMatch(progress,/查看详情|data-summary/)
  const upload=renderToString(React.createElement(Notice,{label:'已暂停',message:'等待回执',tone:'paused',details:{title:'参考素材上传详情',lines:['第1份原文件','HTTP 503']}}))
  assert.match(upload,/查看详情/)
  assert.match(upload,/等待回执/)
})

test('background browser pauses hide progress and retain the server recovery instructions', () => {
  for (const reason of ['execution_window', 'window_minimized', 'editor_not_ready', 'controls_not_ready']) {
    const label = '请在扩展打开执行窗口后继续检查，原任务已保留'
    const state = { status: 'running', videoProgress: { phase: `browser_${reason}`, kind: 'stage', progress: 10, label } }
    assert.equal(videoTaskPaused(state, 'running'), true)
    assert.equal(videoGenerationProgress(state, 'running'), undefined)
    assert.equal(videoPauseReason(state.videoProgress.phase, label), label)
  }
})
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
  const noImage = views.find(n => n.id === 'preview_image-notice-result_no_image')
  assert.equal(noImage.imageFeedback.label, '模型未生成图片')
  assert.equal(noImage.imageFeedback.tone, 'error')
  assert.equal(taskStateSections.find(section => section.key === 'image-notices').cases.length, 37)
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

test('service failure previews match real public error projection for images, videos and text', () => {
  const { base } = fixture(), views = taskStatePreviewViews(base)
  const byId = new Map(views.map(n => [n.id, n]))
  const { generationError, apiErrorMessage, walletError } = load(resolve(root, 'src/utils/siteErrors.ts'))
  const Feedback = load(resolve(root, 'src/pages/storyboard-flow/components/TaskCardFeedback.tsx')).default
  const diagnostics = {
    quota: 'HTTP 403 insufficient user quota', auth: 'HTTP 401 Unauthorized',
    busy: 'HTTP 429 rate limit exceeded', timeout: 'context deadline exceeded',
    content: 'content_policy_violation', parameters: 'invalid_parameter: reference image',
    uncertain: '查询失败：403 insufficient user quota', download: '下载失败：HTTP 502',
    save: 'save video task output: disk failure', gateway: 'HTTP 502 bad gateway', unknown: 'unrecognized failure',
  }
  for (const role of ['image', 'video', 'work']) {
    const section = taskStateSections.find(s => s.key === `${role}-service-errors`)
    assert.equal(section.cases.length, 12)
    for (const example of section.cases) {
      const key = example.key.slice(`${role}-service-`.length)
      const expected = key === 'model' ? apiErrorMessage(60027, 'private-config') : generationError(`${diagnostics[key]} VendorPrivate https://private.invalid?key=hidden-secret`)
      const node = byId.get(`preview_${example.key}`), status = taskCardStatus(node)
      assert.equal(status.message, expected, example.key)
      assert.equal(status.tone, 'error')
      assert.equal(node.runDisabled, true)
      const html = renderToString(React.createElement(Feedback, { node }))
      assert.ok(html.includes(expected), example.key)
      assert.doesNotMatch(html, /VendorPrivate|private\.invalid|hidden-secret|HTTP|insufficient|上游/)
      assert.doesNotMatch(JSON.stringify(example), /VendorPrivate|private\.invalid|hidden-secret/)
    }
  }
  const quota = taskCardStatus(byId.get('preview_video-error-quota')).message
  assert.equal(quota, generationError('HTTP 403 insufficient user quota'))
  assert.doesNotMatch(quota, /充值/)
  assert.equal(taskCardStatus(byId.get('preview_video-error-balance')).message, walletError)
})
