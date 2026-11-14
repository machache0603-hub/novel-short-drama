export const VIDEO_NODE_ACTIONS = [
  { id: 'reshoot', label: '局部重拍', ai: true },
  { id: 'enhance', label: '智能超清', ai: true },
  { id: 'edit', label: '视频编辑', ai: true },
  { id: 'extend', label: '视频延长', ai: true },
  { id: 'frame', label: '截取帧', menu: true },
  { id: 'motion', label: '深度动作捕捉' },
  { id: 'trim', label: '视频修剪' },
  { id: 'audio', label: '分离音频' },
  { id: 'tools', label: '工具', menu: true },
  { id: 'assistant', label: 'AI 助手', menu: true },
] as const
