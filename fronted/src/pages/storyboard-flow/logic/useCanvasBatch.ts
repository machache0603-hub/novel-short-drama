import { useEffect, useMemo, useRef, useState } from 'react'
import { controlVideoBatch, getVideoBatch, submitVideoBatch, type VideoBatch, type VideoBatchAction } from '../../../api/videoBatch'
import type { ApiVideoModel } from '../../../api/workflow'
import type { FlowNode, FlowEdge, FlowGroup, NodeAttachment, VideoParams } from './types'
import { useStableEvent } from './useStableEvent'
import { batchCost, batchHasResult, batchNames, batchNodeIssue, createBatchNodes, mergeBatchReferences, patchBatchSettings } from './canvasBatch'
import { useBatchPromptImport } from './useBatchPromptImport'
import { currentImage } from './imageTask'
import { changeVideoMode, currentVideoMode, videoModes } from './videoModes'
import { videoModelSelectLabels } from './videoModels'
import { fillVideoDefaults } from './videoDefaults'
import { ApiError } from '../../../api/http'
import { batchExecution, batchGroupActions, batchStatusLabels, batchSummary, batchActiveNodeIds, batchPendingReview } from './canvasBatchProgress'
import { useBatchPreferences } from './useBatchPreferences'
import { defaultBatchPreferences } from './batchPreferences'
import { batchControlConfirmed, batchControlMessage, reconcileBatchControl, type BatchControlIntent } from './canvasBatchControl'

function errMsg(error:unknown,fallback:string){return error instanceof ApiError?error.message:error instanceof Error?error.message:fallback}

interface Options {
  workflowId:string; userId?:number; enabled:boolean; nodes:FlowNode[]; edges:FlowEdge[]; groups:FlowGroup[]; models:ApiVideoModel[]
  readGraph:()=>{nodes:FlowNode[];edges:FlowEdge[];groups:FlowGroup[]}
  seed:()=>FlowNode; makeId:()=>string; center:()=>{worldX:number;worldY:number}
  append:(nodes:FlowNode[],group:FlowGroup)=>void; update:(transform:(nodes:FlowNode[])=>FlowNode[])=>void
  save:()=>Promise<boolean>; flush:()=>void; onBatch:(batch:VideoBatch)=>void; locate:(id:string)=>void
}
export function useCanvasBatch(options:Options){
  const [opened,setOpened]=useState(false)
  // create：右键画布新建批量任务；group：某个批次分组自己的设置与发送。
  const [scope,setScope]=useState<'create'|'group'>('create')
  const [groupId,setGroupId]=useState(''),[unchecked,setUnchecked]=useState<Set<string>>(()=>new Set())
  const byId=useMemo(()=>new Map(options.nodes.map(n=>[n.id,n])),[options.nodes])
  const groupNodes=(options.groups.find(g=>g.id===groupId)?.nodeIds??[]).flatMap(id=>{const node=byId.get(id);return node?[node]:[]})
  const preferences=useBatchPreferences(options.userId,options.workflowId,groupId,groupNodes,options.enabled)
  const {count,start,prefix,columns,modelRef,params,retryTarget}=preferences.value
  const referenceIds=new Set(preferences.value.referenceIds)
  const setCount=(count:number)=>preferences.patch({count}),setStart=(start:string)=>preferences.patch({start}),setPrefix=(prefix:string)=>preferences.patch({prefix}),setColumns=(columns:number)=>preferences.patch({columns}),setRetryTarget=(value:number)=>{preferences.patch({retryTarget:Number.isFinite(value)?Math.min(100,Math.max(0,Math.trunc(value))):1});setConfirm(false)}
  const [regenerate,setRegenerate]=useState(false),[confirm,setConfirm]=useState(false)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[failure,setFailure]=useState('')
  const importer=useBatchPromptImport(`${options.workflowId}:${groupId}`,opened,()=>{setFailure('');setMessage('');setConfirm(false)},{value:preferences.value.rules,patch:patch=>preferences.patch(previous=>({...previous,rules:{...previous.rules,...patch}}))})
  const {text,setText,parsed}=importer
  const [overwrite,setOverwrite]=useState(false),[preview,setPreview]=useState<'tasks'|'import'>('tasks')
  const [syncError,setSyncError]=useState('')
  const [controlError,setControlError]=useState(''),controlIntent=useRef<BatchControlIntent|null>(null)
  const [stored,setStored]=useState<{workflowId:string;batch:VideoBatch|null}>({workflowId:'',batch:null})
  const origin=useRef<{worldX:number;worldY:number}|null>(null)
  const epoch=useRef(0),working=useRef(false),submission=useRef<{workflowId:string;id:string;ids:string[];regenerate:boolean;previousId:string;mode:string;retryTarget:number}|null>(null)
  const revision=useRef(0),confirmed=useRef<{workflowId:string;batch:VideoBatch|null}>({workflowId:'',batch:null})
  const latest=useStableEvent(()=>options)
  const accept=useStableEvent((data:VideoBatch|null,wf:string)=>{
    if(latest().workflowId!==wf)return
    const batch=data?.id?data:null
    const previous=confirmed.current
    if(previous.workflowId===wf&&previous.batch?.id===batch?.id&&previous.batch&&batch&&previous.batch.version>batch.version)return
    confirmed.current={workflowId:wf,batch}
    const intent=controlIntent.current
    if(intent?.workflowId===wf&&batchControlConfirmed(batch,intent)){controlIntent.current=null;setControlError('');setMessage(batchControlMessage(intent.action))}
    if(batch?.id===submission.current?.id)submission.current=null
    setStored(previous=>previous.workflowId===wf&&previous.batch?.id===batch?.id&&previous.batch?.version===batch?.version?previous:{workflowId:wf,batch})
    if(batch)options.onBatch(batch)
  })
  useEffect(()=>{
    if(!options.enabled||!options.workflowId)return
    const wf=options.workflowId;let cancelled=false,loading=false,controller:AbortController|undefined
    const poll=async()=>{
      if(loading||working.current)return;loading=true
      const requestRevision=revision.current
      controller=new AbortController();const timeout=window.setTimeout(()=>controller?.abort(),10000)
      try{const result=await getVideoBatch(wf,controller.signal);if(!cancelled&&revision.current===requestRevision){accept(result,wf);setSyncError('')}}catch{if(!cancelled&&revision.current===requestRevision)setSyncError('批次状态暂时无法读取，正在重连；请勿重复提交生成')}finally{window.clearTimeout(timeout);loading=false}
    }
    void poll();const timer=window.setInterval(()=>{void poll()},3000)
    return()=>{cancelled=true;window.clearInterval(timer);controller?.abort()}
  },[options.enabled,options.workflowId,accept])
  const batch=stored.workflowId===options.workflowId?stored.batch:null
  const loaded=stored.workflowId===options.workflowId
  const locked=!!batch&&(['running','paused'].includes(batch.status)||batch.items.some(i=>['running','dispatching','submitting'].includes(i.status)||['doubao_prepare_all','canvas_protocol_batch'].includes(batch.mode??'')&&i.status==='review'))
  const config={count,start,prefix,columns}
  let names:string[]=[],creationError=''
  try{names=batchNames(config)}catch(error){creationError=(error as Error).message}
  creationError ||= text.trim() ? importer.pending ? '正在分析分段，请稍候' : parsed.error || (parsed.prompts.length&&parsed.prompts.length!==count?`识别到 ${parsed.prompts.length} 条提示词，需要 ${count} 条`:'') : ''
  const group=scope==='group'?options.groups.find(g=>g.id===groupId):undefined
  const scopeIds=group?.nodeIds??[]
  const targets=scopeIds.flatMap(id=>{const n=byId.get(id);return n?.role==='video'&&!n.mediaDisplayOnly?[n]:[]})
  const chosen=targets.filter(n=>!unchecked.has(n.id))
  const importTargets=chosen.filter(n=>overwrite||!(n.videoInputOverride??n.input).trim())
  const selectedModel=options.models.find(m=>m.ref===modelRef)
  const mode=currentVideoMode(selectedModel,params),modes=videoModes(selectedModel)
  const references=options.nodes.flatMap(n=>{const image=n.role==='image'?currentImage(n):undefined;return image?[{nodeId:n.id,title:n.title,attachment:image.attachment}]:[]})
  const common=references.filter(r=>referenceIds.has(r.nodeId)).map(r=>r.attachment as NodeAttachment)
  const rows=targets.map(n=>({id:n.id,title:n.title,selected:!unchecked.has(n.id),prompt:n.videoInputOverride??n.input,issue:batchNodeIssue(n,options.models.find(m=>m.ref===n.model),options.nodes,options.edges),completed:batchHasResult(n)}))
  const pending=chosen.filter(n=>regenerate||!batchHasResult(n))
  const execution=batchExecution(pending)
  const issues=rows.filter(r=>r.selected&&(!r.completed||regenerate)&&r.issue)
  const estimate=batchCost(pending,options.models)
  const statusLabels=batchStatusLabels
  const summary=batch?batchSummary(batch):''
  const groupActions=useMemo(()=>batchGroupActions(options.groups,byId,batch,locked),[options.groups,byId,batch,locked])
  const activeIds=batchActiveNodeIds(batch,locked)
  const chosenActive=chosen.some(n=>activeIds.has(n.id))

  function reset(){epoch.current++;revision.current++;setOpened(false);setScope('create');setGroupId('');setUnchecked(new Set());importer.reset();setPreview('tasks');setMessage('');setFailure('');setSyncError('');setControlError('');controlIntent.current=null;setConfirm(false);submission.current=null}
  function open(at?:{worldX:number;worldY:number}){
    if(!options.enabled)return
    origin.current=at??null
    setScope('create');setGroupId('');setUnchecked(new Set());setOpened(true);setPreview('import');setFailure('');setMessage('');setConfirm(false)
  }
  function openGroup(id:string,send=false){
    if(!options.enabled||!options.groups.some(g=>g.id===id))return
    const action=groupActions.get(id)
    options.flush();setScope('group');setGroupId(id);setUnchecked(new Set());setOpened(true);setPreview('tasks');setFailure('');setMessage('');setConfirm(send&&!locked&&!action?.sendBlocked)
  }
  // 分组工具栏的暂停/继续/取消只作用于包含本分组任务的当前批次。
  async function groupControl(id:string,action:Exclude<VideoBatchAction,'stop-item'>|'end-review'){
    if(!groupActions.get(id)?.active)return
    // 失败时打开本批次窗口展示核对结果；不会重新提交生成。
    if(!await (action==='end-review'?endReview():control(action)))openGroup(id)
  }
  // 结束已取消/完成批次中待核对项的本站等待，逐项沿用单项结束；不重新生成，网页已提交的生成不受影响。
  async function endReview(){
    for(const item of batchPendingReview(batch)){if(!await control('stop-item',item.nodeId))return false}
    setMessage('已结束待核对任务的本站等待；豆包网页中已提交的生成请在原网页查看')
    return true
  }
  function chooseModel(ref:string){
    const model=options.models.find(m=>m.ref===ref),capability=videoModes(model).find(m=>m.id===model?.defaultMode)??videoModes(model)[0]
    preferences.patch({modelRef:ref,params:fillVideoDefaults({mode:capability?.id,durationSec:capability?.durationDefault,resolution:capability?.resolutions[0],aspectRatio:capability?.aspectRatios?.[0],seed:null,generateAudio:null,cameraMovement:''},model)});setConfirm(false)
  }
  function editParams(patch:Partial<VideoParams>){preferences.patch(previous=>{const mode=patch.mode&&modes.find(m=>m.id===patch.mode);return {...previous,params:mode?changeVideoMode(previous.params,mode):{...previous.params,...patch}}});setConfirm(false)}
  function toggleReference(id:string){preferences.patch(previous=>{const next=new Set(previous.referenceIds);if(next.has(id))next.delete(id);else next.add(id);return {...previous,referenceIds:[...next]}})}
  function toggleNode(id:string){setUnchecked(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next});setConfirm(false)}
  function mutate(action:()=>void,creating=false){
    if(working.current)return
    // 只有正在处理的批次任务不能批量修改；其他分组与新建不受影响。
    if(!creating&&chosenActive){setFailure('本批次正在处理，请先暂停并取消尚未提交的任务，再批量修改');return}
    try{options.flush();action();setFailure('');setConfirm(false)}catch(error){setFailure((error as Error).message)}
  }
  function create(){mutate(()=>{
    if(creationError)throw Error(creationError)
    let template=options.seed()
    if(modelRef)template=patchBatchSettings(template,modelRef,params)
    template=mergeBatchReferences(template,common)
    const center=origin.current??options.center(),result=createBatchNodes(config,template,options.readGraph().nodes,parsed.prompts,options.makeId,center.worldX,center.worldY)
    preferences.copyToGroup(result.group.id);options.append(result.nodes,result.group);setScope('group');setGroupId(result.group.id);setUnchecked(new Set());setPreview('tasks');setMessage(`已在画布创建 ${result.nodes.length} 个视频任务：${names[0]}～${names.at(-1)}；之后可在分组标题栏设置或发送`)
  },true)}
  function importPrompts(){mutate(()=>{
    if(importer.pending)throw Error('正在分析分段，请稍候')
    if(parsed.error)throw Error(parsed.error)
    const destination=chosen.filter(n=>overwrite||!(n.videoInputOverride??n.input).trim())
    if(!destination.length)throw Error('没有需要填入提示词的任务；可勾选“覆盖已有提示词”')
    if(parsed.prompts.length!==destination.length)throw Error(`识别到 ${parsed.prompts.length} 条提示词，需要 ${destination.length} 条，未修改任何任务`)
    const contents=new Map(destination.map((n,i)=>[n.id,parsed.prompts[i]]))
    options.update(nodes=>nodes.map(n=>contents.has(n.id)?{...n,input:contents.get(n.id)!,instr:'',videoInputOverride:contents.get(n.id)!}:n))
    setMessage(`已按列表顺序导入 ${destination.length} 条提示词`)
    setPreview('tasks')
  })}
  function applySettings(){mutate(()=>{
    if(!selectedModel||!chosen.length)throw Error('请选择模型和要修改的任务')
    const selected=new Set(chosen.map(n=>n.id))
    options.update(nodes=>nodes.map(n=>selected.has(n.id)?patchBatchSettings(n,modelRef,params):n));setMessage(`已统一设置 ${selected.size} 个任务的模型和参数`)
  })}
  function applyReferences(){mutate(()=>{
    if(!common.length||!chosen.length)throw Error('请选择参考图和任务')
    const selected=new Set(chosen.map(n=>n.id));options.update(nodes=>nodes.map(n=>selected.has(n.id)?mergeBatchReferences(n,common):n));setMessage(`已为 ${selected.size} 个任务添加公共参考图，原参考图保留`)
  })}
  async function readFile(file?:File){
    if(!file)return;const ticket=epoch.current
    if(file.size>2*1024*1024){setFailure('提示词文件不能超过 2MiB');return}
    try{const content=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());if(ticket===epoch.current){setText(content);setPreview('import');setFailure('');setConfirm(false)}}catch{if(ticket===epoch.current)setFailure('文件不是有效的 UTF-8 文本，请另存为 UTF-8 后导入')}
  }
  function review(){options.flush();setFailure('');setConfirm(true)}
  async function submit(){
    if(working.current||locked||!loaded)return
    if(issues.length||!pending.length||pending.length>100){setFailure('请先补齐任务配置，每批选择 1～100 个待生成任务');return}
    if(execution.issue){setFailure(execution.issue);return}
    revision.current++;working.current=true;setBusy(true);setFailure('')
    const wf=options.workflowId,ticket=epoch.current
    try{
      if(!await options.save())throw Error('画布保存失败，尚未提交批次；请先重试保存')
      if(ticket!==epoch.current||latest().workflowId!==wf)return
      const ids=pending.map(n=>n.id)
      // 响应不明确时保留同一提交意图；再次点击复用编号，刷新先核对服务端批次。
      if(!submission.current||submission.current.workflowId!==wf||submission.current.ids.join()!==ids.join()||submission.current.regenerate!==regenerate||submission.current.mode!==execution.mode||submission.current.retryTarget!==retryTarget)submission.current={workflowId:wf,id:crypto.randomUUID(),ids,regenerate,previousId:batch?.id??'',mode:execution.mode,retryTarget}
      const intent=submission.current
      const result=await submitVideoBatch(wf,intent.id,intent.ids,intent.regenerate,intent.previousId,intent.mode,intent.retryTarget)
      if(ticket===epoch.current){accept(result,wf);setConfirm(false);setMessage(intent.mode==='canvas_protocol_batch'?'已加入批量队列，按可用会话分别生成并保存成片':intent.mode?'已开始整批准备，全部核对完成后自动发送':'批次已加入队列，将按列表顺序生成')}
    }catch(error){if(ticket===epoch.current)setFailure(errMsg(error,'批次提交结果待确认，请刷新批次状态后检查，勿重新生成'))}finally{revision.current++;working.current=false;setBusy(false)}
  }
  async function control(action:VideoBatchAction,nodeId?:string){
    if(!batch||working.current)return false
    revision.current++;working.current=true;setBusy(true);setFailure('');setControlError('');const wf=options.workflowId,ticket=epoch.current
    const intent:BatchControlIntent={workflowId:wf,batchId:batch.id,version:batch.version,action,nodeId};controlIntent.current=intent
    try{
      const result=await reconcileBatchControl(intent,()=>controlVideoBatch(wf,batch.id,action,nodeId),()=>getVideoBatch(wf,AbortSignal.timeout(10000)))
      if(ticket!==epoch.current||latest().workflowId!==wf)return false
      if(result.batch)accept(result.batch,wf)
      setControlError(result.error)
      if(!result.error)setMessage(batchControlMessage(action))
      return !result.error
    }finally{revision.current++;working.current=false;setBusy(false)}
  }
  async function stopItem(nodeId:string){if(!await control('stop-item',nodeId))throw Error('请打开批量设置查看核对结果；不会重新提交生成。')}
  function resetSettings(){preferences.patch(defaultBatchPreferences());setConfirm(false);setMessage('已重置本分组的批量设置；画布任务和已导入提示词保留')}
  return {enabled:options.enabled,opened,open,openGroup,groupActions,execution,close:()=>{if(!working.current)setOpened(false)},reset,count,setCount,start,setStart,prefix,setPrefix,columns,setColumns,text,setText,overwrite,setOverwrite,importer,preview,setPreview,importTargets,changePromptText:(value:string)=>{setText(value);setPreview('import')},
    creationError,names,parsed,create,groupId,scope,groupName:group?.name??'',groupControl,endReview,reviewCount:batchPendingReview(batch).length,chosenActive,sendBlocked:locked&&!chosenActive,groupActive:scope==='group'&&!!groupActions.get(groupId)?.active,batchInGroup:!!batch&&!!group&&batch.items.some(i=>group.nodeIds.includes(i.nodeId)),rows,chosenCount:chosen.length,toggleNode,selectAll:()=>setUnchecked(new Set()),clearSelection:()=>setUnchecked(new Set(targets.map(n=>n.id))),
    modelRef,chooseModel,params,editParams,modelChoices:options.models.map(m=>({value:m.ref,label:videoModelSelectLabels(m).label,badge:videoModelSelectLabels(m).badge,disabled:m.ready===false})),mode,modes,
    references:references.map(r=>({...r,selected:referenceIds.has(r.nodeId)})),toggleReference,applyReferences,applySettings,importPrompts,readFile,
    retryTarget,setRetryTarget,regenerate,setRegenerate,confirm,cancelConfirm:()=>setConfirm(false),review,submit,pendingCount:pending.length,issues,estimate,busy,message,failure:failure||controlError||syncError,preferenceError:preferences.error,resetSettings,loaded,locked,batch,summary,statusLabels,control,stopItem,locate:(id:string)=>{if(!working.current){setOpened(false);options.locate(id)}},
  }
}
export type CanvasBatchController=ReturnType<typeof useCanvasBatch>
