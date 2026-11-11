import test from 'node:test'
import assert from 'node:assert/strict'
import { nativeFixture } from './native-video-fixture.mjs'
import { advanceVideoPreparation } from '../doubao-browser/video-pipeline.js'
import { nodePageBatch } from '../doubao-browser/node-page-batch.js'
import { runPreparationWindow } from '../doubao-browser/preparation-window.js'

test('纯文字批次也并行写入原生草稿，无须挂载共享输入框', async () => {
  const f=nativeFixture(), jobs=Array.from({length:30},(_,i)=>f.add(String(i),0))
  await Promise.all(jobs.map(async p=>{
    p.job.promptParts=[{text:`纯文字任务 ${p.job.id}`}]
    assert.equal((await f.run('configure',p)).ok,true)
    const result=await f.run('prepare-native-draft',p)
    assert.equal(result.ok,true,JSON.stringify(result))
    assert.equal(f.drafts.get(p.nodeId).references.length,0)
    assert.equal(f.drafts.get(p.nodeId).prompt,`纯文字任务 ${p.job.id}`)
  }))
  assert.equal(f.created.length,0);assert.equal(f.submitted.length,0)
})

test('没有输入框时三个原节点并行准备完整草稿、动态参数和图片引用', async () => {
  const f = nativeFixture(), jobs = ['70','71','72'].map(id => f.add(id,2))
  await Promise.all(jobs.map(async p => {
    assert.equal((await f.run('configure',p)).ok,true)
    await f.bind(p,0); await f.bind(p,1)
    p.job.promptParts = [{ text: p.job.id+'\n引用：' },{ assetId:'asset-1' },{ text:'；重复：' },{ assetId:'asset-1' }]
    const prepared = await f.run('prepare-native-draft',p)
    assert.equal(prepared.ok,true,JSON.stringify(prepared)); assert.match(prepared.fingerprint,/^[a-f0-9]{64}$/)
    const draft=f.drafts.get(p.nodeId)
    assert.equal(draft.references.length,2); assert.equal(draft.actionValues['video-model'],'dynamic-fast')
    assert.equal(draft.actionValues.__input_action_control_values__['video-model'].id,42)
    assert.equal(draft.actionValues['video-duration'],'15')
    assert.ok(draft.prompt.includes(p.job.id)); assert.equal((draft.prompt.match(/canvas_ref:/g)||[]).length,3)
    assert.equal((await f.run('verify-native-draft',p)).ok,true)
    const saved=f.drafts.get(p.nodeId); f.drafts.delete(p.nodeId)
    assert.equal((await f.run('prepare-native-draft',p)).fingerprint,prepared.fingerprint)
    assert.equal(f.drafts.get(p.nodeId).prompt,saved.prompt)
  }))
  assert.equal(f.created.length,2); assert.equal(f.submitted.length,0)
})

test('隐藏但已挂载的输入引擎同步正文及两份参数，不保留旧编辑值',async()=>{
  const f=nativeFixture(), p=f.add(), engine=f.mount(p.nodeId)
  f.drafts.set(p.nodeId,{prompt:'',editorValue:{data:[{text:'过期正文'}]}})
  assert.equal((await f.run('configure',p)).ok,true)
  assert.equal((await f.run('prepare-native-draft',p)).ok,true)
  const input=engine.runtime.stores.input.getState(), draft=f.drafts.get(p.nodeId)
  assert.deepEqual(input.actionValue,draft.actionValues)
  assert.equal(input.editorValue.data[0].text,draft.prompt)
  assert.equal(input.editorV2Document,draft.editorV2Document.document)
})

test('不覆盖人工正文、参数、标题、附件或选图状态',async()=>{
  for(const alter of [
    (f,p)=>{f.drafts.get(p.nodeId).prompt='手动修改'},
    (f,p)=>{f.drafts.get(p.nodeId).actionValues['video-duration']='10'},
    (f,p)=>{f.items[p.nodeId].title='手动名称'},
    (f,p)=>{f.drafts.get(p.nodeId).attachments=[{id:'manual'}]},
    (f,p)=>{f.services.referenceSelection.getSnapshot=()=>({active:true,generatorItemId:p.nodeId})},
    (f,p)=>{f.mount(p.nodeId).runtime.stores.input.getState().actionValue={}},
  ]) {
    const f=nativeFixture(),p=f.add(); assert.equal((await f.run('prepare-native-draft',p)).ok,true)
    alter(f,p); const before=JSON.stringify(f.drafts.get(p.nodeId))
    assert.equal((await f.run('prepare-native-draft',p)).code,'node_draft_conflict')
    assert.equal(JSON.stringify(f.drafts.get(p.nodeId)),before)
  }
})

test('落盘等待期间人工编辑、换账号、组件消失均不能写入',async()=>{
  for(const change of [f=>f.changeAccount(),(f,p)=>f.nodes.delete(p.nodeId),(f,p)=>f.drafts.set(p.nodeId,{prompt:'新编辑'})]) {
    const f=nativeFixture(),p=f.add();f.setAfterPersist(()=>change(f,p))
    assert.equal((await f.run('prepare-native-draft',p)).ok,false);assert.equal(f.submitted.length,0)
  }
})

test('模型权限、未知参数和歧义配置拒绝，绝不猜测模块或选项编号',async()=>{
  for(const [change,code] of [
    [p=>{p.job.model='seedance-2.0'},'model_access'],
    [p=>{p.job.params.resolution='1080p'},'parameters'],
    [p=>{p.job.params.durationSec=99},'parameters'],
  ]) {const f=nativeFixture(),p=f.add();change(p);assert.equal((await f.run('configure',p)).code,code);assert.equal(f.drafts.size,0)}
  const f=nativeFixture(),p=f.add();f.instruction.instruction_conf.instruction_item_list.push(f.instruction.instruction_conf.instruction_item_list[0])
  assert.equal((await f.run('configure',p)).code,'parameters')
})

test('发送屏障验证完整草稿指纹和挂载输入状态，改动后零提交',async()=>{
  for(const change of [()=>{},(f,p)=>{f.drafts.get(p.nodeId).prompt+='changed'},(f,p)=>{f.mount(p.nodeId).runtime.stores.input.getState().actionValue={}},(f,p)=>{f.items[p.bindings[0].itemId].asset.uri='changed'}]) {
    const f=nativeFixture(),p=f.add('job',1);await f.bind(p,0)
    const prepared=await f.run('prepare-native-draft',p);assert.equal(prepared.ok,true)
    change(f,p)
    const result=await f.batch('submit-check',{canvasURL:f.canvasURL,entries:[{jobId:p.job.id,attempt:1,nodeId:p.nodeId,fingerprint:prepared.fingerprint}]})
    assert.equal(result.ok,change.toString()==='()=>{}',JSON.stringify(result))
    assert.equal(f.submitted.length,0)
  }
})

test('原生准备不再访问选中、菜单、改名和逐次提示词适配器',async()=>{
  const f=nativeFixture(),p=f.add();let local={jobId:p.job.id,canvasNodeId:p.nodeId,canvasSessionURL:p.canvasURL,videoStep:'parameters',targetReported:true}
  const calls=[],reports=[]
  const io={nativeDraft:true,save:async v=>{local=v},confirmActive:async()=>{},report:async s=>reports.push(s),call:async(command,payload)=>{calls.push(command);return f.run(command,payload)}}
  for(let i=0;i<3;i++) local=await advanceVideoPreparation(p.job,local,io)
  assert.deepEqual(calls,['configure','prepare-native-draft','prepare-native-draft'])
  assert.ok(reports.includes('prepared'));assert.equal(f.submitted.length,0)
})

test('同批创建合并为一次 MAIN 调用，保留各项结果、意图和原节点幂等',async()=>{
  const f=nativeFixture(), original=['70','71','72'].map(id=>f.add(id)), inputs=original.map(p=>({job:{...p.job,id:p.job.id+'-new'},canvasURL:p.canvasURL}))
  const calls=[],invoke=nodePageBatch(async(_tab,command,payload)=>{calls.push({command,count:payload.entries.length});return f.node(command,payload)})
  const plans=await Promise.all(inputs.map(p=>invoke(1,'plan-node',p)))
  const made=await Promise.all(inputs.map((p,i)=>invoke(1,'create-planned-node',{...p,plan:plans[i].plan})))
  assert.deepEqual(calls,[{command:'plan-node',count:3},{command:'create-planned-node',count:3}])
  assert.ok(made.every(r=>r.ok));assert.equal(f.created.length,3)
  assert.ok(f.created.every(r=>r.selectionMode==='preserve'))
  await Promise.all(inputs.map((p,i)=>invoke(1,'recover-planned-node',{...p,plan:plans[i].plan})))
  assert.equal(f.created.length,3)
})

test('原生准备窗口真正并行，局部组件失败仍让另外两项完成',async()=>{
  let entered=0,release;const barrier=new Promise(r=>{release=r}),done=[]
  await assert.rejects(runPreparationWindow([1,2,3],{init:async()=>{},advance:(id,c)=>c.native(async()=>{
    if(++entered===3)release();await barrier
    if(id===1)throw Error('node_component_unavailable');done.push(id)
  })}),/node_component_unavailable/)
  assert.deepEqual(done,[2,3])
})
