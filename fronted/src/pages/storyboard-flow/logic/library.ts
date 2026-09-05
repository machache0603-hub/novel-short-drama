// 页面常量表。
import type { NodeRole } from './types'

// 新建节点时可引用的模板形态(空白任务或后端模板库条目)
export interface NodeSeed {
  title: string
  icon?: string
  instructions?: string
  instr?: string
  model?: string
  io?: boolean // 直通块(输入/输出):不调用 AI
  role?: NodeRole
}

// 右键菜单可选的块:输入/输出为直通块,工作块为 AI 任务,万能块 = 输入 + AI + 输出全能力,
// 图片块挂载图片供下游 @ 引用,视频生成块按提示词 + 参考图 + 参考音频产出视频
export const ROLE_SEEDS: Record<NodeRole, NodeSeed> = {
  input: { title: '输入', icon: 'input', io: true, role: 'input', instr: '' },
  output: { title: '输出', icon: 'output', io: true, role: 'output', instr: '' },
  work: { title: '新任务', icon: 'custom', role: 'work' },
  universal: { title: '万能任务', icon: 'custom', role: 'universal', instr: '(万能块)可直接粘贴输入、编写提示词调用 AI,输出可再连给下游…' },
  image: { title: '图片', icon: 'image', io: true, role: 'image', instr: '' },
  video: { title: '视频生成', icon: 'shot', role: 'video', instr: '' },
}

export const BLANK_SEED: NodeSeed = { title: '新任务', icon: 'custom' }

export const STATE_TEXT: Record<string, string> = {
  idle: '未运行',
  queued: '排队',
  running: '运行中',
  done: '完成',
  failed: '失败',
}

export const DEFAULT_WORKFLOW_NAME = '未命名工作流'
