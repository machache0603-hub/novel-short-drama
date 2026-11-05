import { request } from './http'
export interface RouteMember {provider:string;priority:number;failures:number;blocked:boolean;lastError?:string;updatedAt?:string}
export interface ModelRoute {id:string;name:string;icon?:string;kind:'text'|'image'|'video';model:string;threshold:number;enabled:boolean;revision:number;members:RouteMember[];activeRequests?:number;canChangeModel?:boolean;changeBlockedReason?:string}
export interface RouteProvider {id:string;name:string;icon?:string;kind:string;models:string[];enabled:boolean}
export interface RouteData {groups:ModelRoute[];providers:RouteProvider[];textModels:string[];imageModels:string[];videoModels:string[]}
export const listRoutes=()=>request<RouteData>('/api/admin/model-routes')
export const saveRoute=(g:ModelRoute)=>request<ModelRoute>(`/api/admin/model-routes${g.id?'/'+encodeURIComponent(g.id):''}`,{method:g.id?'PUT':'POST',body:JSON.stringify({id:g.id,name:g.name,icon:g.icon,kind:g.kind,model:g.model,threshold:g.threshold,enabled:g.enabled,revision:g.revision,members:g.members})})
export const restoreRoute=(g:ModelRoute,m:RouteMember)=>request<void>(`/api/admin/model-routes/${encodeURIComponent(g.id)}/restore`,{method:'POST',body:JSON.stringify({provider:m.provider,priority:m.priority,revision:g.revision})})
export const deleteRoute=(g:ModelRoute)=>request<void>(`/api/admin/model-routes/${encodeURIComponent(g.id)}`,{method:'DELETE',body:JSON.stringify({revision:g.revision})})
