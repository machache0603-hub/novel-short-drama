import { request } from './http'
export interface ExampleCanvasSettings {
 enabled: boolean
 sourceUserId: number
 sourceWorkflowId: string
 revision: string
 name: string
 nodeCount: number
}
export interface ExampleSource { id: string; name: string; nodeCount: number }
export const getExampleSettings = () => request<ExampleCanvasSettings>('/api/admin/example-canvas')
export const getExampleSources = (userId: number) => request<ExampleSource[]>(`/api/admin/users/${userId}/view/workflows`)
export const publishExample = (sourceUserId: number, sourceWorkflowId: string, enabled: boolean) => request<ExampleCanvasSettings>('/api/admin/example-canvas', { method: 'PUT', body: JSON.stringify({ sourceUserId, sourceWorkflowId, enabled }) })
