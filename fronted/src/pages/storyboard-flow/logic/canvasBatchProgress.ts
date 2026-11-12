import type { VideoBatch } from '../../../api/videoBatch'
import type { FlowGroup, FlowNode, NodeView, NodeRun } from './types'
import { videoGenerationProgress } from './videoGenerationProgress'
import { CANVAS_VIDEO_BATCH_MODE, CANVAS_VIDEO_BATCH_NOTICE, isCanvasVideoRef } from './videoExecutionAdapters'

export const batchStatusLabels:Record<string,string>={queued:'等待准备',dispatching:'受理中',preparing:'准备素材与提示词',prepared:'已准备，等待整批核对',verified:'已核对，等待发送',submitting:'正在发送',running:'生成中',done:'已完成',failed:'失败',cancelled:'已取消',review:'提交结果待核对',attention:'准备需要处理'}
export function batchExecution(nodes:FlowNode[]){
  if(nodes.some(n=>isCanvasVideoRef(n.model)))return nodes.every(n=>isCanvasVideoRef(n.model))?{mode:CANVAS_VIDEO_BATCH_MODE,issue:new Set(nodes.map(n=>n.model)).size>1?'画布协议批次请使用同一个执行连接':''}:{mode:'',issue:CANVAS_VIDEO_BATCH_NOTICE}
  const browser=nodes.length>0&&nodes.every(n=>n.model.startsWith('browser:'))
  const sources=new Set(nodes.map(n=>n.model.split(':')[1]))
  return {mode:browser?'doubao_prepare_all':'',issue:browser&&sources.size>1?'整批豆包任务请选择同一个个人连接，或全部使用网站账号池':''}
}
export function batchSummary(batch:VideoBatch){
  const count=(key:'prepared'|'verified'|'submitted')=>batch.items.filter(i=>i[key]).length
  const completed=batch.items.filter(i=>i.status==='done').length
  if(batch.mode===CANVAS_VIDEO_BATCH_MODE)return `完成 ${completed}/${batch.items.length} · 准备或生成 ${batch.items.filter(i=>['running','dispatching','preparing'].includes(i.status)).length} · 等待 ${batch.items.filter(i=>i.status==='queued').length} · 待处理 ${batch.items.filter(i=>['attention','review'].includes(i.status)).length} · 失败 ${batch.items.filter(i=>i.status==='failed').length}`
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
// 批次正在派发或执行时才把整张画布视为运行中；暂停或只剩待核对项时不锁住画布其他操作。
export function batchOccupiesCanvas(batch:VideoBatch){
  return batch.status==='running'||batch.items.some(i=>['running','dispatching','submitting'].includes(i.status))
}
// 与后端 batchExecuting 一致：运行中、暂停或仍有项在派发/执行时，画布其他任务不能单独提交。
export function batchBlocksRuns(batch:VideoBatch){
  return ['running','paused'].includes(batch.status)||batch.items.some(i=>['running','dispatching','submitting'].includes(i.status))
}
// 已取消/完成的批次中仍在等待核对的项；可结束本站等待，不重新生成。
export function batchPendingReview(batch:VideoBatch|null){
  return batch&&!['running','paused'].includes(batch.status)?batch.items.filter(i=>i.status==='review'&&!i.stopRequested):[]
}
export function batchFailureStates(batch:VideoBatch,nodes:FlowNode[],lastRun?:{id:string;startedAt?:string;states:Record<string,NodeRun>}):Record<string,NodeRun>{
  if(batch.mode!=='doubao_prepare_all'&&batch.mode!==CANVAS_VIDEO_BATCH_MODE)return {}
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
  if(batch.mode!=='doubao_prepare_all'&&batch.mode!==CANVAS_VIDEO_BATCH_MODE){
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
    // 与后端 batchExecuting 一致：只剩待核对项的已结束批次不阻止其他视频任务单独运行。
    if(!item||['done','failed','cancelled'].includes(item.status))return node.role==='video'&&batchBlocksRuns(batch)?{...node,runDisabled:true}:node
    const ownAttention=['review','attention'].includes(item.status)||item.status==='preparing'&&!!item.message
    const paused=ownAttention||batch.status==='paused'&&!item.submitted
    const progress=item.progress?videoGenerationProgress({status:'running',output:'',tokens:0,durationMs:0,videoProgress:item.progress},'running'):undefined
    const canvas=batch.mode===CANVAS_VIDEO_BATCH_MODE
    const label=item.stopRequested?'正在结束此项':ownAttention&&!item.submitted?'准备需要处理':canvas?progress?.label||'视频生成中':batchStatusLabels[item.status]||'批量排队中'
    const message=item.message||(paused&&!ownAttention?'批次已暂停，本项进度已保留；处理待核对任务后可继续':batch.mode===CANVAS_VIDEO_BATCH_MODE?'等待原会话名额；已受理任务分别同步进度和成片':'整批素材、提示词和名称核对完成后自动发送')
    return {...node,runDisabled:true,statusCls:paused?'stIdle':item.submitted?'stRunning':'stQueued',statusText:label,
      videoPaused:paused,videoStopLabel:item.stopRequested?undefined:item.submitted?'结束本站等待':'取消此项',videoProgress:progress?.value,videoProgressLabel:progress?.label||label,videoProgressKind:progress?.kind,
      submissionFeedback:(canvas||item.submitted)&&!paused?undefined:{label,message}}
  })
}

const itemTerminal=(status:string)=>['done','failed','cancelled'].includes(status)
// 正在处理的批次中尚未结束的任务；这些任务不能被批量修改。
export function batchActiveNodeIds(batch:VideoBatch|null,locked:boolean){
  return new Set(batch&&locked?batch.items.filter(i=>!itemTerminal(i.status)).map(i=>i.nodeId):[])
}
// 分组标题栏使用的简短状态，完整统计放在悬停提示里。
export function batchShortStatus(batch:VideoBatch){
  const review=batchPendingReview(batch).length
  if(review)return `待核对 ${review}`
  const remaining=batch.items.filter(i=>i.status!=='cancelled'),done=remaining.filter(i=>i.status==='done').length
  const attention=remaining.some(i=>['attention','review'].includes(i.status))
  const state=batch.status==='paused'?(attention?'需处理':'已暂停'):batch.mode==='doubao_prepare_all'&&!remaining.some(i=>i.submitted)?'准备中':'生成中'
  return `${state} ${done}/${remaining.length}`
}
export interface BatchGroupAction { active:boolean; status:string; hint:string; sendBlocked:boolean; sendHint:string; canPause:boolean; canResume:boolean; canCancel:boolean; reviewCount:number }
export function batchGroupActions(groups:FlowGroup[],byId:ReadonlyMap<string,FlowNode>,batch:VideoBatch|null,locked:boolean){
  const video=(id:string)=>{const node=byId.get(id);return node?.role==='video'&&!node.mediaDisplayOnly}
  return new Map(groups.filter(g=>g.nodeIds.some(video)).map(g=>{
    const active=!!batch&&locked&&batch.items.some(item=>g.nodeIds.includes(item.nodeId))
    const issue=batchExecution(g.nodeIds.flatMap(id=>{const n=byId.get(id);return n&&video(id)?[n]:[]})).issue
    const unsupported=!!issue
    const sendBlocked=unsupported||locked&&!active,review=batchPendingReview(batch)
    const action:BatchGroupAction={active,status:active&&batch?batchShortStatus(batch):'',
      hint:active&&batch?batchSummary(batch)+(review.length?` · ${review.length} 项提交结果待核对，可「结束等待」`:''):'设置本批次的提示词、模型、参数与参考图',
      sendBlocked,sendHint:unsupported?issue:sendBlocked?(review.length?`上一批有 ${review.length} 项提交结果待核对；在本批次「设置」窗口底部结束等待后即可发送`:'画布上另一个批次正在处理，完成或取消后才能发送本批次'):'检查本批次的任务并一次提交',
      canPause:active&&batch?.status==='running',canResume:active&&batch?.status==='paused',canCancel:active&&!!batch&&['running','paused'].includes(batch.status),
      reviewCount:active?review.filter(item=>g.nodeIds.includes(item.nodeId)).length:0}
    return [g.id,action] as const
  }))
}
