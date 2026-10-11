import { useEffect, useRef, useState } from 'react'
import { listVideoProviders, saveVideoProvider, enableVideoProvider, type ProviderForm, type VideoProvider } from '../../../../api/videoProviders'
const SEEDANCE = 'seedance-video-tasks'
const empty: ProviderForm = {name:'',protocol:SEEDANCE,base:'',publicBase:'',models:[],key:''}
export function useVideoProviders() {
 const [items,setItems]=useState<VideoProvider[]>([]),[protocols,setProtocols]=useState<string[]>([]),[modelsByProtocol,setModelsByProtocol]=useState<Record<string,string[]>>({}),[form,setForm]=useState<ProviderForm>(empty),[editing,setEditing]=useState(''),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('')
 const alive=useRef(true)
 useEffect(()=>{alive.current=true;listVideoProviders().then(r=>{if(alive.current){setItems(r.list);setProtocols(r.protocols);setModelsByProtocol(r.modelsByProtocol)}}).catch(e=>{if(alive.current)setError(String(e.message))}).finally(()=>{if(alive.current)setLoading(false)});return()=>{alive.current=false}},[])
 function change(field: 'name'|'protocol'|'base'|'publicBase'|'key', value:string){setForm(p=>field==='protocol'?({...p,protocol:value,models:[...(modelsByProtocol[value]||[])]}):({...p,[field]:value}));setError('');setMessage('')}
 function select(model:string){setForm(p=>({...p,models:p.models.includes(model)?p.models.filter(m=>m!==model):[...p.models,model]}))}
 function create(){setEditing('');setForm({...empty,models:[...(modelsByProtocol[SEEDANCE]||[])]});setOpen(true);setError('');setMessage('')}
 function edit(item:VideoProvider){setEditing(item.id);setForm({name:item.name,protocol:item.protocol||SEEDANCE,base:item.base,publicBase:item.publicBase,models:[...item.models],key:''});setOpen(true);setError('');setMessage('')}
 async function save(){if(busy)return;setBusy(true);setError('');setMessage('');try{const result=await saveVideoProvider(editing,form);if(!alive.current)return;setItems(p=>editing?p.map(i=>i.id===editing?result:i):[...p,result]);setForm(empty);setOpen(false);setMessage(editing?'配置已保存并生效':'已保存，当前停用。确认配置后点击启用。')}catch(e){if(alive.current)setError(e instanceof Error?e.message:'保存失败')}finally{if(alive.current)setBusy(false)}}
 async function toggle(item:VideoProvider){if(busy)return;setBusy(true);setError('');try{await enableVideoProvider(item.id,!item.enabled);if(alive.current){setItems(p=>p.map(i=>i.id===item.id?{...i,enabled:!item.enabled}:i));setMessage(item.enabled?'已停用，历史任务保留，禁止新生成':'服务商已启用；请在模型路由组绑定指定型号并启用后发布给用户')}}catch(e){if(alive.current)setError(e instanceof Error?e.message:'操作失败')}finally{if(alive.current)setBusy(false)}}
 return {items,protocols,modelsByProtocol,form,editing,open,busy,loading,error,message,change,select,create,edit,save:()=>void save(),toggle:(item:VideoProvider)=>void toggle(item),close:()=>{setOpen(false);setForm(empty);setError('')}}
}
