import type { FlowNode, FlowEdge } from './types'

// 起始任务只展示正文。旧工作流曾把正文保存在 instr，因此仅在 input 为空时回落到 instr；
// instructions 是隐藏的任务级 system 指令，绝不能混入用户输入。
export function standaloneInput(node: Pick<FlowNode, 'instr' | 'input'>): string {
  return typeof node.input === 'string' && node.input !== '' ? node.input : node.instr ?? ''
}

export function inputPatch(input: string): Pick<FlowNode, 'input' | 'instr' | 'inputMode'> {
  // 编辑正文时保留 instructions；清空旧 instr，避免兼容回落再次显示旧正文。
  return { input, instr: '', inputMode: 'override' }
}

// 独立字段区分「跟随上游」与「本块主动清空」，不重新启用历史 inputMode。
export function hasVideoInputOverride(node: FlowNode): boolean {
  return node.role === 'video' && typeof node.videoInputOverride === 'string'
}

export function canEditConnectedText(node: Pick<FlowNode, 'role'>): boolean {
  return node.role == null || node.role === 'work' || node.role === 'universal'
}

export function editableInputPatch(node: FlowNode, hasUpstream: boolean, input: string): Partial<FlowNode> | null {
  if (node.role === 'video' && (hasUpstream || hasVideoInputOverride(node))) {
    // 视频块的本地正文覆盖同样不能清除隐藏任务指令。
    return { videoInputOverride: input, instr: '' }
  }
  // 普通/万能文本任务保留一段本块正文,同时把直接上游输出作为上下文传入。
  // 输入/输出直通块仍然只读,它们的职责是原样传递上游正文。
  return hasUpstream && !canEditConnectedText(node) ? null : inputPatch(input)
}

export function hasTextUpstream(id: string, nodes: FlowNode[], edges: FlowEdge[]) {
 return edges.some(edge => edge.to === id && edge.kind !== 'version' && nodes.some(node => node.id === edge.from && node.role !== 'image' && !node.mediaDisplayOnly))
}
