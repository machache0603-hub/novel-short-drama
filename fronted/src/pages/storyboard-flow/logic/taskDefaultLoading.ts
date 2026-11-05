import type { ApiImageModel, ApiModel, ApiVideoModel } from '../../../api/workflow'
import type { TaskDefault } from '../../../api/taskDefaults'
import type { NodeRole } from './types'

export interface TaskDefaultCatalog { text: ApiModel[]; image: ApiImageModel[]; video: ApiVideoModel[] }
export type CatalogKind = keyof TaskDefaultCatalog
export type TaskDefaultCatalogCache = { [K in CatalogKind]?: { items: TaskDefaultCatalog[K]; loadedAt: number } }
export const TASK_DEFAULT_LOAD_TIMEOUT = 15000
export const TASK_DEFAULT_CATALOG_TTL = 60000

export function catalogKind(kind: NodeRole): CatalogKind { return kind === 'image' || kind === 'video' ? kind : 'text' }

// 模型目录暂不可用时，只放行未修改模型参数的正文编辑，不误判已保存模型失效。
export function changedTaskModel(item: TaskDefault, previous?: TaskDefault): boolean {
  if (!item.enabled || !item.model) return false
  if (!previous?.enabled || previous.model !== item.model) return true
  return JSON.stringify(item.image ?? {}) !== JSON.stringify(previous.image ?? {})
    || JSON.stringify(item.video ?? {}) !== JSON.stringify(previous.video ?? {})
}
