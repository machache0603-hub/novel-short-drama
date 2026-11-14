import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../src/pages/storyboard-flow/logic'),require=createRequire(import.meta.url),cache=new Map()
function load(path){
  if(path.endsWith('.json'))return JSON.parse(readFileSync(path,'utf8'))
  if(cache.has(path))return cache.get(path).exports
  const module={exports:{}};cache.set(path,module)
  const js=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const localRequire=name=>{if(!name.startsWith('.'))return require(name);const base=resolve(dirname(path),name);return load([base,base+'.ts'].find(existsSync))}
  new Function('require','module','exports',js)(localRequire,module,module.exports)
  return module.exports
}
const adapters=load(resolve(root,'videoExecutionAdapters.ts'))
const {videoModelSelectLabels,videoNodeOptions}=load(resolve(root,'videoModels.ts'))
const {fillVideoDefaults}=load(resolve(root,'videoDefaults.ts'))
const {videoParameterError,videoReferenceLimits}=load(resolve(root,'videoModes.ts'))
const {canvasVideoMediaError,canvasVideoReferenceHint,canvasVideoFileError}=load(resolve(root,'canvasVideoReferences.ts'))
const {useVideoReferences}=load(resolve(root,'useVideoReferences.ts'))
const {videoInputReferences}=load(resolve(root,'videoInputReferences.ts'))
const {videoTaskPaused,videoGenerationProgress,videoPauseReason}=load(resolve(root,'videoGenerationProgress.ts'))
const {batchExecution,batchGroupActions,batchNodeViews}=load(resolve(root,'canvasBatchProgress.ts'))
const {checkWorkflow}=load(resolve(root,'runPreflight.ts'))
const {buildNodeViews}=load(resolve(root,'nodeViews.ts'))

const model={ref:'canvas-protocol:device:seedance-2.0-fast',protocol:'doubao-canvas-workspace',source:'personal',name:'画布协议 · 我的电脑 · Seedance 2.0 Fast',connectionName:'我的电脑',runtime:'electron',ready:true,defaultMode:'text',modes:[{id:'text',name:'文生视频',workflow:'',durationMin:1,durationMax:15,durationDefault:5,promptMax:4000,imageMin:0,imageMax:0,resolutions:[],aspectRatios:['auto','16:9','9:16','1:1','4:3','3:4'],seed:false}]}
const node={id:'v',role:'video',model:model.ref,title:'视频',input:'纸船漂过水面',instr:'',instructions:'',x:0,y:0,video:{mode:'text',durationSec:5,aspectRatio:'16:9'},attachments:[]}
const omni={...model.modes[0],id:'omni',name:'全能参考',imageMax:10,videoMax:1,audioMax:0,totalMediaMax:11}
const referenceModel={...model,modes:[...model.modes,omni]}
const image={assetId:'image',name:'参考.png',kind:'img',mime:'image/png',size:20*1024*1024}
const video={assetId:'video',name:'参考.mp4',kind:'video',mime:'video/mp4',size:100*1024*1024}

test('EXE and Chrome have distinct source labels while native browser keeps its original label',()=>{
  assert.deepEqual(videoModelSelectLabels(model),{label:'Seedance 2.0 Fast',badge:'EXE',description:'EXE 辅助程序 · 我的电脑'})
  assert.equal(videoModelSelectLabels({...model,runtime:'chrome'}).badge,'Chrome')
  assert.equal(videoModelSelectLabels({...model,ref:'browser:old:seedance-2.0-fast',protocol:'doubao-browser',name:'豆包个人账号 · 旧连接 · Seedance 2.0 Fast'}).badge,'个人')
  assert.equal(adapters.isCanvasVideoRef('browser:old:seedance-2.0-fast'),false)
  assert.equal(adapters.isCanvasVideoRun('br_old'),false)
})
test('capabilities preserve 1..15 integer seconds and reject inherited unsupported parameters',()=>{
  for(const durationSec of [1,5,15])assert.equal(videoParameterError(model,{durationSec,aspectRatio:'4:3'}),'')
  for(const durationSec of [0.5,16,-1])assert.ok(videoParameterError(model,{durationSec}))
  for(const params of [{seed:1},{generateAudio:true},{resolution:'720p'},{cameraMovement:'zoom'}])assert.ok(videoParameterError(model,params))
  assert.deepEqual(videoReferenceLimits(model),{count:0,bytes:20*1024*1024})
  assert.deepEqual(videoReferenceLimits(referenceModel),{count:10,bytes:20*1024*1024})
  assert.equal(videoNodeOptions([model],model.ref,{}).resolutionOptions.length,0)
})
test('new defaults are explicit and do not overwrite historical invalid values or bind empty nodes',()=>{
  assert.deepEqual(fillVideoDefaults({},model),{mode:'text',durationSec:5,aspectRatio:'16:9'})
  assert.equal(fillVideoDefaults({durationSec:30},model).durationSec,30)
  assert.equal(fillVideoDefaults({resolution:'1080p'},model).resolution,'1080p')
})
test('only review and attention pause canvas protocol; active phases have no fabricated percentage',()=>{
  for(const phase of ['canvas_attention','canvas_review']){
    const state={status:'running',videoProgress:{phase,kind:'indeterminate',progress:0}}
    assert.equal(videoTaskPaused(state,'running'),true)
    assert.equal(videoGenerationProgress(state,'running'),undefined)
    assert.doesNotMatch(videoPauseReason(phase),/浏览器扩展中/)
  }
  for(const phase of ['canvas_preparing','canvas_submitting','canvas_generating','canvas_downloading']){
    const state={status:'running',videoProgress:{phase,kind:'indeterminate',progress:0}}
    assert.equal(videoTaskPaused(state,'running'),false)
    assert.equal(videoGenerationProgress(state,'running').value,undefined)
  }
})

test('canvas cards normalize saved provider labels and display acknowledged upload counts only',()=>{
  for(const phase of ['canvas_queued','canvas_preparing','canvas_submitting','canvas_accepted','canvas_generating','canvas_downloading','canvas_saving']){
    const view=videoGenerationProgress({status:'running',videoProgress:{phase,kind:'indeterminate',progress:87,label:'准备豆包画布协议任务'}},'running')
    assert.deepEqual(view,{label:'视频生成中',kind:'indeterminate',compact:true})
  }
  const upload=label=>videoGenerationProgress({status:'running',videoProgress:{phase:'canvas_preparing',kind:'upload',progress:99,label}},'running')
  assert.deepEqual(upload('上传素材 1/3'),{label:'上传素材 1/3',value:100/3,kind:'upload',compact:true})
  assert.equal(upload('上传素材 3/3').value,100)
  for(const label of ['上传素材 4/3','上传素材 1/0','上传素材 1/12','准备豆包画布'])assert.equal(upload(label).value,undefined)
})

test('canvas generation shows only a finite native percentage and 100 stays running',()=>{
  for(const value of [0,37.5,99,100]){
    const state={status:'running',videoProgress:{phase:'canvas_generating',kind:'browser',progress:value,label:'豆包生成中'}}
    assert.deepEqual(videoGenerationProgress(state,'running'),{value,label:'视频生成中',kind:'browser',compact:true})
    assert.equal(videoGenerationProgress(state,'stopped'),undefined)
  }
  for(const value of [-1,101,NaN,Infinity])assert.equal(videoGenerationProgress({status:'running',videoProgress:{phase:'canvas_generating',kind:'browser',progress:value}},'running').value,undefined)
  for(const phase of ['canvas_preparing','canvas_accepted','canvas_downloading'])assert.equal(videoGenerationProgress({status:'running',videoProgress:{phase,kind:'browser',progress:37}},'running').value,undefined)
})
test('canvas protocol batches use their independent mode and reject mixing native or API channels',()=>{
  assert.equal(batchExecution([node]).mode,'canvas_protocol_batch')
  assert.equal(batchExecution([node]).issue,'')
  assert.equal(batchExecution([node,{...node,id:'db4',model:'canvas-protocol:chrome:seedance-2.0-fast'}]).mode,'canvas_protocol_batch')
  assert.match(batchExecution([node,{...node,id:'db4',model:'canvas-protocol:chrome:seedance-2.0-fast'}]).issue,/同一个执行连接/)
  assert.match(batchExecution([node,{...node,id:'old',model:'browser:old:seedance-2.0-fast'}]).issue,/分组/)
  assert.equal(batchExecution([{...node,model:'browser:old:seedance-2.0-fast'}]).mode,'doubao_prepare_all')
  const action=batchGroupActions([{id:'g',name:'组',nodeIds:['v']}],new Map([['v',node]]),null,false).get('g')
  assert.equal(action.sendBlocked,false)
})
test('protocol batch preparation does not restore the removed preparation notice on task cards',()=>{
  const batch={mode:'canvas_protocol_batch',status:'running',items:[{nodeId:'v',status:'preparing',progress:{phase:'canvas_preparing',kind:'indeterminate',label:'视频生成中'}}]}
  const [view]=batchNodeViews([node],batch,true)
  assert.equal(view.submissionFeedback,undefined)
  assert.equal(view.videoProgressLabel,'视频生成中')
  assert.equal(view.videoStopLabel,'取消此项')
})
test('preflight retains text generation and requires an upgraded client before references',()=>{
  const inspect=(nodes,edges=[])=>checkWorkflow(nodes,edges,{},[],[model],{from:'v',mode:'single'}).issues
  assert.equal(inspect([node]).length,0)
  assert.ok(inspect([{...node,input:'字'.repeat(4001)}]).some(issue=>issue.message.includes('4000')))
  for(const kind of ['img','audio','video'])assert.ok(inspect([{...node,attachments:[{assetId:'a',name:'素材',kind,mime:kind==='img'?'image/png':kind+'/mp4'}]}]).some(issue=>issue.message.includes('更新')))
})

test('omni references follow documented image/video limits and reject audio without affecting other protocols',()=>{
  const inspect=items=>canvasVideoMediaError(referenceModel,omni,items)
  assert.equal(inspect([image,video]),'')
  assert.match(inspect([{...image,size:image.size+1}]),/20MB/)
  assert.match(inspect([{...video,size:video.size+1}]),/100MB/)
  assert.match(inspect([{...image,mime:'image/gif'}]),/JPG/)
  assert.match(inspect([{...video,mime:'video/quicktime'}]),/MP4/)
  assert.match(inspect([{...video,kind:'audio',mime:'audio/mpeg'}]),/不支持音频/)
  assert.match(inspect(Array.from({length:11},(_,i)=>({...image,assetId:'image'+i}))),/10 张/)
  assert.match(inspect([video,{...video,assetId:'video2'}]),/1 段/)
  assert.equal(inspect([image,image]),'')
  assert.equal(canvasVideoMediaError({...referenceModel,protocol:'doubao-browser',ref:'browser:old:seedance-2.0-fast'},omni,[{...video,kind:'audio'}]),'')
  assert.match(canvasVideoReferenceHint(referenceModel),/10 张.*20MB.*1 段.*100MB.*11 个/)
  assert.match(canvasVideoReferenceHint(model),/更新/)
  assert.match(canvasVideoFileError(referenceModel,[{name:'video.mov',type:'video/quicktime',size:1}]),/MP4/)
  assert.equal(canvasVideoFileError(referenceModel,[{name:'notes.txt',type:'text/plain',size:1}]),'')
})

test('preflight accepts image and video omni input including connected media; text mode requires an explicit switch',()=>{
  const inspect=(params,attachments,extra=[],edges=[])=>checkWorkflow([{...node,video:params,attachments},...extra],edges,{},[],[referenceModel],{from:'v',mode:'single'}).issues
  assert.deepEqual(inspect({...node.video,mode:'omni'},[image,video]),[])
  assert.deepEqual(inspect({...node.video,mode:'omni'},[video]),[])
  assert.ok(inspect(node.video,[video]).some(issue=>/切换到全能参考/.test(issue.message)))
  assert.ok(inspect({...node.video,mode:'omni'},[{...video,kind:'audio'}]).some(issue=>/不支持音频/.test(issue.message)))
  const source={id:'source',role:'video',mediaDisplayOnly:true,title:'视频素材',attachments:[video]}
  assert.deepEqual(inspect({...node.video,mode:'omni'},[],[source],[{from:'source',to:'v'}]),[])
  const linked={...node,input:'参考 {{附件:参考.mp4}}',video:{...node.video,mode:'omni'}}
  const run=attachments=>checkWorkflow([{...linked,attachments},source],[{from:'source',to:'v'}],{},[],[referenceModel],{from:'v',mode:'single'}).issues
  assert.deepEqual(run([]),[])
  assert.ok(run([{...video,assetId:'different-video'}]).some(issue=>/多个素材/.test(issue.message)))
})

test('reference UI follows advertised capabilities and retains stable image and video tokens',()=>{
  const makeFlow=(selected,attachments)=>({videoModels:[selected],nodes:[{...node,attachments}],imageEdges:[],videoReferencesFor:()=>attachments.filter(item=>item.kind==='img'),setVideoMode(){}})
  const viewNode={...node,modelRef:node.model,attachments:[video]}
  const upgraded=useVideoReferences(viewNode,makeFlow(referenceModel,[video]))
  assert.equal(upgraded.mediaAllowed,true)
  assert.equal(upgraded.canSwitchToReference,true)
  assert.equal(upgraded.uploadAccept,'image/jpeg,image/png,image/webp,video/mp4')
  assert.equal(upgraded.videoAccept,'video/mp4')
  assert.match(upgraded.referenceError,/切换到全能参考/)
  assert.equal(useVideoReferences(viewNode,makeFlow(model,[video])).mediaAllowed,false)
  const refs=[{...image,own:true,thumb:'',source:'上传'}]
  const tokens=videoInputReferences(refs,[video]).map(item=>item.token)
  assert.deepEqual(tokens,['{{参考图:image}}','{{附件:参考.mp4}}'])
  assert.deepEqual(fillVideoDefaults({},referenceModel),{mode:'text',durationSec:5,aspectRatio:'16:9'})
})
test('paused node offers recovery only for the matching canvas execution and keeps historical result data',()=>{
  const state={status:'running',output:'',tokens:0,durationMs:0,videoProgress:{phase:'canvas_review',kind:'indeterminate',progress:0,label:'提交待核对'}}
  const options={nodes:[node],nodeById:new Map([['v',node]]),upstreamIdsByNode:new Map(),runStates:{v:state},runStatus:'running',runId:'cv_original',selected:null,multiSelected:new Set(),settingsOpen:false,instrNodeId:null,inputNodeId:null,renamingNodeId:null,modelNames:new Map(),videoModelNames:new Map()}
  const view=buildNodeViews(options)[0]
  assert.equal(view.videoPaused,true)
  assert.equal(view.videoResumeRunId,'cv_original')
  assert.equal(view.error,'提交待核对')
  assert.equal(view.videoStopLabel,'结束本站等待')
  const changed={...node,model:'route-video:different'}
  assert.equal(buildNodeViews({...options,nodes:[changed],nodeById:new Map([['v',changed]])})[0].videoResumeRunId,'cv_original')
  assert.equal(buildNodeViews({...options,runId:'br_unrelated'})[0].videoResumeRunId,undefined)
})
test('pairing carries only site and one-time code; heartbeat becomes offline at expiry',()=>{
  assert.deepEqual(JSON.parse(adapters.canvasVideoConnection('https://example.test','code')),{site:'https://example.test',code:'code'})
  const now=Date.parse('2026-11-12T03:00:00Z')
  assert.equal(adapters.canvasVideoOnline(new Date(now-89_999).toISOString(),now),true)
  for(const seen of [new Date(now-90_000).toISOString(),'invalid',new Date(now+1).toISOString()])assert.equal(adapters.canvasVideoOnline(seen,now),false)
})

test('only confirmed canvas review failures offer a choice for their own run, without rewriting history',()=>{
  const state={status:'failed',output:'',tokens:0,durationMs:0,videoProgress:{phase:'canvas_failed'},canvasFailure:{stage:'generation_poll',assetStatus:3,taskCode:2}}
  const options={nodes:[node],nodeById:new Map([['v',node]]),upstreamIdsByNode:new Map(),runStates:{v:state},runStatus:'failed',runId:'cv_original',selected:null,multiSelected:new Set(),settingsOpen:false,instrNodeId:null,inputNodeId:null,renamingNodeId:null,modelNames:new Map(),videoModelNames:new Map()}
  const before=structuredClone(state),view=buildNodeViews(options)[0]
  assert.equal(view.videoReviewRejected,true);assert.equal(view.videoRetryRunId,'cv_original');assert.deepEqual(state,before)
  const owned=new Map([['v',{id:'cv_own',status:'failed'}]])
  assert.equal(buildNodeViews({...options,runId:'cv_other',videoRuns:owned})[0].videoRetryRunId,'cv_own')
  for(const diagnostic of [{stage:'generation_submit',assetStatus:3,taskCode:2},{stage:'generation_poll',assetStatus:3,taskCode:'2'},{stage:'generation_poll',assetStatus:1,taskCode:2}])assert.equal(buildNodeViews({...options,runStates:{v:{...state,canvasFailure:diagnostic}}})[0].videoReviewRejected,false)
  assert.equal(buildNodeViews({...options,runId:'br_other'})[0].videoReviewRejected,false)
})
