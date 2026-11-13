import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type KeyboardEvent } from 'react'
import { fetchHistoryRun, fetchRunHistory, type ApiRun } from '../../../api/workflow'
import type { FlowNode, FlowEdge, NodeRun } from './types'
import { collectNodeResults, type NodeResult } from './nodeResults'
import { createNodeResultDetails, createResultMediaPreloader } from './nodeResultDetails'
import { useStableEvent } from './useStableEvent'
import type { VideoResultNavigation } from './videoResultNavigation'

interface Viewer { workflowId:string; nodeId:string; currentId:string; title:string; items:NodeResult[]; index:number; loading:boolean; error:string; inlineVideo:boolean; anchor:{left:number;top:number;width:number;height:number} }
export function useNodeResults(workflowId:string,nodes:FlowNode[],edges:FlowEdge[],runId:string,states:Record<string,NodeRun>,runStatus:string, actions:{adopt:(id:string,item:NodeResult)=>boolean;add:(id:string,item:NodeResult)=>void;canAdopt:boolean;isLocked?:(id:string)=>boolean}, historyIndexed = false, nodeRunIds?: ReadonlyMap<string,string>) {
 const [archive,setArchive]=useState<{id:string;runs:ApiRun[];error:string}>({id:'',runs:[],error:''})
 const [viewer,setViewer]=useState<Viewer|null>(null)
 const [reload,setReload]=useState(0)
 const request=useRef(0)
 const adopting=useRef<number|null>(null)
 const switching=useRef<number|null>(null)
 const retryIndex=useRef<number|null>(null)
 const actionState=useRef({workflowId,runStatus,nodes,actions})
 useLayoutEffect(()=>{actionState.current={workflowId,runStatus,nodes,actions}},[workflowId,runStatus,nodes,actions])
 const details=useMemo(()=>createNodeResultDetails(workflowId),[workflowId])
 const preloadMedia=useMemo(()=>createResultMediaPreloader(),[])
 const invalidate=useCallback(()=>{request.current++},[])
 const trigger=useRef<HTMLElement|null>(null)
 const panel=useRef<HTMLElement|null>(null)
 useEffect(()=>{
  if(!workflowId || runStatus==='running' || historyIndexed)return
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
 },[workflowId,runId,runStatus,reload,historyIndexed])
 useEffect(()=>{
  const timer=window.setTimeout(()=>setViewer(null),0)
  return()=>{window.clearTimeout(timer);invalidate()}
 },[workflowId,invalidate])
 const results=useMemo(()=>collectNodeResults(nodes,edges,archive.id===workflowId?archive.runs:[],runId,states,nodeRunIds),[nodes,edges,archive,workflowId,runId,states,nodeRunIds])
 const shown=viewer?.workflowId===workflowId && nodes.some(node=>node.id===viewer.nodeId)?viewer:null
 function select(base:Viewer,index:number){
  if(index<0||index>=base.items.length)return
  const items=base.items.map(details.read), item=items[index], version=++request.current
  setViewer({...base,items,index,loading:!!item.state?.outputTruncated,error:''})
  preloadMedia(items,index)
  if(item.state?.outputTruncated)void details.load(item).then(full=>{
   if(version!==request.current)return
   setViewer(current=>current?.workflowId===base.workflowId && current.items[current.index]?.id===item.id ? {...current,loading:false,error:'',items:current.items.map(old=>old.nodeId===item.nodeId && old.id===item.id ? full : old)} : current)
  }).catch(error=>{
   if(version===request.current)setViewer(current=>current ? {...current,loading:false,error:error instanceof Error?error.message:'读取版本失败'} : current)
  })
  // 未展示的旧版本正文和生成快照只在实际查看/采用时读取。
 }
 function open(event:MouseEvent,id:string){
  if(shown?.inlineVideo && shown.nodeId===id){event.stopPropagation();close();return}
  event.stopPropagation(); trigger.current=event.currentTarget as HTMLElement
  retryIndex.current=null
  const rect=event.currentTarget.closest('[data-node-id]')?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect()
  const items=(results.get(id) ?? []).map(details.read)
  const own=items.findLastIndex(item=>item.nodeId===id)
  const node=nodes.find(n=>n.id===id)
  const currentImage=items.findIndex(item=>item.id===(node?.role==='image'?node.imageCurrentId:node?.resultCurrentId))
  const index=currentImage>=0?currentImage:own>=0?own:Math.max(0,items.length-1)
  const base:Viewer={workflowId,nodeId:id,currentId:node?.role==='image' ? node.imageCurrentId ?? '' : node?.resultCurrentId || (states[id]?.status==='done' ? items[own]?.id : '') || '',title:node?.title ?? '任务结果',items,index,loading:false,error:!historyIndexed && archive.id===workflowId ? archive.error : '',inlineVideo:node?.role==='video',anchor:{left:rect.left,top:rect.top,width:rect.width,height:rect.height}}
  // 视频导航只需要已有版本清单，展开时读取当前或相邻快照会阻塞单版本历史。
  if(base.inlineVideo || !items.length){request.current++;setViewer(base)}else select(base,index)
 }
 function dismiss(){request.current++;setViewer(null)}
 function close(){dismiss();trigger.current?.focus({preventScroll:true})}
 const closeOutside=useStableEvent(dismiss)
 const inlineNodeId=shown?.inlineVideo?shown.nodeId:undefined
 useEffect(()=>{
  if(!inlineNodeId)return
  const outside=(event:Event)=>{
   if(event.target instanceof Element && event.target.closest(`[data-node-id="${CSS.escape(inlineNodeId)}"]`))return
   closeOutside()
  }
  document.addEventListener('pointerdown',outside,true)
  document.addEventListener('focusin',outside,true)
  return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',outside,true)}
 },[inlineNodeId,closeOutside])
 useEffect(()=>{
  if(!shown)return
  const onEscape=(event:globalThis.KeyboardEvent)=>{
   if(event.target instanceof Element && event.target.closest('[data-canvas-save-dialog]'))return
   if(event.key!=='Escape' || document.fullscreenElement)return
   event.preventDefault();event.stopImmediatePropagation();request.current++;setViewer(null);trigger.current?.focus({preventScroll:true})
  }
  document.addEventListener('keydown',onEscape,true)
  return()=>document.removeEventListener('keydown',onEscape,true)
 },[shown])
 async function switchVideo(index:number){
  if(!shown?.inlineVideo || shown.loading || !actions.canAdopt || runStatus==='running' || actions.isLocked?.(shown.nodeId) || switching.current===request.current)return
  const item=shown.items[index]
  if(!item || index===shown.index)return
  const version=++request.current
  switching.current=version;retryIndex.current=index
  setViewer({...shown,loading:true,error:''})
  try{
   const full=item.truncated?await details.load(item):item
   if(version!==request.current)return
   const latest=actionState.current
   if(latest.workflowId!==shown.workflowId || !latest.nodes.some(node=>node.id===shown.nodeId && node.role==='video'))return
   if(!latest.actions.canAdopt || latest.runStatus==='running' || latest.actions.isLocked?.(shown.nodeId))throw new Error('任务正在处理或为只读状态，暂时无法切换版本')
   if(!latest.actions.adopt(shown.nodeId,full))throw new Error('当前暂时无法切换视频版本，请稍后重试')
   retryIndex.current=null
   setViewer(current=>current?{...current,index,currentId:item.id,loading:false,error:'',items:current.items.map(old=>old.id===item.id && old.nodeId===item.nodeId?full:old)}:current)
  }catch(error){
   if(version===request.current)setViewer(current=>current?{...current,loading:false,error:error instanceof Error?error.message:'视频版本切换失败'}:current)
  }finally{if(switching.current===version)switching.current=null}
 }
 function previous(){if(shown?.items.length){const index=(shown.index-1+shown.items.length)%shown.items.length;if(shown.inlineVideo)void switchVideo(index);else select(shown,index)}}
 function next(){if(shown?.items.length){const index=(shown.index+1)%shown.items.length;if(shown.inlineVideo)void switchVideo(index);else select(shown,index)}}
 function retry(){
  if(shown?.inlineVideo){
   if(retryIndex.current!=null)void switchVideo(retryIndex.current)
   else{setReload(n=>n+1);setViewer(current=>current?{...current,error:''}:current)}
   return
  }
  setReload(n=>n+1);if(shown?.items.length)select(shown,shown.index);else close()
 }
 function onKeyDown(event:KeyboardEvent){
  event.stopPropagation()
  if(document.fullscreenElement)return
  if(event.key==='Escape'){event.preventDefault();close()}
  if(!(event.target instanceof HTMLInputElement)){if(event.key==='ArrowLeft'){event.preventDefault();previous()}if(event.key==='ArrowRight'){event.preventDefault();next()}}
  if(event.key==='Tab' && !shown?.inlineVideo){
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
  if(shown?.inlineVideo)return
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
 async function copy(){if(!shown || shown.items[shown.index]?.state?.outputTruncated)return;const item=shown.items[shown.index],version=request.current;try{await navigator.clipboard.writeText(item.output||item.prompt||'')}catch{if(version===request.current)setViewer(current=>current ? {...current,error:'复制失败，请手动选择文本复制'} : current)}}
 async function adopt(){
  if(!shown || !actions.canAdopt || runStatus==='running' || actions.isLocked?.(shown.nodeId) || nodes.find(n=>n.id===shown.nodeId)?.imageGeneration?.status==='running')return
  const item=shown.items[shown.index],version=request.current
  if(!item || item.state?.outputTruncated || adopting.current===version)return
  adopting.current=version
  setViewer(current=>current ? {...current,loading:true,error:''} : current)
  try{
   const full=item.truncated ? await details.load(item) : item
   if(version!==request.current)return
   const latest=actionState.current
   if(latest.workflowId!==shown.workflowId || !latest.actions.canAdopt || latest.runStatus==='running' || latest.actions.isLocked?.(shown.nodeId) || latest.nodes.find(node=>node.id===shown.nodeId)?.imageGeneration?.status==='running')return
   if(!latest.actions.adopt(shown.nodeId,full))return
   setViewer(current=>current ? {...current,currentId:item.id,items:current.items.map(old=>old.id===item.id && old.nodeId===item.nodeId?full:old)} : current)
  }catch(error){
   if(version===request.current)setViewer(current=>current ? {...current,error:error instanceof Error?error.message:'读取版本失败'} : current)
  }finally{if(adopting.current===version)adopting.current=null;if(version===request.current)setViewer(current=>current?{...current,loading:false}:current)}
 }
 function add(){if(!shown || shown.loading || runStatus==='running')return;const item=shown.items[shown.index];if(item)actions.add(shown.nodeId,item)}
 const active=shown?.items[shown.index]
 const ownLocked=!!shown && actions.isLocked?.(shown.nodeId)===true
 const videoNavigation:VideoResultNavigation|undefined=shown?.inlineVideo?{nodeId:shown.nodeId,index:shown.index,count:shown.items.length,loading:shown.loading,disabled:!actions.canAdopt || runStatus==='running' || ownLocked,error:shown.error,previous,next,retry,onKeyDown}:undefined
 return {results,viewer:shown,active,videoNavigation,adopt,add,isCurrent:!!active && active.id===shown?.currentId,disabled:!actions.canAdopt || !!shown?.loading || !!active?.state?.outputTruncated || runStatus==='running' || ownLocked || nodes.find(n=>n.id===shown?.nodeId)?.imageGeneration?.status==='running',copyDisabled:!!active?.state?.outputTruncated,ready:historyIndexed || archive.id===workflowId,error:!historyIndexed && archive.id===workflowId?archive.error:'',open,close,dismiss,previous,next,retry,onBackdrop,onKeyDown,setPanelEl,copy}
}
export type NodeResultsController=ReturnType<typeof useNodeResults>
