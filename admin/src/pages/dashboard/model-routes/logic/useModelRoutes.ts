import { useEffect,useRef,useState } from 'react'
import { listRoutes,saveRoute,restoreRoute,type ModelRoute,type RouteData,type RouteMember } from '../../../../api/modelRoutes'
const empty:RouteData={groups:[],providers:[],textModels:[],imageModels:[],videoModels:[]}
export function useModelRoutes(){
 const [data,setData]=useState(empty),[form,setForm]=useState<ModelRoute|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[loading,setLoading]=useState(true)
 const alive=useRef(true)
 useEffect(()=>{alive.current=true;listRoutes().then(d=>{if(alive.current)setData(d)}).catch(e=>{if(alive.current)setError(e.message)}).finally(()=>{if(alive.current)setLoading(false)});return()=>{alive.current=false}},[])
 async function refresh(){try{const d=await listRoutes();if(alive.current)setData(d)}catch(e){if(alive.current)setError(e instanceof Error?e.message:'读取失败')}}
 function create(kind:'text'|'image'|'video'){setError('');setForm({id:'',name:'',icon:kind==='video'?'▶':kind==='text'?'✺':'✦',kind,model:'',threshold:5,enabled:true,revision:0,members:[]})}
 function edit(g:ModelRoute){setError('');setForm(structuredClone(g))}
 function change(field:'name'|'model'|'kind'|'icon',value:string){setForm(g=>g?{...g,[field]:value,...(field==='kind'?{model:'',icon:value==='video'?'▶':value==='text'?'✺':'✦',members:[]}:field==='model'?{members:[]}: {})}:g)}
 function threshold(value:string){setForm(g=>g?{...g,threshold:Number(value)}:g)}
 function enabled(value:boolean){setForm(g=>g?{...g,enabled:value}:g)}
 function select(provider:string){setForm(g=>g?{...g,members:g.members.some(m=>m.provider===provider)?g.members.filter(m=>m.provider!==provider):[...g.members,{provider,priority:(g.members.length+1)*10,failures:0,blocked:false}]}:g)}
 function priority(provider:string,value:string){setForm(g=>g?{...g,members:g.members.map(m=>m.provider===provider?{...m,priority:Number(value)}:m)}:g)}
 async function save(){if(!form||busy)return;setBusy(true);setError('');try{await saveRoute(form);if(!alive.current)return;setForm(null);await refresh()}catch(e){if(alive.current)setError(e instanceof Error?e.message:'保存失败')}finally{if(alive.current)setBusy(false)}}
 async function restore(m:RouteMember){if(!form?.id||busy)return;setBusy(true);setError('');try{await restoreRoute(form,m);if(!alive.current)return;setForm(null);await refresh()}catch(e){if(alive.current)setError(e instanceof Error?e.message:'恢复失败')}finally{if(alive.current)setBusy(false)}}
 const supported=form?.kind==='text'?data.textModels:form?.kind==='video'?data.videoModels:data.imageModels
 const configured=new Set(data.providers.filter(p=>p.kind===form?.kind).flatMap(p=>p.models))
 const models=supported.filter(model=>configured.has(model))
 if(form?.id&&form.model&&!models.includes(form.model))models.unshift(form.model)
 const providers=data.providers.filter(p=>p.kind===form?.kind&&p.models.includes(form?.model??''))
 const members=form?.members.map(m=>({...m,name:data.providers.find(p=>p.id===m.provider)?.name??m.provider})).sort((a,b)=>a.priority-b.priority)??[]
 return {icons:['✦', '◈', '▧', '▶', '✺', '◎'],groups:data.groups,form,busy,error,loading,models,providers,members,create,edit,change,threshold,enabled,select,priority,save:()=>void save(),restore:(m:RouteMember)=>void restore(m),refresh:()=>void refresh(),close:()=>setForm(null)}
}
