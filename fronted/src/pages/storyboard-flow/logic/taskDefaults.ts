import type { ImageTaskPreset, TaskDefault, TaskDefaults } from '../../../api/taskDefaults'
import type { FlowNode, NodeRole } from './types'

export const TASK_DEFAULT_KINDS: { kind: NodeRole; name: string; icon: string; hint: string }[] = [
  { kind: 'image', name: '图片任务', icon: '▧', hint: '图片模型、比例、分辨率与质量' },
  { kind: 'video', name: '视频任务', icon: '▷', hint: '视频模型、模式、时长与画面参数' },
  { kind: 'work', name: '文字任务', icon: 'T', hint: '文字模型与初始正文' },
  { kind: 'universal', name: '万能任务', icon: '✦', hint: '独立设置模型与初始正文' },
  { kind: 'input', name: '输入任务', icon: '↳', hint: '新建输入块的初始文本' },
  { kind: 'output', name: '输出任务', icon: '↱', hint: '新建输出块的初始文本' },
]

// Apply only to explicit blank-node creation. Duplicates, assets, generated
// nodes and named library templates keep their own contents and configuration.
export function applyTaskDefaults(node: FlowNode, defaults: TaskDefaults): FlowNode {
  if (node.imageDisplayOnly || node.mediaDisplayOnly) return node
  const kind = node.role ?? (node.io ? 'input' : 'work')
  const item = defaults.items[kind]
  if (!item?.enabled) return node
  const next: FlowNode = { ...node, title: item.title?.trim() || node.title, ...(item.title?.trim() ? { titleSource: 'user' } : {}), instr: '', input: item.prompt }
  if (kind !== 'input' && kind !== 'output' && item.model) next.model = item.model
  if (kind === 'image') {
    next.input = ''
    next.image = { ...(item.model ? item.image ?? {} : node.image), prompt: item.prompt }
  }
  if (kind === 'video' && item.model) next.video = { ...item.video }
  return next
}

export const MAX_IMAGE_PRESETS = 20

export function imageTaskPresets(defaults?: TaskDefaults): ImageTaskPreset[] {
  return defaults?.items.image?.imagePresets ?? []
}

// 分类快照用于整理，保留默认标题，让生成前按编辑栏的最终提示词命名；
// 不沿用旧预设 title 或通用模板标题，以免被当作手动命名而跳过自动命名。
export function applyImageTaskPreset(node: FlowNode, preset: ImageTaskPreset, defaultTitle = '图片'): FlowNode {
  return {
    ...node, title: defaultTitle, titleSource: 'auto', input: '', instr: '',
    imagePreset: { id: preset.id, name: preset.name },
    model: preset.model || node.model,
    image: { ...(preset.model ? preset.image : node.image), prompt: preset.prompt },
  }
}

// 空白入口保留有效的默认模型和参数，不填入通用提示词或名称。
export function clearImageTaskPrompt(node: FlowNode, title: string): FlowNode {
  return { ...node, title, titleSource: 'auto', input: '', instr: '', imagePreset: undefined, image: { ...node.image, prompt: '' } }
}

export function imagePresetAsDefault(preset: ImageTaskPreset): TaskDefault {
  return { enabled: true, title: preset.title, prompt: preset.prompt, model: preset.model, image: preset.image }
}

export function taskDefaultsContentError(defaults: TaskDefaults): string {
  const presets = imageTaskPresets(defaults)
  if (presets.length > MAX_IMAGE_PRESETS) return `最多创建 ${MAX_IMAGE_PRESETS} 个图片分类。`
  const names = new Set<string>()
  for (const preset of presets) {
    const name = preset.name.trim()
    if (!name || [...preset.name].length > 50 || /[\r\n\0]/.test(preset.name)) return '图片分类名称需为 1–50 字，且不能包含换行。'
    if (names.has(name)) return `图片分类“${name}”已存在，请使用不同名称。`
    names.add(name)
    if ([...preset.prompt].length > 50000) return `图片分类“${name}”的提示词最多 50,000 字。`
  }
  const total = Object.values(defaults.items).reduce((sum, item) => sum + [...item.prompt].length, 0)
    + presets.reduce((sum, preset) => sum + [...preset.prompt].length, 0)
  if (total > 500000) return '所有模板和分类的提示词合计最多 500,000 字。'
  return new TextEncoder().encode(JSON.stringify(defaults)).length > 2 * 1024 * 1024 ? '模板内容过大，请缩短部分提示词后保存。' : ''
}

export function nextImagePresetName(presets: ImageTaskPreset[], base = '新分类'): string {
  const names = new Set(presets.map(preset => preset.name.trim()))
  if (!names.has(base)) return base
  let index = 2
  while (names.has(`${base} ${index}`)) index++
  return `${base} ${index}`
}
