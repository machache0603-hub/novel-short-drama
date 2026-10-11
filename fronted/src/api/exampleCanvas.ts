import { request } from './http'
import type { ApiWorkflowDetail } from './workflow'
export interface PublishedExample { revision: string; detail: ApiWorkflowDetail }
export const getExampleCanvas = () => request<PublishedExample | null>('/api/workflows/example')
export const exampleAssetURL = (revision: string, id: string) => `/api/workflows/example/assets/${encodeURIComponent(id)}?revision=${encodeURIComponent(revision)}`
