import type { FlowNode } from './types'
import { imagePromptSubjectKind } from './imageTaskTitle'

export interface LayoutCategory { key: string; order: number }
const imageCategories = { 人物: { key: 'image:character', order: 0 }, 场景: { key: 'image:scene', order: 1 }, 道具: { key: 'image:prop', order: 2 } }
const otherImage = { key: 'image:other', order: 3 }

// 只读取分类名称、当前图片名称和本任务正文，不从上游参考或分镜动作猜类别。
function namedKind(name: string): keyof typeof imageCategories | undefined {
  const text = name.trim().replace(/\.(?:png|jpe?g|webp)$/iu, '')
  const kinds: (keyof typeof imageCategories)[] = []
  if (/^(?:人物|角色|人设)|(?:人物|角色)(?:三视图|设定|立绘)|(?:三视图|立绘|肖像)$/u.test(text)) kinds.push('人物')
  if (/^(?:场景|环境|空镜)|(?:场景|环境)(?:四视图|设定)|四视图$/u.test(text)) kinds.push('场景')
  if (/^(?:道具|物品)|(?:道具|物品)(?:六视图|设定)|六视图$/u.test(text)) kinds.push('道具')
  return kinds.length === 1 ? kinds[0] : undefined
}

export function workflowNodeCategory(node: FlowNode): LayoutCategory {
  if (node.role === 'image' || node.imageDisplayOnly) {
    const manual = { character: imageCategories.人物, scene: imageCategories.场景, prop: imageCategories.道具, other: otherImage }
    if (node.imageCategory && manual[node.imageCategory]) return manual[node.imageCategory]
    if (node.imagePreset?.name.trim()) {
      const kind = namedKind(node.imagePreset.name)
      return kind ? imageCategories[kind] : { key: `image:preset:${node.imagePreset.id || node.imagePreset.name}`, order: 3 }
    }
    const names = [node.title, ...(node.attachments ?? []).filter(a => a.kind === 'img').map(a => a.name)]
    const named = new Set(names.map(namedKind).filter((kind): kind is keyof typeof imageCategories => !!kind))
    if (named.size === 1) return imageCategories[[...named][0]]
    if (named.size > 1) return otherImage
    const prompt = node.image?.prompt ?? (node.input || node.instr || '')
    const kind = imagePromptSubjectKind(prompt)
    if (kind) return imageCategories[kind]
    // 兼容旧三/四/六视图模板：要求生成对象与视图标记同处短句，拒绝混合类别。
    const requests = prompt.split(/[\n。；;]/u).filter(line => line.length < 240 && !/(?:不要|禁止|不新增|无须|无需)/u.test(line))
    const formats = new Set(requests.map(line => /(?:人物|角色).{0,16}(?:三视图|立绘)/u.test(line) ? '人物' : /(?:场景|环境).{0,16}四视图|四视图.{0,16}(?:场景|环境)/u.test(line) ? '场景' : /(?:道具|物品).{0,16}六视图|六视图.{0,16}(?:道具|物品)/u.test(line) ? '道具' : '').filter(Boolean))
    if (formats.size === 1) return imageCategories[[...formats][0] as keyof typeof imageCategories]
    return otherImage
  }
  if (node.role === 'video' || node.mediaDisplayOnly && node.attachments?.some(a => a.kind === 'video')) return { key: 'video', order: 4 }
  if (node.mediaDisplayOnly && node.attachments?.some(a => a.kind === 'audio')) return { key: 'audio', order: 5 }
  const role = node.role ?? (node.io ? 'input' : 'work')
  return { key: role, order: { work: 6, universal: 7, input: 8, output: 9 }[role] ?? 9 }
}
