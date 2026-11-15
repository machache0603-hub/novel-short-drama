import { currentImage } from './imageTask'
import type { FlowNode, NodeAttachment } from './types'

// 标题是用户在画布上采用的名字；数字标题也可能是用户命名，不能擅自替换。
export function imageNodeName(node: FlowNode): string {
  return node.title.trim() || currentImage(node)?.attachment.name || '未命名图片'
}

// 名称仅供展示与新任务快照使用，资产身份、历史原名和当前版本都不在这里改写。
export function imageNodeReference(node: FlowNode): NodeAttachment | undefined {
  const selected = currentImage(node)
  return selected ? { ...selected.attachment, name: imageNodeName(node) } : undefined
}

// 记号仍按节点 ID 绑定；名称中的语法字符只替换显示标签，不改变实际用户命名。
export function imageNodeToken(nodeId: string, name: string): string {
  const label = name.replace(/[{}\r\n]/g, ' ').trim() || '未命名图片'
  return `{{图片:${nodeId}:${label}}}`
}
