// 锦囊页公共类型。
import type { CharacterKind } from '../../../api/preset'

export type PresetTab = 'prompts' | 'characters'

// 角色分类的中文标签与名册分组顺序
export const KIND_LABELS: Record<CharacterKind, string> = {
  character: '人物',
  scene: '场景',
  prop: '道具',
}
export const KIND_ORDER: CharacterKind[] = ['character', 'scene', 'prop']

// 编辑弹窗按资料类型展示准确文案，避免场景、道具仍被称为“角色”。
export const KIND_EDITOR_COPY: Record<CharacterKind, {
  noun: string
  nameLabel: string
  descriptionLabel: string
  descriptionPlaceholder: string
  mediaHint: string
  imageNotePlaceholder: string
  deleteLabel: string
}> = {
  character: {
    noun: '人物',
    nameLabel: '人物名字',
    descriptionLabel: '人物描述(@ 引用时注入 AI 任务)',
    descriptionPlaceholder: '外貌、年龄、性格、身份、口癖与核心冲突…',
    mediaHint: '素材按人物目录归档并以人物资料命名',
    imageNotePlaceholder: '形象名称:如 日常装 / 战损…',
    deleteLabel: '删除人物',
  },
  scene: {
    noun: '场景',
    nameLabel: '场景名称',
    descriptionLabel: '场景描述(@ 引用时注入 AI 任务)',
    descriptionPlaceholder: '地点、时间、天气、光线、空间结构、氛围与标志性环境…',
    mediaHint: '素材按场景目录归档并以场景资料命名',
    imageNotePlaceholder: '画面名称:如 全景 / 夜景 / 内景…',
    deleteLabel: '删除场景',
  },
  prop: {
    noun: '道具',
    nameLabel: '道具名称',
    descriptionLabel: '道具描述(@ 引用时注入 AI 任务)',
    descriptionPlaceholder: '外观、材质、尺寸、用途、使用方式与特殊效果…',
    mediaHint: '素材按道具目录归档并以道具资料命名',
    imageNotePlaceholder: '外观名称:如 正面 / 展开 / 使用状态…',
    deleteLabel: '删除道具',
  },
}

// 分类目录的来源:平台(服务器资产库)/ 本地(本机目录,File System Access)
export type DirSource = 'platform' | 'local'

// 每个分类的形象保存目标:来源 + 目录路径
export interface KindTarget {
  source: DirSource
  dir: string
}

// 把导入 JSON / 外部输入的分类字段归一到已知代码,未知回落到 fallback
export function toKind(raw: unknown, fallback: CharacterKind): CharacterKind {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'scene' || s === '场景') return 'scene'
  if (s === 'prop' || s === '道具' || s === 'item') return 'prop'
  if (s === 'character' || s === '人物' || s === '角色') return 'character'
  return fallback
}

// 一条附加提示词的编辑表单
export interface PromptExtraForm {
  title: string // 名称,如「晨曦」
  note: string // 用途描述:这段是干什么用的
  body: string // 提示词内容
}

// 提示词编辑弹窗表单;id 为 0 表示新建
export interface PromptForm {
  id: number
  title: string
  category: string
  body: string
  extras: PromptExtraForm[] // 附加提示词,每条独立,复制主提示词时不带
}

// 关系称谓编辑弹层;id 为 null 表示新建关系
export interface RelationEdit {
  id: number | null
  aId: number
  bId: number
  labelAb: string // A 是 B 的 X
  labelBa: string // B 是 A 的 X
}
