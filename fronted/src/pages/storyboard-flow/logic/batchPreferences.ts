import type { BatchCreation } from './canvasBatch'
import type { FlowNode, VideoParams } from './types'
import type { BatchBoundary, BatchRuleMode } from './batchPromptRules'

export interface BatchPromptPreferences {
  mode: BatchRuleMode; expression: string; samples: string; boundary: BatchBoundary
  ignoreCase: boolean; normalizeWidth: boolean; ignoreMarkdown: boolean
}
export interface BatchPreferences extends BatchCreation {
  modelRef: string; params: VideoParams; referenceIds: string[]; rules: BatchPromptPreferences
  // 豆包整批：画布成片达到该数量后停止自动重试；0 为不自动重试。
  retryTarget: number
}
export const defaultPromptPreferences = (): BatchPromptPreferences => ({ mode:'manual',expression:'===任务===',samples:'',boundary:'separator',ignoreCase:false,normalizeWidth:false,ignoreMarkdown:false })
export const defaultBatchPreferences = (): BatchPreferences => ({ count:100,start:'1',prefix:'',columns:5,modelRef:'',params:{},referenceIds:[],rules:defaultPromptPreferences(),retryTarget:1 })
const parameterKeys = ['mode','durationSec','resolution','aspectRatio','seed','generateAudio','cameraMovement','firstFrameAssetId','lastFrameAssetId'] as const
export function inferBatchPreferences(nodes: FlowNode[]): BatchPreferences {
  const value=defaultBatchPreferences(), tasks=nodes.filter(n=>n.role==='video'&&!n.mediaDisplayOnly)
  if(!tasks.length)return value
  value.count=Math.min(100,tasks.length)
  const first=tasks[0],name=/^(.*?)(\d{1,9})$/.exec(first.title)
  if(name&&tasks.every((n,i)=>n.title===name[1]+String(Number(name[2])+i).padStart(name[2].length,'0'))){value.prefix=name[1];value.start=name[2]}
  value.columns=Math.min(10,Math.max(1,tasks.filter(n=>Math.abs(n.y-first.y)<1).length))
  if(tasks.every(n=>n.model===first.model))value.modelRef=first.model??''
  value.params=Object.fromEntries(parameterKeys.flatMap(k=>first.video?.[k]!==undefined&&tasks.every(n=>n.video?.[k]===first.video?.[k])?[[k,first.video[k]]]:[])) as VideoParams
  return value
}
function normalize(raw: unknown, fallback: BatchPreferences): BatchPreferences {
  if(!raw||typeof raw!=='object')return fallback
  const r=raw as Partial<BatchPreferences>, value={...fallback}
  if(Number.isInteger(r.count)&&r.count!>=0&&r.count!<=100)value.count=r.count!
  if(Number.isInteger(r.columns)&&r.columns!>=0&&r.columns!<=10)value.columns=r.columns!
  if(Number.isInteger(r.retryTarget)&&r.retryTarget!>=0&&r.retryTarget!<=100)value.retryTarget=r.retryTarget!
  if(typeof r.start==='string'&&/^\d{0,9}$/.test(r.start))value.start=r.start
  if(typeof r.prefix==='string'&&r.prefix.length<=40)value.prefix=r.prefix
  if(typeof r.modelRef==='string'&&r.modelRef.length<=500)value.modelRef=r.modelRef
  if(r.params&&typeof r.params==='object')value.params=Object.fromEntries(parameterKeys.flatMap(k=>{
    const v=r.params?.[k]
    return v===null||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)||typeof v==='string'&&v.length<=500?[[k,v]]:[]
  })) as VideoParams
  if(Array.isArray(r.referenceIds))value.referenceIds=r.referenceIds.filter((id):id is string=>typeof id==='string'&&id.length<=160).slice(0,100)
  if(r.rules&&typeof r.rules==='object'){
    const q=r.rules
    value.rules={...fallback.rules}
    if(q.mode==='manual'||q.mode==='infer')value.rules.mode=q.mode
    if(q.boundary==='separator'||q.boundary==='heading')value.rules.boundary=q.boundary
    if(typeof q.expression==='string'&&q.expression.length<=8192)value.rules.expression=q.expression
    if(typeof q.samples==='string'&&q.samples.length<=16384)value.rules.samples=q.samples
    for(const k of ['ignoreCase','normalizeWidth','ignoreMarkdown'] as const)if(typeof q[k]==='boolean')value.rules[k]=q[k]
  }
  return value
}
const TTL=30*24*60*60*1000, MAX=32
type Entries=Record<string,{at:number;value:BatchPreferences}>
const storageKey=(owner:number)=>`mojian-batch-settings-v1:${owner}`
export const preferenceScope=(workflow:string,group:string)=>`${workflow}\n${group}`
function readEntries(storage:Storage|undefined,owner:number,now:number):Entries{
  try{
    const raw=storage?.getItem(storageKey(owner))
    if(!raw||raw.length>512*1024)return {}
    const parsed=JSON.parse(raw)
    if(!parsed||Array.isArray(parsed)||typeof parsed!=='object')return {}
    return Object.fromEntries(Object.entries(parsed).filter((entry):entry is [string,Entries[string]]=>{
      const [key,v]=entry
      return key.length<=400&&!!v&&typeof v==='object'&&'at' in v&&typeof v.at==='number'&&v.at<=now&&now-v.at<TTL&&'value' in v
    }).sort((a,b)=>b[1].at-a[1].at).slice(0,MAX))
  }catch{return {}}
}
export function createBatchPreferenceStore(owner:number|undefined,workflow:string,group:string,seed:BatchPreferences,storage?:Storage){
  const scope=preferenceScope(workflow,group),enabled=!!owner&&owner>0&&Number.isSafeInteger(owner)&&!!workflow
  let snapshot={value:enabled?normalize(readEntries(storage,owner!,Date.now())[scope]?.value,seed):seed,error:''}
  const listeners=new Set<()=>void>()
  function persist(value:BatchPreferences,target=scope){
    if(!enabled)return ''
    try{
      if(!storage)throw Error('unavailable')
      const now=Date.now(),entries=readEntries(storage,owner!,now)
      delete entries[target]
      const bounded={[target]:{at:now,value},...Object.fromEntries(Object.entries(entries).sort((a,b)=>b[1].at-a[1].at).slice(0,MAX-1))}
      const raw=JSON.stringify(bounded)
      if(raw.length>512*1024)throw Error('quota')
      storage.setItem(storageKey(owner!),raw);return ''
    }catch{return '批量设置暂时无法保存到此浏览器，当前填写仍保留；刷新后可能需要重新填写。'}
  }
  return {
    snapshot:()=>snapshot,
    subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}},
    patch:(update:Partial<BatchPreferences>|((value:BatchPreferences)=>BatchPreferences))=>{
      const value=typeof update==='function'?update(snapshot.value):{...snapshot.value,...update}
      snapshot={value,error:persist(value)};listeners.forEach(l=>l())
    },
    copyToGroup:(id:string)=>{
      const error=persist(snapshot.value,preferenceScope(workflow,id))
      if(error){snapshot={...snapshot,error};listeners.forEach(l=>l())}
      return error
    },
  }
}
