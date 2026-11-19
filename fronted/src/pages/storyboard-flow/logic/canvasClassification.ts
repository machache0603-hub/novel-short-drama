import type { FlowNode } from './types'

export type ImageCategoryChoice = NonNullable<FlowNode['imageCategory']> | 'auto'
export const IMAGE_CATEGORY_CHOICES: { value: ImageCategoryChoice; label: string }[] = [
  { value: 'character', label: '人物' }, { value: 'scene', label: '场景' },
  { value: 'prop', label: '道具' }, { value: 'other', label: '其他图片' },
  { value: 'auto', label: '自动识别' },
]
export interface CanvasClassificationTools {
  enabled: boolean
  imageCount: number
  category: ImageCategoryChoice | 'mixed'
  onCategory: (category: ImageCategoryChoice) => void
  onSubject?: () => void // 打开「设置主体与形象」，用于参考图匹配时区分同一人物的不同造型
}
export interface CanvasSelectionTools extends CanvasClassificationTools {
  mode: boolean
  onToggle: () => void
  onMerge?: () => void
  mergeEnabled?: boolean
}
export function selectedImages(nodes: readonly FlowNode[], ids: ReadonlySet<string>) {
  return nodes.filter(node => ids.has(node.id) && (node.role === 'image' || node.imageDisplayOnly))
}
export function selectionImageCategory(nodes: readonly FlowNode[]): ImageCategoryChoice | 'mixed' {
  const categories = new Set(nodes.map(node => node.imageCategory ?? 'auto'))
  return categories.size === 1 ? [...categories][0] : 'mixed'
}
export function classifyImages(nodes: FlowNode[], ids: ReadonlySet<string>, category: ImageCategoryChoice): FlowNode[] {
  if (!IMAGE_CATEGORY_CHOICES.some(choice => choice.value === category)) return nodes
  const eligible = new Set(selectedImages(nodes, ids).map(node => node.id))
  const value = category === 'auto' ? undefined : category
  let changed = false
  const next = nodes.map(node => {
    if (!eligible.has(node.id) || node.imageCategory === value) return node
    changed = true
    return { ...node, imageCategory: value }
  })
  return changed ? next : nodes
}
