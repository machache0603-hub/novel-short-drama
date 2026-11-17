import { request } from './http'
export interface RouteMember {provider:string;priority:number;failures:number;blocked:boolean;lastError?:string;updatedAt?:string}
export interface ModelRoute {id:string;name:string;icon?:string;kind:'text'|'image'|'video';model:string;threshold:number;enabled:boolean;revision:number;members:RouteMember[];activeRequests?:number;canChangeModel?:boolean;changeBlockedReason?:string}
export interface RouteProvider {id:string;name:string;icon?:string;kind:string;models:string[];enabled:boolean}
// 文本分组的有效能力由服务端按运行时规则计算（与智能助手同一实现）；前端只展示，不自行推断。
export type RouteCandidateStatus='active'|'blocked'|'unavailable'|'invalid'
export interface RouteCandidateCapability {provider:string;providerName?:string;priority:number;status:RouteCandidateStatus;reason?:string;family?:string;protocol?:string;tools:boolean;vision:boolean;toolsDisabled?:'price'}
export interface RouteCapabilities {status:'ready'|'unknown';tools:boolean;vision:boolean;reason?:string;candidates:RouteCandidateCapability[]}
export interface RouteData {groups:ModelRoute[];providers:RouteProvider[];textModels:string[];imageModels:string[];videoModels:string[];textCapabilities?:Record<string,RouteCapabilities>}
export const listRoutes=()=>request<RouteData>('/api/admin/model-routes')
export const saveRoute=(g:ModelRoute)=>request<ModelRoute>(`/api/admin/model-routes${g.id?'/'+encodeURIComponent(g.id):''}`,{method:g.id?'PUT':'POST',body:JSON.stringify({id:g.id,name:g.name,icon:g.icon,kind:g.kind,model:g.model,threshold:g.threshold,enabled:g.enabled,revision:g.revision,members:g.members})})
export const restoreRoute=(g:ModelRoute,m:RouteMember)=>request<void>(`/api/admin/model-routes/${encodeURIComponent(g.id)}/restore`,{method:'POST',body:JSON.stringify({provider:m.provider,priority:m.priority,revision:g.revision})})
export const deleteRoute=(g:ModelRoute)=>request<void>(`/api/admin/model-routes/${encodeURIComponent(g.id)}`,{method:'DELETE',body:JSON.stringify({revision:g.revision})})
// 编辑草稿的能力预览：只读计算，不保存、不访问上游；故障停用状态以服务端已保存分组为准。
export const previewRouteCapabilities=(draft:Pick<ModelRoute,'kind'|'model'|'members'>)=>request<RouteCapabilities>('/api/admin/model-routes/capabilities',{method:'POST',body:JSON.stringify({kind:draft.kind,model:draft.model,members:draft.members.map(({provider,priority})=>({provider,priority}))})})
