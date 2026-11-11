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
const {batchNames,parseBatchPrompts,createBatchNodes,batchNodeIssue,mergeBatchReferences,patchBatchSettings,batchHasResult,batchCost}=load(resolve(root,'canvasBatch.ts'))
const {batchExecution,batchNodeViews,batchSummary,batchTracksRuns,batchFailureStates,batchOccupiesCanvas,batchPendingReview,batchBlocksRuns,batchShortStatus}=load(resolve(root,'canvasBatchProgress.ts'))
const {createBatchPreferenceStore,inferBatchPreferences,defaultBatchPreferences}=load(resolve(root,'batchPreferences.ts'))
const {batchControlConfirmed,reconcileBatchControl}=load(resolve(root,'canvasBatchControl.ts'))
const config={count:100,start:'1',prefix:'',columns:5}

test('并发准备汇总区分三个工作槽、排队、完成及局部故障',()=>{
 const items=[...Array.from({length:3},(_,i)=>({nodeId:'p'+i,status:'preparing'})),{nodeId:'q',status:'queued'},{nodeId:'d',status:'dispatching'},{nodeId:'r',status:'prepared',prepared:true},{nodeId:'a',status:'attention'},{nodeId:'c',status:'cancelled'}]
 const summary=batchSummary({mode:'doubao_prepare_all',status:'running',items})
 assert.match(summary,/已准备 1\/7 · 正在准备 3 项 · 等待 2 项/);assert.match(summary,/待处理 1/);assert.match(summary,/已取消 1/)
 items[0]={...items[0],status:'prepared',prepared:true}
 assert.match(batchSummary({mode:'doubao_prepare_all',status:'running',items}),/已准备 2\/7 · 正在准备 2 项 · 等待 2 项/)
})

test('单项准备故障只标记本项，已准备与排队项保留真实状态',()=>{
 const items=[{nodeId:'70',status:'prepared',prepared:true},{nodeId:'71',status:'attention',message:'视频节点创建结果待核对，尚未提交生成'},{nodeId:'72',status:'queued'}]
 for(const status of ['running','paused']){
  const batch={id:'b',mode:'doubao_prepare_all',status,items,message:'任务71需要处理'}
  const views=batchNodeViews(items.map(i=>({id:i.nodeId,role:'video'})),batch,true)
  assert.equal(views[0].submissionFeedback.label,'已准备，等待整批核对')
  assert.equal(views[1].submissionFeedback.label,'准备需要处理')
  assert.equal(views[2].submissionFeedback.label,'等待准备')
  assert.match(views[1].submissionFeedback.message,/尚未提交生成/)
  assert.ok(!views[0].submissionFeedback.message.includes('任务71'))
  assert.ok(!views[2].submissionFeedback.message.includes('任务71'))
  assert.match(batchSummary(batch),/待处理 1/)
 }
})
const node={id:'video',title:'原任务',role:'video',x:0,y:0,model:'browser:fixture:seedance-2.0-fast',input:'提示词',video:{mode:'omni',durationSec:15,resolution:'720p',aspectRatio:'16:9'},attachments:[]}
const model={ref:node.model,ready:true,protocol:'doubao-browser',defaultMode:'omni',modes:[{id:'omni',name:'全能参考',imageMin:0,imageMax:9,durationMin:5,durationMax:15,durationOptions:[5,10,15],durationDefault:15,resolutions:['720p'],aspectRatios:['16:9','9:16']}]}
test('批量设置按用户、画布与分组恢复，创建复制配置，重置不改原节点',()=>{
 const data=new Map(),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}
 const open=(owner=1,wf='wf',group='g')=>createBatchPreferenceStore(owner,wf,group,defaultBatchPreferences(),storage)
 const store=open();store.patch({count:12,start:'070',prefix:'镜头',columns:4,modelRef:node.model,params:node.video,referenceIds:['image']})
 store.patch(p=>({...p,rules:{...p.rules,mode:'infer',samples:'镜头甲\n镜头乙',boundary:'heading'}}))
 assert.deepEqual(open().snapshot().value,store.snapshot().value)
 for(const other of [open(2),open(1,'other'),open(1,'wf','other')])assert.equal(other.snapshot().value.start,'1')
 store.copyToGroup('new');assert.deepEqual(open(1,'wf','new').snapshot().value,store.snapshot().value)
 store.patch(defaultBatchPreferences());assert.equal(open().snapshot().value.start,'1');assert.equal(open(1,'wf','new').snapshot().value.start,'070')
 assert.equal(node.input,'提示词');assert.ok(![...data.values()].join().includes('提示词'))
})
test('旧分组推断数量、补零、前缀、布局与一致参数；混合参数不猜测',()=>{
 const nodes=Array.from({length:12},(_,i)=>({...node,title:`镜头${String(70+i).padStart(3,'0')}`,x:i%4*300,y:Math.floor(i/4)*260}))
 const p=inferBatchPreferences(nodes);assert.equal(p.count,12);assert.equal(p.start,'070');assert.equal(p.prefix,'镜头');assert.equal(p.columns,4);assert.deepEqual(p.params,node.video)
 nodes[1]={...nodes[1],model:'other',video:{...node.video,durationSec:5}}
 const mixed=inferBatchPreferences(nodes);assert.equal(mixed.modelRef,'');assert.equal(mixed.params.durationSec,undefined)
})
test('设置存储损坏、过期、容量满可恢复，键数量有界，失败保留本轮填写',()=>{
 let raw='{bad';const storage={getItem:()=>raw,setItem:(_,v)=>{raw=v}}
 let store=createBatchPreferenceStore(1,'wf','g',defaultBatchPreferences(),storage);assert.equal(store.snapshot().value.count,100)
 raw=JSON.stringify({'wf\ng':{at:Date.now()-31*86400000,value:{count:1}}})
 assert.equal(createBatchPreferenceStore(1,'wf','g',defaultBatchPreferences(),storage).snapshot().value.count,100)
 for(let i=0;i<45;i++){store=createBatchPreferenceStore(1,'wf',String(i),defaultBatchPreferences(),storage);store.patch({count:12})}
 assert.equal(Object.keys(JSON.parse(raw)).length,32)
 store=createBatchPreferenceStore(1,'wf','g',defaultBatchPreferences(),{...storage,setItem:()=>{throw Error('quota')}});store.patch({count:17})
 assert.equal(store.snapshot().value.count,17);assert.match(store.snapshot().error,/当前填写仍保留/)
})
test('单项停止根据阶段显示准确含义，终态清除旧暂停但不能覆盖后续生成',()=>{
 const batch={id:'b',mode:'doubao_prepare_all',status:'paused',version:3,createdAt:'2026-11-10T01:00:00Z',items:[{nodeId:'a',status:'queued'},{nodeId:'b',runId:'br_b',status:'review',submitted:true}]}
 const views=batchNodeViews([{id:'a',role:'video'},{id:'b',role:'video'}],batch,true)
 assert.equal(views[0].videoStopLabel,'取消此项');assert.equal(views[1].videoStopLabel,'结束本站等待')
 const cancelled={...batch,status:'cancelled',items:[{nodeId:node.id,runId:'br_b',status:'cancelled'}]}
 const states=batchFailureStates(cancelled,[node]);assert.equal(states[node.id].status,'skipped');assert.equal(states[node.id].error,undefined)
 assert.deepEqual(batchFailureStates(cancelled,[node],{id:'new',startedAt:'2026-11-10T02:00:00Z',states:{[node.id]:{status:'running'}}}),{})
})
test('取消响应丢失先核对原批次；较旧、别的批次及未完成取消不得冒充成功',async()=>{
 const intent={workflowId:'wf',batchId:'b',version:3,action:'stop-item',nodeId:'a'}
 const done={id:'b',version:4,status:'paused',items:[{nodeId:'a',status:'cancelled'}]}
 let sends=0,reads=0
 const result=await reconcileBatchControl(intent,async()=>{sends++;throw Error('timeout')},async()=>{reads++;return done})
 assert.equal(result.error,'');assert.equal(sends,1);assert.equal(reads,1)
 for(const batch of [{...done,id:'other'},{...done,version:2},{...done,items:[{nodeId:'a',status:'queued'}]}])assert.equal(batchControlConfirmed(batch,intent),false)
 const unknown=await reconcileBatchControl(intent,async()=>{throw Error('timeout')},async()=>{throw Error('offline')});assert.match(unknown.error,/正在核对/)
 assert.equal(batchControlConfirmed({...done,status:'cancelled',items:[{nodeId:'a',status:'queued'}]},{...intent,action:'cancel'}),false)
})
test('结束的批次不再接管单项轮询，分项失败保留且不覆盖后来的运行',()=>{
 const batch={mode:'doubao_prepare_all',status:'done',createdAt:'2026-11-10T01:00:00Z',items:[{nodeId:node.id,runId:'old',status:'failed',message:'内容检查未通过'}]}
 assert.equal(batchTracksRuns(batch),false)
 assert.equal(batchTracksRuns({...batch,status:'cancelled',items:[{status:'running'}]}),true)
 assert.equal(batchFailureStates(batch,[node])[node.id].error,'内容检查未通过')
 assert.deepEqual(batchFailureStates(batch,[node],{id:'new',startedAt:'2026-11-10T02:00:00Z',states:{[node.id]:{status:'running'}}}),{})
 assert.deepEqual(batchFailureStates(batch,[{...node,resultHistory:[{runId:'new',createdAt:'2026-11-10T02:00:00Z'}]}]),{})
})
test('豆包批次准备/核对/发送分别显示，进度只属于对应节点',()=>{
 assert.equal(batchExecution([node,node]).mode,'doubao_prepare_all')
 assert.ok(batchExecution([node,{...node,model:'browser:another:seedance-2.0-fast'}]).issue)
 const batch={mode:'doubao_prepare_all',status:'running',items:[{nodeId:'a',status:'prepared',prepared:true},{nodeId:'b',status:'running',prepared:true,verified:true,submitted:true,progress:{phase:'generating',kind:'browser',progress:46}}]}
 const views=batchNodeViews([{id:'a',role:'video'},{id:'b',role:'video'},{id:'text',role:'work'}],batch,true)
 assert.equal(views[0].submissionFeedback.label,'已准备，等待整批核对');assert.equal(views[1].videoProgress,46);assert.equal(views[2].videoProgress,undefined)
 assert.match(batchSummary(batch),/准备 2\/2.*已发送 1/)
 const old=batchNodeViews([{id:'b',role:'video',videoProgress:26}],{...batch,mode:''},true)
 assert.equal(old[0].videoProgress,26)
})
test('1 到 100、前缀补零及数量边界',()=>{
  assert.deepEqual(batchNames(config),Array.from({length:100},(_,i)=>String(i+1)))
  assert.deepEqual(batchNames({...config,count:3,start:'009',prefix:'镜头'}),['镜头009','镜头010','镜头011'])
  for(const patch of [{count:101},{count:0},{count:1.5},{start:'1e2'},{start:'-1'},{start:'999999999'},{columns:0}])assert.throws(()=>batchNames({...config,...patch}))
})
test('逐行分隔保留中文、多行、正文中相同字符；空段不静默丢弃',()=>{
  const parsed=parseBatchPrompts('\uFEFF第一段\r\n第二行 ===任务=== 正文\r\n===任务===\r\n第三行','===任务===')
  assert.deepEqual(parsed,{prompts:['第一段\n第二行 ===任务=== 正文','第三行'],error:''})
  for(const text of ['===任务===\n正文','正文\n===任务===','甲\n===任务===\n===任务===\n乙'])assert.match(parseBatchPrompts(text,'===任务===').error,/为空/)
  assert.ok(parseBatchPrompts('正文','').error)
})
test('100 个普通视频块顺序映射、网格、不重叠旧块、引用对象相互独立',()=>{
  let seq=0;const prompts=Array.from({length:100},(_,i)=>`第${i+1}项\n第二行`)
  const template={...node,attachments:[{assetId:'as_fixture',kind:'img',name:'图.png'}]}
  const result=createBatchNodes(config,template,[{...node,y:600}],prompts,()=>`batch-${++seq}`,100,100)
  assert.equal(result.nodes.length,100);assert.equal(new Set(result.nodes.map(n=>n.id)).size,100)
  assert.deepEqual(result.group.nodeIds,result.nodes.map(n=>n.id))
  result.nodes.forEach((n,i)=>{assert.equal(n.role,'video');assert.equal(n.title,String(i+1));assert.equal(n.input,prompts[i]);assert.equal(n.videoInputOverride,prompts[i]);assert.ok(n.y>=920)})
  assert.notEqual(result.nodes[0].video,result.nodes[1].video);assert.notEqual(result.nodes[0].attachments,result.nodes[1].attachments)
  assert.throws(()=>createBatchNodes(config,node,[],['不足'],()=>'',0,0),/对齐数量/)
  assert.throws(()=>createBatchNodes(config,node,[{...node,title:'50'}],[],()=>'',0,0),/已有名称/)
})
test('右键落点空闲时就地创建，与已有任务重叠时放到下方',()=>{
  const small={count:4,start:'1',prefix:'镜头',columns:2}
  const far={...node,id:'far',title:'远处',x:5000,y:5000}
  const here=createBatchNodes(small,node,[far],[],()=>'h'+Math.random(),300,200)
  assert.equal(here.nodes[0].x,300);assert.equal(here.nodes[0].y,200);assert.equal(here.nodes[3].y,500)
  const near={...node,id:'near',title:'近处',x:320,y:180}
  const below=createBatchNodes(small,node,[near],[],()=>'b'+Math.random(),300,200)
  assert.equal(below.nodes[0].y,620)
})
test('沿用模型能力检查时长、参考图及模型状态',()=>{
  assert.equal(batchNodeIssue(node,model,[node],[]),'')
  assert.match(batchNodeIssue({...node,video:{...node.video,durationSec:6}},model,[node],[]),/时长/)
  assert.match(batchNodeIssue({...node,input:''},model,[node],[]),/提示词/)
  assert.match(batchNodeIssue(node,{...model,ready:false},[node],[]),/可用/)
  const many={...node,attachments:Array.from({length:10},(_,i)=>({assetId:String(i),kind:'img'}))}
  assert.match(batchNodeIssue(many,model,[many],[]),/参考/)
})
test('统一参数和公共参考图不会覆盖提示词或已有素材；按资产去重',()=>{
  const original={...node,attachments:[{assetId:'a',kind:'img',name:'a.png'}]},extra=[{assetId:'a',kind:'img'},{assetId:'b',kind:'img'}]
  const updated=patchBatchSettings(mergeBatchReferences(original,extra),'another',{durationSec:10})
  assert.equal(updated.input,node.input);assert.equal(updated.video.durationSec,10);assert.equal(updated.model,'another')
  assert.deepEqual(updated.attachments.map(a=>a.assetId),['a','b']);assert.equal(original.attachments.length,1)
})
test('自动选择最新结果也是已完成任务，默认跳过；费用仅作汇总提示',()=>{
  assert.equal(batchHasResult(node),false)
  assert.equal(batchHasResult({...node,resultCurrentId:'',resultHistory:[{state:{status:'done',outputAssetId:'result'}}]}),true)
  assert.equal(batchHasResult({...node,resultHistory:[{state:{status:'failed'}}]}),false)
  assert.equal(batchCost([node,node],[model]),'预计本站费用 ¥0.00')
  const charged={...model,protocol:'seedance',price:{mode:'per_second',min:'0.02',max:'0.04'}}
  assert.equal(batchCost([node,node],[charged]),'预计本站费用 ¥0.60～¥1.20')
})

test('成片目标默认 1、按分组记忆并拒绝越界值；汇总显示累计自动重试次数',()=>{
 const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)}
 let store=createBatchPreferenceStore(1,'wf','retry',defaultBatchPreferences(),storage)
 assert.equal(store.snapshot().value.retryTarget,1)
 store.patch({retryTarget:5})
 assert.equal(createBatchPreferenceStore(1,'wf','retry',defaultBatchPreferences(),storage).snapshot().value.retryTarget,5)
 store.patch({retryTarget:0})
 assert.equal(createBatchPreferenceStore(1,'wf','retry',defaultBatchPreferences(),storage).snapshot().value.retryTarget,0)
 store.patch({retryTarget:101})
 assert.equal(createBatchPreferenceStore(1,'wf','retry',defaultBatchPreferences(),storage).snapshot().value.retryTarget,1)
 const batch={id:'b',mode:'doubao_prepare_all',status:'running',version:1,createdAt:'',retryTarget:1,items:[{nodeId:'a',title:'a',status:'running',prepared:true,verified:true,submitted:true,retries:3},{nodeId:'b',title:'b',status:'running',prepared:true,verified:true,submitted:true,retries:2}]}
 assert.match(batchSummary(batch),/已发送 2.*自动重试 5 次/)
 assert.doesNotMatch(batchSummary({...batch,items:batch.items.map(i=>({...i,retries:0}))}),/自动重试/)
})

test('已取消批次只剩待核对项时不锁画布，可结束等待',()=>{
  const items=[{nodeId:'a',title:'1',status:'review',submitted:true},{nodeId:'b',title:'2',status:'failed'}]
  const stuck={id:'b1',mode:'doubao_prepare_all',status:'cancelled',version:3,createdAt:'2026-11-11T00:00:00Z',items}
  assert.equal(batchOccupiesCanvas(stuck),false);assert.equal(batchBlocksRuns(stuck),false)
  assert.equal(batchTracksRuns(stuck),true)
  assert.deepEqual(batchPendingReview(stuck).map(i=>i.nodeId),['a']);assert.equal(batchShortStatus(stuck),'待核对 1')
  const other={id:'c',title:'其他',role:'video'}
  assert.equal(batchNodeViews([other],stuck,true)[0].runDisabled,undefined)
  const paused={...stuck,status:'paused'}
  assert.equal(batchOccupiesCanvas(paused),false);assert.equal(batchBlocksRuns(paused),true);assert.deepEqual(batchPendingReview(paused),[])
  assert.equal(batchNodeViews([other],paused,true)[0].runDisabled,true)
  const generating={...stuck,items:[{...items[0],status:'running'}]}
  assert.equal(batchOccupiesCanvas(generating),true)
  assert.deepEqual(batchPendingReview({...stuck,items:[{...items[0],stopRequested:true}]}),[])
})
