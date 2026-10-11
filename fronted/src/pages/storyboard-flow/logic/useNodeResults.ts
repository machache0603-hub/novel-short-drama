import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type KeyboardEvent } from 'react'
import { fetchHistoryRun, fetchRunHistory, fetchRunOutputs, getWorkflow, type ApiRun } from '../../../api/workflow'
import type { FlowNode, FlowEdge, NodeRun } from './types'
import { collectNodeResults, resultFromRun, type NodeResult } from './nodeResults'

interface Viewer { workflowId:string; nodeId:string; currentId:string; title:string; items:NodeResult[]; index:number; loading:boolean; error:string; anchor:{left:number;top:number;width:number;height:number} }
export function useNodeResults(workflowId:string,nodes:FlowNode[],edges:FlowEdge[],runId:string,states:Record<string,NodeRun>,runStatus:string, actions:{adopt:(id:string,item:NodeResult)=>void;add:(id:string,item:NodeResult)=>void}) {
 const [archive,setArchive]=useState<{id:string;runs:ApiRun[];error:string}>({id:'',runs:[],error:''})
 const [viewer,setViewer]=useState<Viewer|null>(null)
 const [reload,setReload]=useState(0)
 const request=useRef(0)
 const invalidate=useCallback(()=>{request.current++},[])
 const trigger=useRef<HTMLElement|null>(null)
 const panel=useRef<HTMLElement|null>(null)
 useEffect(()=>{
  if(!workflowId || runStatus==='running')return
  let active=true
  async function load(){
   try {
    const list=await fetchRunHistory(workflowId)
    const runs=await Promise.all(list.map(item=>fetchHistoryRun(workflowId,item.id)))
    if(active)setArchive(previous=>({id:workflowId,runs:[...new Map([...(previous.id===workflowId?previous.runs:[]),...runs].map(run=>[run.id,run])).values()].sort((a,b)=>b.startedAt.localeCompare(a.startedAt)),error:''}))
   } catch {if(active)setArchive(previous=>({id:workflowId,runs:previous.id===workflowId?previous.runs:[],error:'历史记录加载失败，请重试'}))}
  }
  void load()
  return ()=>{active=false}
 },[workflowId,runId,runStatus,reload])
 useEffect(()=>{
  const timer=window.setTimeout(()=>setViewer(null),0)
  return()=>{window.clearTimeout(timer);invalidate()}
 },[workflowId,invalidate])
 const results=useMemo(()=>collectNodeResults(nodes,edges,archive.id===workflowId?archive.runs:[],runId,states),[nodes,edges,archive,workflowId,runId,states])
 const shown=viewer?.workflowId===workflowId?viewer:null
 async function select(base:Viewer,index:number){
  if(index<0||index>=base.items.length)return
  const item=base.items[index], version=++request.current
  setViewer({...base,index,loading:!!item.truncated,error:''})
  if(!item.truncated||!item.runId)return
  try{
   const detail=await getWorkflow(workflowId,true)
   const stored=detail.workflow.nodes.find(node=>node.id===item.nodeId)?.resultHistory?.find(result=>result.id===item.id)
   const state=stored?.state ?? (await fetchRunOutputs(workflowId,item.runId,[item.nodeId]))[item.nodeId]
   if(!state)throw new Error('该版本的完整记录已不可用')
   const full=resultFromRun(item.nodeId,item.runId,item.createdAt,state)
   if(version===request.current)setViewer({...base,index,loading:false,error:'',items:base.items.map((old,i)=>i===index?full:old)})
  }catch(e){if(version===request.current)setViewer({...base,index,loading:false,error:e instanceof Error?e.message:'读取版本失败'})}
 }
 function open(event:MouseEvent,id:string){
  event.stopPropagation(); trigger.current=event.currentTarget as HTMLElement
  const rect=event.currentTarget.closest('[data-node-id]')?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect()
  const items=results.get(id) ?? []
  const own=items.findLastIndex(item=>item.nodeId===id)
  const node=nodes.find(n=>n.id===id)
  const currentImage=items.findIndex(item=>item.id===(node?.role==='image'?node.imageCurrentId:node?.resultCurrentId))
  const index=currentImage>=0?currentImage:own>=0?own:Math.max(0,items.length-1)
  const base:Viewer={workflowId,nodeId:id,currentId:node?.role==='image' ? node.imageCurrentId ?? '' : node?.resultCurrentId || items[own]?.id || '',title:node?.title ?? '任务结果',items,index,loading:false,error:archive.error,anchor:{left:rect.left,top:rect.top,width:rect.width,height:rect.height}}
  if(items.length)void select(base,index);else setViewer(base)
 }
 function close(){request.current++;setViewer(null);trigger.current?.focus({preventScroll:true})}
 useEffect(()=>{
  if(!shown)return
  const onEscape=(event:globalThis.KeyboardEvent)=>{
   if(event.key!=='Escape' || document.fullscreenElement)return
   event.preventDefault();event.stopImmediatePropagation();request.current++;setViewer(null);trigger.current?.focus({preventScroll:true})
  }
  document.addEventListener('keydown',onEscape,true)
  return()=>document.removeEventListener('keydown',onEscape,true)
 },[shown])
 function previous(){if(shown?.items.length)void select(shown,(shown.index-1+shown.items.length)%shown.items.length)}
 function next(){if(shown?.items.length)void select(shown,(shown.index+1)%shown.items.length)}
 function retry(){setReload(n=>n+1);if(shown?.items.length)void select(shown,shown.index);else close()}
 function onKeyDown(event:KeyboardEvent){
  event.stopPropagation()
  if(document.fullscreenElement)return
  if(event.key==='Escape'){event.preventDefault();close()}
  if(!(event.target instanceof HTMLInputElement) && !shown?.loading){if(event.key==='ArrowLeft'){event.preventDefault();previous()}if(event.key==='ArrowRight'){event.preventDefault();next()}}
  if(event.key==='Tab'){
   const els=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),summary,video[controls],[tabindex="0"]'))
   const first=els[0],last=els.at(-1)
   if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
   else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
  }
 }
 const setPanelEl=useCallback((el:HTMLElement|null)=>{
  panel.current=el
  if(!el)return
  const width=Math.min(Math.max(280, (trigger.current?.closest('[data-node-id]')?.getBoundingClientRect().width ?? 480)+40),window.innerWidth-32)
  // Keep the expanded result near its source card without overflowing the viewport.
  const anchor=trigger.current?.closest('[data-node-id]')?.getBoundingClientRect()
  el.style.width=`${width}px`
  el.style.left=`${Math.max(16,Math.min(window.innerWidth-width-16,(anchor?.left ?? 16)+(anchor?.width ?? width)/2-width/2))}px`
  el.style.top=`${Math.max(16,Math.min(window.innerHeight-el.offsetHeight-16,(anchor?.top ?? 48)-20))}px`
  el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true})
 },[])
 useLayoutEffect(()=>{
  const position=()=>{
   const el=panel.current
   if(!el)return
   const width=Math.min(Math.max(280, (trigger.current?.closest('[data-node-id]')?.getBoundingClientRect().width ?? 480)+40),window.innerWidth-32)
   const anchor=trigger.current?.closest('[data-node-id]')?.getBoundingClientRect()
   el.style.width=`${width}px`
   el.style.left=`${Math.max(16,Math.min(window.innerWidth-width-16,(anchor?.left ?? 16)+(anchor?.width ?? width)/2-width/2))}px`
   el.style.top=`${Math.max(16,Math.min(window.innerHeight-el.offsetHeight-16,(anchor?.top ?? 48)-20))}px`
  }
  position();window.addEventListener('resize',position)
  const observer=new ResizeObserver(position)
  if(panel.current)observer.observe(panel.current)
  return()=>{window.removeEventListener('resize',position);observer.disconnect()}
 },[shown])
 function onBackdrop(event:MouseEvent){if(event.target===event.currentTarget)close()}
 async function copy(){if(!shown)return;const item=shown.items[shown.index];try{await navigator.clipboard.writeText(item.output||item.prompt||'')}catch{setViewer({...shown,error:'复制失败，请手动选择文本复制'})}}
 function adopt(){if(!shown || shown.loading || runStatus==='running' || nodes.find(n=>n.id===shown.nodeId)?.imageGeneration?.status==='running')return;const item=shown.items[shown.index];if(!item)return;actions.adopt(shown.nodeId,item);setViewer({...shown,currentId:item.id})}
 function add(){if(!shown || shown.loading || runStatus==='running')return;const item=shown.items[shown.index];if(item)actions.add(shown.nodeId,item)}
 const active=shown?.items[shown.index]
 return {results,viewer:shown,active,adopt,add,isCurrent:!!active && active.id===shown?.currentId,disabled:runStatus==='running' || nodes.find(n=>n.id===shown?.nodeId)?.imageGeneration?.status==='running',modelLabel:active?.model?.split(':').at(-1),parameterLabel:resultParameters(active),ready:archive.id===workflowId,error:archive.id===workflowId?archive.error:'',open,close,previous,next,retry,onBackdrop,onKeyDown,setPanelEl,copy}
}
export type NodeResultsController=ReturnType<typeof useNodeResults>

function resultParameters(result?:NodeResult){
 const p=result?.params
 if(!p)return ''
 return [p.aspectRatio,p.resolution,p.durationSec!=null?`${p.durationSec} 秒`:null,p.mode==='omni'?'全能参考':p.mode==='frames'?'首尾帧':p.mode==='first'?'首帧':p.mode==='text'?'文生视频':null,p.seed!=null?`Seed ${p.seed}`:null].filter(Boolean).join(' · ')
}
