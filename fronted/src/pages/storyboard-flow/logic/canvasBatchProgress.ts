import type { VideoBatch } from '../../../api/videoBatch'
import type { FlowNode, NodeView, NodeRun } from './types'
import { videoGenerationProgress } from './videoGenerationProgress'

export const batchStatusLabels:Record<string,string>={queued:'等待准备',dispatching:'受理中',preparing:'准备素材与提示词',prepared:'已准备，等待整批核对',verified:'已核对，等待发送',submitting:'正在发送',running:'生成中',done:'已完成',failed:'失败',cancelled:'已取消',review:'提交结果待核对',attention:'准备需要处理'}
export function batchExecution(nodes:FlowNode[]){
  const browser=nodes.length>0&&nodes.every(n=>n.model.startsWith('browser:'))
  const sources=new Set(nodes.map(n=>n.model.split(':')[1]))
  return {mode:browser?'doubao_prepare_all':'',issue:browser&&sources.size>1?'整批豆包任务请选择同一个个人连接，或全部使用网站账号池':''}
}
export function batchSummary(batch:VideoBatch){
  const count=(key:'prepared'|'verified'|'submitted')=>batch.items.filter(i=>i[key]).length
  const completed=batch.items.filter(i=>i.status==='done').length
  if(batch.mode==='doubao_prepare_all'){
    const remaining=batch.items.filter(i=>i.status!=='cancelled'),cancelled=batch.items.length-remaining.length
    const attention=remaining.filter(i=>['attention','review'].includes(i.status)).length,retries=batch.items.reduce((sum,i)=>sum+(i.retries||0),0)
    const preparing=remaining.filter(i=>i.status==='preparing'&&!i.prepared).length,waiting=remaining.filter(i=>['queued','dispatching'].includes(i.status)).length
    return `已准备 ${remaining.filter(i=>i.prepared).length}/${remaining.length} · 正在准备 ${preparing} 项 · 等待 ${waiting} 项 · 核对 ${remaining.filter(i=>i.verified).length} · 已发送 ${count('submitted')} · 完成 ${completed}${attention?` · 待处理 ${attention}`:''}${cancelled?` · 已取消 ${cancelled}`:''}${retries?` · 自动重试 ${retries} 次`:''}`
  }
  return `完成 ${completed}/${batch.items.length} · 等待 ${batch.items.filter(i=>i.status==='queued').length} · 失败 ${batch.items.filter(i=>i.status==='failed').length}`
}
export function batchTracksRuns(batch:VideoBatch){
  return ['running','paused'].includes(batch.status)||batch.items.some(i=>['running','dispatching','submitting','review'].includes(i.status))
}
export function batchFailureStates(batch:VideoBatch,nodes:FlowNode[],lastRun?:{id:string;startedAt?:string;states:Record<string,NodeRun>}):Record<string,NodeRun>{
  if(batch.mode!=='doubao_prepare_all')return {}
  const since=Date.parse(batch.createdAt),byId=new Map(nodes.map(n=>[n.id,n]))
  return Object.fromEntries(batch.items.flatMap(item=>{
    if(!['failed','cancelled'].includes(item.status))return []
    const node=byId.get(item.nodeId)
    if(!node)return []
    if(lastRun&&!batch.items.some(i=>i.runId===lastRun.id)&&lastRun.states[item.nodeId]&&Date.parse(lastRun.startedAt??'')>=since)return []
    if(node.resultHistory?.some(r=>r.runId!==item.runId&&Date.parse(r.createdAt)>=since))return []
    return [[item.nodeId,item.status==='cancelled'?{status:'skipped',output:'',tokens:0,durationMs:0}:{status:'failed',output:'',tokens:0,durationMs:0,error:item.message||'视频生成失败，请查看本批任务记录'}]]
  }))
}
export function batchNodeViews(nodes:NodeView[],batch:VideoBatch|null,locked:boolean):NodeView[]{
  if(!batch||!locked)return nodes
  if(batch.mode!=='doubao_prepare_all'){
    const waiting=batch.items.filter(i=>i.status==='queued'),positions=new Map(waiting.map((i,index)=>[i.nodeId,index+1]))
    return nodes.map(node=>{
      const position=positions.get(node.id)
      if(position)return {...node,runDisabled:true,statusCls:'stQueued',statusText:'等待生成',submissionFeedback:{label:batch.status==='paused'?'批次已暂停':'批量排队中',message:`等待生成 · 第 ${position}/${waiting.length} 项`}}
      return node.role==='video'?{...node,runDisabled:true}:node
    })
  }
  const items=new Map(batch.items.map(i=>[i.nodeId,i]))
  return nodes.map(node=>{
    const item=items.get(node.id)
    if(!item||['done','failed','cancelled'].includes(item.status))return node.role==='video'?{...node,runDisabled:true}:node
    const ownAttention=['review','attention'].includes(item.status)||item.status==='preparing'&&!!item.message
    const paused=ownAttention||batch.status==='paused'&&!item.submitted
    const progress=item.progress?videoGenerationProgress({status:'running',output:'',tokens:0,durationMs:0,videoProgress:item.progress},'running'):undefined
    const label=item.stopRequested?'正在结束此项':ownAttention&&!item.submitted?'准备需要处理':batchStatusLabels[item.status]||'批量排队中'
    const message=item.message||(paused&&!ownAttention?'批次已暂停，本项进度已保留；处理待核对任务后可继续':'整批素材、提示词和名称核对完成后自动发送')
    return {...node,runDisabled:true,statusCls:paused?'stIdle':item.submitted?'stRunning':'stQueued',statusText:label,
      videoPaused:paused,videoStopLabel:item.stopRequested?undefined:item.submitted?'结束本站等待':'取消此项',videoProgress:progress?.value,videoProgressLabel:progress?.label||label,videoProgressKind:progress?.kind,
      submissionFeedback:item.submitted&&!paused?undefined:{label,message}}
  })
}
