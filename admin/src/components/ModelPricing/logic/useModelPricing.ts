import { useEffect, useRef, useState } from 'react'
import { getModelPrices, saveModelPrices, type ModelPrices, type ModelPrice } from '../../../api/modelPricing'
export function useModelPricing(kind: string, id: string) {
 const [open,setOpen]=useState(false),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
 const [data,setData]=useState<ModelPrices>({models:[],revision:''}),[drafts,setDrafts]=useState<Record<string,ModelPrice>>({})
 const alive=useRef(true),generation=useRef(0)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 async function show(){const request=++generation.current;setOpen(true);setLoading(true);setError('');setMessage('');setDrafts({});setData({models:[],revision:''});try{const result=await getModelPrices(kind,id);if(alive.current&&request===generation.current)setData(result)}catch(e){if(alive.current&&request===generation.current)setError(e instanceof Error?e.message:'获取失败')}finally{if(alive.current&&request===generation.current)setLoading(false)}}
 function change(model:string,field:'unitPrice'|'inputPrice'|'outputPrice',value:string){const row=data.models.find(r=>r.model===model);if(!row)return;setDrafts(p=>({...p,[model]:{...(p[model]??(row.price?.mode===row.mode?row.price:{})),mode:row.mode,[field]:value}}))}
 async function save(){if(busy||!Object.keys(drafts).length)return;setBusy(true);setError('');try{await saveModelPrices(kind,id,data.revision,drafts);if(alive.current){setOpen(false);setMessage('模型价格已保存，将用于后续生成任务')}}catch(e){if(alive.current)setError(e instanceof Error?e.message:'保存失败')}finally{if(alive.current)setBusy(false)}}
 const rows=data.models.map(row=>({...row,editable:row.mode==='per_request'||row.mode==='per_token',value:drafts[row.model]??(row.price?.mode===row.mode?row.price:{mode:row.mode}),modeLabel:row.mode==='per_request'?'按次计费':row.mode==='per_token'?'按 Token 计费':'计费方式未获取或暂不支持'}))
 return {open,loading,busy,error,message,rows,canSave:Object.keys(drafts).length>0,show:()=>void show(),change,save:()=>void save(),close:()=>{generation.current++;setOpen(false)}}
}
