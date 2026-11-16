import { useCallback, useEffect, useRef, useState } from 'react'
import { getUpstreamCatalog, getModelPrices, saveModelPrices, type ModelPrices, type ModelPrice, type UpstreamPriceReference, type UpstreamCatalog } from '../../../api/modelPricing'
import { modelPricingView, type PriceField } from './modelPricingView'
import { currentModelPrice, modelPriceSubmission } from './modelPricingDraft'
import { useModelPricingDialog } from './useModelPricingDialog'
import { useUpstreamCatalogView } from './useUpstreamCatalogView'

export function useModelPricing(kind: string, id: string, onConfigureModels?: () => void) {
 const [open,setOpen]=useState(false),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
 const [data,setData]=useState<ModelPrices>({models:[],revision:''}),[drafts,setDrafts]=useState<Record<string,ModelPrice>>({})
 const [references,setReferences]=useState<Record<string,UpstreamPriceReference>>({}),[referencesLoading,setReferencesLoading]=useState(false),[fetchedAt,setFetchedAt]=useState('')
 const [tab,setTab]=useState<'upstream'|'site'>('site'),[catalog,setCatalog]=useState<UpstreamCatalog|null>(null),[catalogError,setCatalogError]=useState('')
 const catalogView=useUpstreamCatalogView(catalog)
 const alive=useRef(true),generation=useRef(0),saving=useRef(false),referenceGeneration=useRef(0),referenceRequest=useRef<AbortController|null>(null)
 const cancelRequests=useCallback(()=>{generation.current++;referenceRequest.current?.abort()},[])
 const close=useCallback(()=>{if(saving.current)return;cancelRequests();setOpen(false)},[cancelRequests])
 const setDialogEl=useModelPricingDialog(open,close)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;cancelRequests()}},[cancelRequests])

 async function refreshReferences(dialogGeneration=generation.current) {
  const request=++referenceGeneration.current
  referenceRequest.current?.abort()
  const controller=new AbortController()
  referenceRequest.current=controller
  // 参考价独立刷新，绝不替换本站规格、版本号或正在编辑的售价。
  setReferences({});setFetchedAt('');setReferencesLoading(true);setCatalog(null);setCatalogError('')
  try {
   const result=await getUpstreamCatalog(kind,id,controller.signal)
   if(alive.current&&dialogGeneration===generation.current&&request===referenceGeneration.current){setReferences(result.references??{});setFetchedAt(result.fetchedAt??'');setCatalog(result)}
  } catch(e) {
   if(alive.current&&dialogGeneration===generation.current&&request===referenceGeneration.current&&!controller.signal.aborted)setCatalogError(e instanceof Error?e.message:'抓取失败，请重新获取')
   // 请求失败保留空参考，统一显示无法获取，避免继续展示上一次报价。
  } finally {
   if(alive.current&&dialogGeneration===generation.current&&request===referenceGeneration.current){setReferencesLoading(false);referenceRequest.current=null}
  }
 }

 async function show() {
  if(saving.current)return
  const request=++generation.current
  setOpen(true);setLoading(true);setError('');setMessage('');setDrafts({});setData({models:[],revision:''});setTab('site');catalogView.reset()
  void refreshReferences(request)
  try {const result=await getModelPrices(kind,id);if(alive.current&&request===generation.current)setData(result)}
  catch(e){if(alive.current&&request===generation.current)setError(e instanceof Error?e.message:'获取失败')}
  finally{if(alive.current&&request===generation.current)setLoading(false)}
 }
 function change(model:string,field:'unitPrice'|'inputPrice'|'outputPrice',value:string){const row=data.models.find(r=>r.model===model);if(!row)return;setDrafts(previous=>({...previous,[model]:{...currentModelPrice(row,previous[model]??row.price),[field]:value}}));setError('')}
 function changeResolution(model:string,resolution:string,value:string){const row=data.models.find(r=>r.model===model);if(!row||!row.resolutions?.includes(resolution))return;setDrafts(previous=>{const price=currentModelPrice(row,previous[model]??row.price);return {...previous,[model]:{...price,resolutionPrices:{...price.resolutionPrices,[resolution]:value}}}});setError('')}
 function changeMode(model:string,mode:string){const row=data.models.find(r=>r.model===model);if(!row?.billingModes?.includes(mode))return;setDrafts(previous=>currentModelPrice(row,previous[model]??row.price).mode===mode?previous:{...previous,[model]:{mode}});setError('')}
 function changeOutputTokens(model:string,value:string){const row=data.models.find(r=>r.model===model);if(!row?.textOutput)return;setDrafts(previous=>({...previous,[model]:{...currentModelPrice(row,previous[model]??row.price),maxOutputTokens:value.trim()===''?undefined:Number(value)}}));setError('')}
 function changeOutputParameter(model:string,value:string){const row=data.models.find(r=>r.model===model);if(!row?.textOutput||value&&!row.textOutput.parameters.includes(value))return;setDrafts(previous=>({...previous,[model]:{...currentModelPrice(row,previous[model]??row.price),outputTokenParameter:value||undefined}}));setError('')}
 function changeTools(model:string,value:string){const row=data.models.find(r=>r.model===model);if(!row?.textOutput||!['','true','false'].includes(value))return;setDrafts(previous=>({...previous,[model]:{...currentModelPrice(row,previous[model]??row.price),supportsTools:value===''?undefined:value==='true'}}));setError('')}
 async function save(){if(saving.current||!Object.keys(drafts).length)return;const submission=modelPriceSubmission(data.models,drafts);if(submission.error){setError(submission.error);return}saving.current=true;setBusy(true);setError('');try{await saveModelPrices(kind,id,data.revision,submission.prices);if(alive.current){cancelRequests();setOpen(false);setMessage('模型价格已保存，将用于后续生成任务')}}catch(e){if(alive.current)setError(e instanceof Error?e.message:'保存失败')}finally{saving.current=false;if(alive.current)setBusy(false)}}
 function changeField(model:string,field:PriceField,value:string){if(field.property==='resolutionPrice'&&field.resolution)changeResolution(model,field.resolution,value);else if(field.property!=='resolutionPrice')change(model,field.property,value)}
 function configureModels(){if(saving.current||loading||Object.keys(drafts).length||!onConfigureModels)return;close();onConfigureModels()}
 const catalogModels=new Map((catalog?.models??[]).map(model=>[model.model,model]))
 const rows=data.models.map(row=>({...modelPricingView({...row,upstreamReference:references[row.model]},currentModelPrice(row,drafts[row.model]??row.price),referencesLoading,fetchedAt,catalogModels.get(row.model),catalogError||catalog?.message||''),modified:Object.hasOwn(drafts,row.model)}))
 return {open,loading,busy,error,message,rows,referencesLoading,tab,setTab,catalogView,catalogError,canSave:Object.keys(drafts).length>0,modifiedCount:Object.keys(drafts).length,setDialogEl,show:()=>void show(),refreshReferences:()=>void refreshReferences(),changeField,changeMode,changeOutputTokens,changeOutputParameter,changeTools,configureModels,save:()=>void save(),close}
}
