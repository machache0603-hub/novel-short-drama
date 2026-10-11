import { request } from './http'
export interface RouteMember {provider:string;priority:number;failures:number;blocked:boolean;lastError?:string;updatedAt?:string}
export interface ModelRoute {id:string;name:string;icon?:string;kind:'text'|'image'|'video';model:string;threshold:number;enabled:boolean;revision:number;members:RouteMember[]}
export interface RouteProvider {id:string;name:string;icon?:string;kind:string;models:string[];enabled:boolean}
export interface RouteData {groups:ModelRoute[];providers:RouteProvider[];textModels:string[];imageModels:string[];videoModels:string[]}
export const listRoutes=()=>request<RouteData>('/api/admin/model-routes')
export const saveRoute=(g:ModelRoute)=>request<ModelRoute>(`/api/admin/model-routes${g.id?'/'+encodeURIComponent(g.id):''}`,{method:g.id?'PUT':'POST',body:JSON.stringify(g)})
export const restoreRoute=(g:ModelRoute,m:RouteMember)=>request<void>(`/api/admin/model-routes/${encodeURIComponent(g.id)}/restore`,{method:'POST',body:JSON.stringify({provider:m.provider,priority:m.priority,revision:g.revision})})
