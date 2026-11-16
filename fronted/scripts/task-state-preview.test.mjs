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
const Content = load(resolve(root, 'src/pages/storyboard-flow/components/TaskCardNoticePopover.tsx')).TaskCardNoticeContent
const { taskNoticePresentation, taskNoticePosition, taskNoticeScale } = logic('taskNoticePresentation')
const content = (props, mode = 'pinned') => renderToString(React.createElement(Content, { ...props, mode, id: 'notice-test', lines: taskNoticePresentation(props).lines, description: '阶段进度' }))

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
  assert.match(existing,/aria-label="生成进度"/)
  assert.doesNotMatch(existing,/<small>/)
})

test('corner errors and pauses expose their complete reason on hover and keep actions behind an explicit click',()=>{
  const Notice=load(resolve(root,'src/pages/storyboard-flow/components/TaskCardNotice.tsx')).default
  for(const tone of ['error','paused']){
    const message='请检查提示词和参考素材；可选择原节点重试或重新生成，原会话可用性需先核对。'
    const props={label:'审核不通过',message,tone,details:{title:'详情',lines:[message]},actionLabel:'选择重试方式'}
    const html=renderToString(React.createElement(Notice,props))
    assert.match(html,/data-details="true"/)
    assert.match(html,/data-task-corner-notice="true"/)
    assert.match(html,/aria-expanded="false"/)
    assert.doesNotMatch(html,/data-scroll=|title="请检查/)
    assert.ok(html.includes(message))
    assert.doesNotMatch(html,/<p>|选择重试方式|data-task-notice-popover/)
    const hover=content(props,'hover')
    assert.match(hover,/role="tooltip"/)
    assert.ok(hover.includes(message))
    assert.doesNotMatch(hover,/<button/)
    const pinned=content(props)
    assert.match(pinned,/role="dialog"/)
    assert.match(pinned,/>查看详情<\/button>/)
    assert.match(pinned,/>选择重试方式<\/button>/)
    assert.match(content({...props,actionDisabled:true}),/disabled=""/)
  }
  const progress=renderToString(React.createElement(Notice,{label:'视频生成中',progressKind:'indeterminate',tone:'status'}))
  assert.doesNotMatch(progress,/data-summary|data-task-notice-popover/)
  const upload=renderToString(React.createElement(Notice,{label:'已暂停',message:'等待回执',tone:'paused',details:{title:'参考素材上传详情',lines:['第1份原文件','HTTP 503']}}))
  assert.match(upload,/查看详情/)
  assert.match(upload,/等待回执/)
  assert.match(upload,/第1份原文件/)
  assert.match(upload,/HTTP 503/)
})

test('corner presentation preserves upload identity, errors, queue numbers and progress semantics',()=>{
  const props={label:'上传素材 0/4',progressKind:'upload',compactProgress:true,subject:'人物 林昭.png',message:'原任务待核对',details:{title:'原素材',lines:['原任务待核对','SHA256 已核对']}}
  const value=taskNoticePresentation(props,100)
  assert.deepEqual(value.lines,['原任务待核对','SHA256 已核对'])
  assert.equal(value.label,'上传素材 0/4')
  assert.equal(value.progressVisible,false)
  assert.equal(value.compactCounter,'0/4')
  assert.ok(value.accessibleLabel.includes('人物 林昭.png'))
  assert.equal(taskNoticePresentation({label:'排队中',queue:'3/12'}).accessibleLabel,'排队中 3/12')
  assert.equal(taskNoticePresentation({label:'排队中',queue:'3/12'}).compactCounter,'3/12')
  assert.equal(taskNoticePresentation({label:'生成中'},65).progressVisible,true)
  assert.equal(taskNoticePresentation({label:'生成中'},65).progressRing,'65 100')
})

test('fixed error corner is icon-only while its accessible reason and original actions stay intact',()=>{
  const Notice=load(resolve(root,'src/pages/storyboard-flow/components/TaskCardNotice.tsx')).default
  const reason='任务已受理，生成过程中失败（任务错误码 219，节点状态 3）。'
  const html=renderToString(React.createElement(Notice,{label:'视频生成失败',message:reason,tone:'error',actionLabel:'选择重试方式'}))
  assert.match(html,/data-task-failure-icon="true"/)
  assert.ok(html.includes(reason))
  assert.match(html,/<span class="visuallyHidden">视频生成失败<\/span>/)
  assert.doesNotMatch(html,/class="label"|>选择重试方式<\/button>/)
  const expanded=content({label:'视频生成失败',message:reason,actionLabel:'选择重试方式'})
  assert.ok(expanded.includes(reason))
  assert.match(expanded,/>选择重试方式<\/button>/)
})

test('hover reason stays inside desktop and narrow viewports even when the card is zoomed or near an edge',()=>{
  for(const viewport of [{width:1440,height:1000},{width:440,height:900},{width:320,height:568}]){
    const panel={width:Math.min(340,viewport.width-20),height:480}
    for(const anchor of [{left:0,right:20,top:0,bottom:20},{left:viewport.width-30,right:viewport.width-4,top:viewport.height-30,bottom:viewport.height-4},{left:110,right:125,top:260,bottom:270}]){
      const point=taskNoticePosition(anchor,panel,viewport)
      assert.ok(point.x>=10&&point.y>=10)
      assert.ok(point.x+panel.width<=viewport.width-10)
      const height=Math.min(panel.height,point.maxHeight)
      assert.ok(point.y+height<=viewport.height-10)
      assert.ok(point.x+panel.width<=anchor.left||point.x>=anchor.right||point.y+height<=anchor.top||point.y>=anchor.bottom,'hover content must never cover its own trigger')
    }
  }
})

test('notice panels prefer the card but keep complete content visible when the card is too short',()=>{
  for (const viewport of [{width:1440,height:1000},{width:440,height:900}]) {
    for (const card of [
      {left:110,right:582,top:180,bottom:446},
      {left:110,right:346,top:180,bottom:313},
      {left:-90,right:330,top:-40,bottom:220},
      {left:viewport.width-260,right:viewport.width+80,top:viewport.height-250,bottom:viewport.height+20},
    ]) {
      const anchor={left:card.right-70,right:card.right-14,top:card.bottom-70,bottom:card.bottom-14}
      for (const panel of [{width:340,height:80},{width:340,height:480}]) {
        const point=taskNoticePosition(anchor,panel,viewport,card)
        const height=Math.min(panel.height,point.maxHeight)
        assert.ok(point.width>0&&height>0)
        assert.ok(point.x>=10&&point.y>=10)
        assert.ok(point.x+point.width<=viewport.width-10)
        assert.ok(point.y+height<=viewport.height-10)
        assert.equal(height,Math.min(panel.height,viewport.height-20),'only the whole viewport may limit complete content')
        if(panel.height<=Math.min(card.bottom-8,anchor.top-10)-Math.max(10,card.top+8)){
          assert.ok(point.x>=Math.max(10,card.left+8)&&point.y>=Math.max(10,card.top+8))
          assert.ok(point.x+point.width<=Math.min(viewport.width-10,card.right-8))
        }
        assert.ok(point.x+point.width<=anchor.left||point.x>=anchor.right||point.y+height<=anchor.top||point.y>=anchor.bottom,`panel must leave its trigger free: ${JSON.stringify({viewport,card,anchor,panel,point})}`)
      }
    }
  }
})

test('a full error plus actions grows upward instead of cropping the reason to one line',()=>{
  const card={left:100,right:336,top:300,bottom:392},anchor={left:300,right:328,top:398,bottom:426}
  const point=taskNoticePosition(anchor,{width:220,height:128},{width:1440,height:1000},card)
  assert.ok(point.maxHeight>=128)
  assert.ok(point.y<card.top,'panel may grow above the card when complete content needs the space')
  assert.ok(point.y+128<=card.bottom-8,'the player area must stay free')
  assert.equal(point.compact,true)
})

test('near the top edge long text can widen and move below while retaining viewport-sized overflow',()=>{
  const card={left:100,right:336,top:20,bottom:112},anchor={left:300,right:328,top:118,bottom:146}
  const viewport={width:440,height:900}
  const point=taskNoticePosition(anchor,{width:220,height:300},viewport,card)
  assert.ok(point.width>220&&point.width<=420)
  assert.ok(point.y>=anchor.bottom+10)
  assert.ok(point.y+300<=890)
  const huge=taskNoticePosition(anchor,{width:220,height:2400},viewport,card)
  assert.equal(huge.maxHeight,880,'extreme text should scroll the whole viewport-sized window')
})

test('very long text uses a free side before widening over the original status trigger',()=>{
  const card={left:500,right:972,top:350,bottom:535},anchor={left:900,right:956,top:550,bottom:606}
  const point=taskNoticePosition(anchor,{width:440,height:1400},{width:1440,height:1000},card,2)
  assert.equal(point.width,440)
  assert.ok(point.x+point.width<card.left)
  assert.equal(point.maxHeight,960)
})

test('notice scaling uses the exact canvas zoom and rejects missing or invalid zoom values',()=>{
  for (const zoom of [0.1,0.5,1,1.5,2,3,4,8]) assert.equal(taskNoticeScale(zoom),zoom)
  for (const zoom of [undefined,NaN,Infinity,-Infinity,0,-1]) assert.equal(taskNoticeScale(zoom),1)
})

test('notice geometry and spacing grow proportionally with canvas zoom',()=>{
  const anchor={left:300,right:328,top:298,bottom:326}
  const card={left:100,right:336,top:200,bottom:292}
  const panel={width:220,height:76},viewport={width:1440,height:1000}
  const base=taskNoticePosition(anchor,panel,viewport,card)
  for (const zoom of [0.5,1,1.5,2,3,4,8]) {
    const scale=rect=>Object.fromEntries(Object.entries(rect).map(([key,value])=>[key,value*zoom]))
    const point=taskNoticePosition(scale(anchor),scale(panel),scale(viewport),scale(card),zoom)
    for (const key of ['x','y','width','maxHeight']) assert.ok(Math.abs(point[key]-base[key]*zoom)<0.00001,`${key} must scale with the task card`)
    assert.ok(Math.abs(point.width/zoom-base.width)<0.00001,'CSS width must remain in canvas world units')
    assert.ok(Math.abs(point.maxHeight/zoom-base.maxHeight)<0.00001,'compact layout must not change just because the canvas zoomed')
  }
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
  assert.match(markup, /data-task-corner-notice="true"/)
  assert.match(markup, /aria-expanded="false"/)
  assert.doesNotMatch(markup, /data-task-notice-popover/)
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
