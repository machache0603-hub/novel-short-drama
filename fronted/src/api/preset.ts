// preset(锦囊)模块接口封装,对应后端 /api/presets/*。
import { request } from './http'

// 一条附加提示词:独立可复制的替换段,带名称与用途描述
export interface ApiPromptExtra {
  title: string
  note: string
  body: string
}

export interface ApiPrompt {
  id: number
  title: string
  category: string
  body: string
  extras: ApiPromptExtra[] // 附加提示词列表;复制默认只复制主提示词 body
  useCount: number
  updatedAt: string
}

export interface PromptInput {
  title: string
  category: string
  body: string
  extras: ApiPromptExtra[]
}

export interface ApiCharacterImage {
  assetId: string
  note: string
  isPrimary: boolean
}

// 角色分类:人物 / 场景 / 道具(便于名册分组查看)
export type CharacterKind = 'character' | 'scene' | 'prop'

export interface ApiCharacter {
  id: number
  libraryScope: string
  name: string
  aliases: string[]
  description: string
  kind: CharacterKind
  collection: string
  images: ApiCharacterImage[]
  relX?: number // 关系图画布坐标;未拖入画布时缺省
  relY?: number
  updatedAt: string
}

// 两个角色之间的关系:labelAb 表示「A 是 B 的 X」,labelBa 反之,均可为空
export interface ApiRelation {
  id: number
  aId: number
  bId: number
  labelAb: string
  labelBa: string
}

export interface RelationInput {
  aId: number
  bId: number
  labelAb: string
  labelBa: string
}

export interface CharacterInput {
  name: string
  aliases: string[]
  description: string
  kind?: CharacterKind // 新建必带;更新时省略表示不改分类
  collection: string // 作品分类;空串表示未分类
}

export interface ApiCharacterCategory {
  name: string
}

export function listPrompts(category = '', q = '') {
  const qs = new URLSearchParams()
  if (category) qs.set('category', category)
  if (q) qs.set('q', q)
  const suffix = qs.size ? `?${qs.toString()}` : ''
  return request<ApiPrompt[]>(`/api/presets/prompts${suffix}`)
}

export function createPrompt(input: PromptInput) {
  return request<ApiPrompt>('/api/presets/prompts', { method: 'POST', body: JSON.stringify(input) })
}

export function updatePrompt(id: number, input: PromptInput) {
  return request<ApiPrompt>(`/api/presets/prompts/${id}`, { method: 'PUT', body: JSON.stringify(input) })
}

// markPromptUsed 记一次使用(复制/插入时调用),不改动内容
export function markPromptUsed(id: number) {
  return request<ApiPrompt>(`/api/presets/prompts/${id}`, { method: 'PUT', body: JSON.stringify({ action: 'use' }) })
}

export function deletePrompt(id: number) {
  return request<null>(`/api/presets/prompts/${id}`, { method: 'DELETE' })
}

function withScope(path: string, scope: string | undefined) {
  if (scope === undefined) return path
  const joiner = path.includes('?') ? '&' : '?'
  return `${path}${joiner}scope=${encodeURIComponent(scope)}`
}

// scope 不传表示读取全部目录(供工作流选择器)；显式传入则只读当前资产目录。
export function listCharacters(scope?: string) {
  return request<ApiCharacter[]>(withScope('/api/presets/characters', scope))
}

export function listCharacterCategories(scope: string) {
  return request<ApiCharacterCategory[]>(withScope('/api/presets/character-categories', scope))
}

export function createCharacterCategory(scope: string, name: string) {
  return request<ApiCharacterCategory>(withScope('/api/presets/character-categories', scope), {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function renameCharacterCategory(scope: string, current: string, name: string) {
  return request<ApiCharacterCategory>(withScope(`/api/presets/character-categories/${encodeURIComponent(current)}`, scope), {
    method: 'PUT',
    body: JSON.stringify({ name }),
  })
}

export function deleteCharacterCategory(scope: string, name: string) {
  return request<null>(withScope(`/api/presets/character-categories/${encodeURIComponent(name)}`, scope), { method: 'DELETE' })
}

export function createCharacter(scope: string, input: CharacterInput) {
  return request<ApiCharacter>(withScope('/api/presets/characters', scope), { method: 'POST', body: JSON.stringify(input) })
}

export function updateCharacter(id: number, input: CharacterInput) {
  return request<ApiCharacter>(`/api/presets/characters/${id}`, { method: 'PUT', body: JSON.stringify(input) })
}

export function deleteCharacter(id: number) {
  return request<null>(`/api/presets/characters/${id}`, { method: 'DELETE' })
}

export function setCharacterImages(id: number, images: ApiCharacterImage[]) {
  return request<ApiCharacter>(`/api/presets/characters/${id}/images`, {
    method: 'PUT',
    body: JSON.stringify({ images }),
  })
}

// 关系图:角色画布坐标与角色间关系(画布无界,坐标可为负)
export function setCharacterPosition(id: number, x: number, y: number) {
  return request<null>(`/api/presets/characters/${id}/position`, {
    method: 'PUT',
    body: JSON.stringify({ x, y }),
  })
}

// 把角色移出画布(清空坐标,角色与关系保留)
export function clearCharacterPosition(id: number) {
  return request<null>(`/api/presets/characters/${id}/position`, { method: 'DELETE' })
}

// 画布参考图:独立图片贴片(不是角色,不参与关系)
export interface ApiCanvasImage {
  id: number
  assetId: string
  collection: string
  x: number
  y: number
}

export function listCanvasImages(scope: string) {
  return request<ApiCanvasImage[]>(withScope('/api/presets/canvas-images', scope))
}

export function createCanvasImage(scope: string, input: { assetId: string; collection: string; x: number; y: number }) {
  return request<ApiCanvasImage>(withScope('/api/presets/canvas-images', scope), { method: 'POST', body: JSON.stringify(input) })
}

export function setCanvasImagePosition(id: number, x: number, y: number) {
  return request<null>(`/api/presets/canvas-images/${id}/position`, {
    method: 'PUT',
    body: JSON.stringify({ x, y }),
  })
}

export function deleteCanvasImage(id: number) {
  return request<null>(`/api/presets/canvas-images/${id}`, { method: 'DELETE' })
}

// 本地目录改名后同步路径型素材引用；平台素材 id 稳定，不需要迁移。
export function rebaseLocalAssetReferences(scope: string, fromPath: string, toPath: string) {
  return request<null>(withScope('/api/presets/local-assets/rebase', scope), {
    method: 'PUT',
    body: JSON.stringify({ fromPath, toPath }),
  })
}

export function listRelations(scope?: string) {
  return request<ApiRelation[]>(withScope('/api/presets/relations', scope))
}

// 同一对角色只有一条关系,重复提交即覆盖称谓
export function upsertRelation(scope: string, input: RelationInput) {
  return request<ApiRelation>(withScope('/api/presets/relations', scope), { method: 'POST', body: JSON.stringify(input) })
}

export function deleteRelation(id: number) {
  return request<null>(`/api/presets/relations/${id}`, { method: 'DELETE' })
}

export function claimLegacyCharacterLibrary(scope: string) {
  return request<null>(withScope('/api/presets/character-library/claim-legacy', scope), { method: 'POST' })
}
