import type { VideoBatch, VideoBatchAction } from '../../../api/videoBatch'

export interface BatchControlIntent { workflowId:string; batchId:string; version:number; action:VideoBatchAction; nodeId?:string }
export function batchControlConfirmed(batch:VideoBatch|null,intent:BatchControlIntent){
  if(!batch||batch.id!==intent.batchId||batch.version<intent.version)return false
  if(intent.action==='stop-item')return batch.items.some(i=>i.nodeId===intent.nodeId&&['cancelled','done'].includes(i.status))
  if(intent.action==='cancel')return batch.status==='cancelled'&&batch.items.every(i=>i.submitted||['cancelled','done','failed'].includes(i.status))
  if(intent.action==='pause')return batch.status==='paused'||batch.status==='done'||batch.status==='cancelled'
  return batch.status==='running'||batch.status==='done'||batch.status==='cancelled'
}
export const batchControlMessage=(action:VideoBatchAction)=>({pause:'已暂停后续任务，已提交任务继续跟踪',resume:'已继续剩余任务',cancel:'已取消尚未提交的任务', 'stop-item':'已结束此项；其余未提交任务保持暂停，可继续剩余任务'}[action])

// A lost response is not proof of failure. Query the existing batch, never resubmit generation.
export async function reconcileBatchControl(intent:BatchControlIntent,send:()=>Promise<VideoBatch>,read:()=>Promise<VideoBatch|null>){
  try{return {batch:await send(),error:''}}
  catch(error){
    let batch:VideoBatch|null=null
    try{batch=await read()}catch{/* Polling keeps reconciling this same intent. */}
    return {batch,error:batchControlConfirmed(batch,intent)?'':`暂未确认操作结果，正在核对；可重试。${error instanceof Error?error.message:''}`}
  }
}
