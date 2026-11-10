import test from 'node:test'
import assert from 'node:assert/strict'
import { advanceVideoPreparation } from '../doubao-browser/video-pipeline.js'
import { switchCheckpoint, pruneBatchCheckpoints } from '../doubao-browser/batch-checkpoints.js'
import { actionFor } from '../doubao-browser/core.js'

test('all names, native references and prompts are prepared/verified before the first simulated click', async()=>{
  const events=[],locals=new Map(),calls=[]
  const jobs=Array.from({length:3},(_,i)=>({id:'br_'+i,title:String(70+i),batch:{id:'batch',command:'prepare'},referenceMode:'canvas-v1',references:[{assetId:'shared'},{assetId:'scene'+i}],promptParts:[{type:'text',text:'fixture'}]}))
  for(const job of jobs)locals.set(job.id,{jobId:job.id,canvasSessionURL:'https://www.doubao.com/chat/123'})
  const io=job=>({
    save:async local=>locals.set(job.id,structuredClone(local)),confirmActive:async()=>{},
    readReference:async()=>({mime:'image/png',base64:'AA=='}),
    report:async phase=>{events.push([job.id,phase]);if(phase==='prepared'||phase==='verified')job.batch.command='wait'},
    call:async(command,payload)=>{calls.push([job.id,command,payload]);if(command==='commit')assert.ok(jobs.every(j=>events.some(e=>e[0]===j.id&&e[1]==='verified')));return {ok:true,nodeId:'native-'+job.id,title:'视频',accepted:true}}
  })
  for(const job of jobs){for(let n=0;n<15&&job.batch.command!=='wait';n++)await advanceVideoPreparation(job,locals.get(job.id),io(job));assert.equal(job.batch.command,'wait')}
  assert.equal(calls.filter(c=>c[1]==='commit').length,0)
  for(const job of jobs){job.batch.command='verify';await advanceVideoPreparation(job,structuredClone(locals.get(job.id)),io(job));assert.equal(job.batch.command,'wait')}
  assert.equal(calls.filter(c=>c[1]==='commit').length,0)
  for(const job of jobs){job.batch.command='submit';await advanceVideoPreparation(job,structuredClone(locals.get(job.id)),io(job));await advanceVideoPreparation(job,locals.get(job.id),io(job))}
  assert.equal(calls.filter(c=>c[1]==='commit').length,3)
  for(const job of jobs){const own=calls.filter(c=>c[0]===job.id);assert.equal(own.filter(c=>c[1]==='create-node').length,1);assert.equal(own.filter(c=>c[1]==='rename-node').length,1);assert.equal(own.filter(c=>c[1]==='upload-reference').length,2);assert.equal(own.find(c=>c[1]==='rename-node')[2].job.title,job.title)}
})
test('definite barrier rejection allows retry; lost submission receipt never allows another click',async()=>{
 for(const definite of [true,false]){
  const job={id:'br_1',batch:{id:'batch',command:'submit'},references:[],title:'1'}
  let local={jobId:job.id,canvasNodeId:'native',targetReported:true,canvasSessionURL:'https://www.doubao.com/chat/123',videoStep:'submit',nameVerified:true},clicks=0
  const io={save:async v=>{local=v},confirmActive:async()=>{},call:async command=>{if(command==='commit')clicks++;return {ok:true}},report:async()=>{throw Object.assign(Error('lost'),{code:definite?60045:undefined})}}
  await assert.rejects(advanceVideoPreparation(job,local,io));assert.equal(clicks,0);assert.equal(!!local.intent,!definite)
  io.report=async()=>{}
  await advanceVideoPreparation(job,structuredClone(local),io)
  assert.equal(clicks,definite?1:0)
 }
})
test('switching jobs preserves unknown uploads, native identities and submit intents across restart',()=>{
 const a={id:'a',attempt:1,batch:{id:'batch'}},b={id:'b',attempt:1,batch:{id:'batch'}}
 const local={jobId:'a',attempt:1,canvasNodeId:'native-a',nodeCreateIntent:true,uploadIntent:1,nativeReferences:[{itemId:'ref-a'}],intent:true}
 const creation={jobId:'a',phase:'ready',sessionURL:'https://www.doubao.com/chat/123'}
 const saved=switchCheckpoint({currentJob:a,local,canvasCreation:creation},b)
 assert.equal(saved.local.jobId,'b');assert.equal(saved.canvasCreation,null)
 const restored=switchCheckpoint(JSON.parse(JSON.stringify(saved)),a)
 assert.deepEqual(restored.local,local);assert.deepEqual(restored.canvasCreation,creation)
 assert.equal(actionFor({...a,phase:'preparing',batch:{...a.batch,command:'wait'}},local),'observe')
 const ended=switchCheckpoint(restored,b,true)
 assert.equal(ended.batchCheckpoints['a:1'],undefined)
 const full=Object.fromEntries(Array.from({length:128},(_,i)=>['old'+i,{}]))
 assert.throws(()=>switchCheckpoint({batchCheckpoints:full},b),/preparation_storage/)
 const resumed=switchCheckpoint({currentJob:a,local:{...local,intent:false,errorCode:'page_changed'},canvasCreation:{errorCode:'page_changed'}},{...a,batch:{...a.batch,resume:1}})
 assert.equal(resumed.local.errorCode,'');assert.equal(resumed.local.canvasNodeId,'native-a')
})

test('finished cancelled-batch archives are reclaimed without evicting uncertain intents', async () => {
 const checkpoints=Object.fromEntries(Array.from({length:12},(_,i)=>[`${i}:1`,{batchId:'old',local:{jobId:String(i),attempt:1,intent:true}}]))
 let calls=0
 const result=await pruneBatchCheckpoints({batchCheckpoints:checkpoints},{id:'new',batch:{id:'new'}},async job=>{
  calls++
  if(job.id==='1')throw Error('unavailable')
  return {...job,phase:job.id==='2'?'attention':'stopped'}
 })
 assert.equal(calls,8);assert.equal(Object.keys(result).length,6)
 assert.equal(result['1:1'].local.intent,true);assert.equal(result['2:1'].local.intent,true)
 assert.equal(result['8:1'].local.intent,true)
})
