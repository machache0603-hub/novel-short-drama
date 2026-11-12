import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

export async function testWorkerWindow(nativeDraft = false, count = 3, whole = false) {
  const url='https://www.doubao.com/chat/12345', values={}, images=new Map(), receipts=new Map(), writes=[], drafts=new Map()
  const jobs=Array.from({length:count},(_,i)=>({id:`br_${i}`,attempt:1,pool:true,deviceId:'device',workflowId:'wf',phase:'preparing',title:String(70+i),referenceMode:'canvas-v1',references:[{assetId:'shared',sha256:'a'.repeat(64),mime:'image/png'}],promptParts:[{type:'text',text:`fixture-${i}`}],params:{durationSec:15,resolution:'720p',aspectRatio:'16:9'},canvasCache:{url,revision:1},batch:{id:'batch',command:'prepare',order:i, ...(whole ? {submitAll:true} : {}), ...(nativeDraft ? {layout:true} : {})}}))
  jobs[0].target={nodeId:'remote-0',canvasUrl:url}
  values.config={token:'isolated-fixture',origin:'https://canvas.example',scope:'pool'}
  values.currentJob=structuredClone(jobs[0]);values.local={jobId:jobs[0].id,attempt:1,tabId:1,canvasNodeId:'remote-0',canvasSessionURL:url,videoStep:'parameters',targetReported:true}
  values.canvasCreation={jobId:jobs[0].id,attempt:1,phase:'ready',tabId:1,sessionURL:url,cacheRevision:1}
  let alarm, listener, pageActive=0, selected='', uploadCount=0, uploadPolls=0, sharedWaits=0, metadataActive=0, metadataPeak=0, eventCount=0, finished=false, claims=0
  const get=async keys=>Object.fromEntries((typeof keys==='string'?[keys]:keys).map(k=>[k,structuredClone(values[k])]))
  const tab={id:1,windowId:2,status:'complete',url,active:true}
  const operation=async task=>{pageActive++;if (!nativeDraft) assert.equal(pageActive,1,'shared page operations overlap');try{await wait(2);return await task()}finally{pageActive--}}
  const binding=p=>({assetId:p.job.references[p.index].assetId,sha256:p.meta.sha256,itemId:'image-shared',uri:'fixture-uri',width:256,height:256})
  globalThis.chrome={
    storage:{local:{get,set:async v=>Object.assign(values,structuredClone(v)),remove:async ks=>ks.forEach(k=>delete values[k]),setAccessLevel:async()=>{}}},
    runtime:{id:'fixture-window',getURL:p=>`chrome-extension://fixture-window/${p}`,onStartup:{addListener(){}},onInstalled:{addListener(){}},onMessage:{addListener:fn=>{listener=fn}},sendMessage:async()=>({ok:true})},
    alarms:{create:async()=>{},onAlarm:{addListener:fn=>{alarm=fn}}},offscreen:{hasDocument:async()=>false},
    windows:{get:async()=>({id:2,type:'normal',state:'normal',focused:false}),update:async()=>({})},
    tabs:{get:async()=>tab,query:async()=>[tab],update:async()=>tab,create:async()=>assert.fail('must retain original tab'),sendMessage:async(_,m)=>{
      if(m.channel==='mojian-canvas')return {ok:true,ready:true,sessionURL:url}
      if(m.channel!=='mojian-video-node-v1')throw Error('unexpected page channel')
      return operation(async()=>{
        const p=m.payload,j=p.job
        selected=p.nodeId
        if(['commit','retry-node'].includes(m.command))assert.fail('preparation cannot submit')
        if(m.command==='read-name')return {ok:true,title:j.title}
        if(m.command==='verify'||m.command==='restore-batch-draft'){
          const checked=await new Promise(resolve=>listener({type:'verify-native-references',jobId:j.id,nodeId:p.nodeId,canvasURL:url,checkDraft:m.command==='restore-batch-draft'},{id:'fixture-window',frameId:0,tab, url},resolve))
          assert.equal(checked.ok,true)
        }
        writes.push([j.id,m.command,p.nodeId]);return {ok:true}
      })
    }},
    scripting:{executeScript:async({func,args})=>{
      if(!func||['installPageRuntime','installNativeVideoRuntime'].includes(func.name))return []
      if(func.name==='canvasReadinessPage') return [{result:{ok:true,ready:true,sessionURL:url}}]
      if(func.name==='canvasSessionPage') return [{result:{ok:true,valid:true}}]
      const [command,p]=args
      // Nested reference verification executes under the adapter's existing lock.
      const nested=func.name==='nativeReferencePage'&&['verify-prompt','check-draft'].includes(command)
      const run=async()=>{
        if(func.name==='videoNodePage'){
          if(command==='inspect') return {ok:true}
          if(command==='create-planned-node') for(const entry of p.entries || [p]) {
            const local=values.local?.jobId===entry.job.id ? values.local : values.batchCheckpoints?.[entry.job.id+':1']?.local
            assert.equal(local?.nodeCreateIntent,true,'创建前必须持久保存本项意图')
            assert.deepEqual(local.nodePlan,entry.plan)
          }
          const result = entry => command==='plan-node' ? {ok:true,plan:{id:entry.job.id}} : {ok:true,nodeId:`remote-${entry.job.id.slice(3)}`}
          return p.entries ? {ok:true,results:p.entries.map(result)} : result(p)
        }
        if(!nativeDraft) assert.equal(selected,p.nodeId,'a peer changed the selected editor')
        if(func.name==='nativeVideoPage'){
          writes.push([p.job.id,command,p.nodeId]); if(command==='prepare-native-draft') drafts.set(p.nodeId,p.job.promptParts[0].text)
          return {ok:true,fingerprint:'b'.repeat(64)}
        }
        if(func.name==='directReferencePage'){
          if(command==='prepare')return {ok:true,ticket:{id:`ticket-${p.job.id}`,url:'https://tos-hl-fixture.snssdk.com/upload/v1/s/object.png',authorization:'fixture',sha256:p.meta.sha256}}
          if(command==='register')return {ok:true,resource:{uri:'fixture-uri'}}
          return {ok:true}
        }
        if(func.name==='nativeReferencePage'){
          if(command==='find-image')return {ok:true,binding:images.get(p.job.references[p.index].assetId)}
          if(command==='plan-image')return {ok:true,plan:{id:'shared-plan'}}
          if(command==='bind-image'){assert.equal(images.size,0,'shared image duplicated');const b=binding(p);images.set(b.assetId,b);return {ok:true,binding:b}}
          if(command==='prepare-prompt'){drafts.set(p.nodeId,p.job.promptParts[0].text);return {ok:true}}
          if(command==='verify-prompt'||command==='check-draft')assert.equal(drafts.get(p.nodeId),p.job.promptParts[0].text)
          assert.equal(p.bindings.length,1);assert.equal(p.bindings[0].itemId,'image-shared');return {ok:true,empty:false}
        }
        throw Error(`unexpected native function ${func.name}`)
      }
      return [{result:await (nested?run():operation(run))}]
    }},
  }
  globalThis.fetch=async(raw,init)=>{
    const path=new URL(raw).pathname;assert.equal(init.headers['X-Browser-Prepare-Window'],'3')
    const j=jobs.find(j=>(path.endsWith(`/jobs/${j.id}`)||path.includes(`/jobs/${j.id}/`)));let data
    if(j)assert.equal(init.headers['X-Browser-Job-Attempt'],'1')
    if(path.endsWith('/claim')){
      claims++;const pending=jobs.filter(j=>j.phase==='preparing')
      data=pending[0]?{...pending[0],batch:{...pending[0].batch,preparePeers:pending.map(p=>({id:p.id,attempt:1}))}}:null
      if(!data)finished=true
    }else if(path.endsWith('/batch')){
      assert.equal(init.headers['X-Browser-Batch-Version'],'2');data={jobs,prepareLimit:30}
    }else if(path.endsWith('/metadata')){
      metadataActive++;metadataPeak=Math.max(metadataPeak,metadataActive);await wait(45);metadataActive--
      data={sha256:'a'.repeat(64),mime:'image/png',width:256,height:256,size:100,preview:'data:image/jpeg;base64,AA=='}
    }else if(path.endsWith('/direct-upload')){
      if(init.method==='PUT'){assert.ok(!receipts.has(j.id));uploadCount++;receipts.set(j.id,{...JSON.parse(init.body),phase:'uploading'})}
      else if(receipts.has(j.id)&&++uploadPolls>=3)receipts.get(j.id).phase='uploaded'
      data=receipts.get(j.id)||{phase:'none'}
    }else if(path.endsWith('/events')){
      const event=JSON.parse(init.body);eventCount++
      if(event.preparation?.step==='shared-reference')sharedWaits++
      assert.ok(['preparing','prepared'].includes(event.phase),JSON.stringify(event))
      if(event.target)j.target=event.target
      j.phase=event.phase;if(event.phase==='prepared')j.batch.command='wait'
      data=null
    }else if(j&&init.method==='GET')data=j
    else throw Error(`unexpected network request ${path}`)
    return new Response(JSON.stringify({code:0,data}),{headers:{'Content-Type':'application/json'}})
  }
  values.local.automaticRecovery={scope:'prepare',nextAt:Date.now()+10000}
  await import('../doubao-browser/background.js')
  for(let i=0;i<20&&!values.batchCheckpoints?.['br_1:1']?.local.canvasNodeId;i++){alarm({name:'video-queue'});await wait(30)}
  assert.ok(values.batchCheckpoints['br_1:1']?.local.canvasNodeId,'one recovering peer blocked other preparations')
  values.local.automaticRecovery=null
  // Poll the actual worker through its public alarm entry, preserving checkpoints.
  for(let i=0;i<(whole?1000:120)&&!finished;i++){alarm({name:'video-queue'});await wait(30)}
  assert.equal(finished,true,JSON.stringify({jobs:jobs.map(j=>({id:j.id,phase:j.phase})),local:values.local,error:values.connectionError,eventCount,claims}))
  assert.ok(metadataPeak>=2,'metadata/preparation did not overlap')
  assert.equal(uploadCount,1);assert.equal(images.size,1);assert.equal(drafts.size,count);assert.ok(sharedWaits>0,'shared upload must be observed while still in flight')
  assert.ok(Object.values(values.batchCheckpoints).every(e=>!e.job.promptParts),'archiving duplicates complete prompt payloads')
  for(const j of jobs){assert.equal(j.phase,'prepared');assert.equal(drafts.get(j.target.nodeId),j.promptParts[0].text);assert.ok(writes.some(([id,c])=>id===j.id&&c===(nativeDraft?'prepare-native-draft':'verify')))}
  if(nativeDraft) assert.equal(selected,'','native preparation selected the shared editor')
  assert.equal(new Set(jobs.map(j=>j.target.nodeId)).size,count)
  assert.ok(Object.values(values.batchCheckpoints).every(e=>!e.local.intent),'preparation recorded a submission')
}
