import type { ApiWfNode } from '../../../api/workflow'
import type { FlowNode } from './types'

// 只传可编辑草稿；结果、诊断、计费与执行状态始终由服务端读取。
export function nodeTaskDraft(node: FlowNode): ApiWfNode {
  return { id: node.id, title: node.title, titleSource: node.titleSource, icon: node.icon, io: node.io, x: node.x, y: node.y,
    role: node.role, model: node.model, instructions: node.instructions, instr: node.instr, input: node.input,
    inputMode: node.inputMode, videoInputOverride: node.videoInputOverride, reads: node.reads, writes: node.writes,
    attachments: node.attachments, video: node.video, inputs: node.inputs, outputs: node.outputs,
    image: node.image, imageCategory: node.imageCategory, imageSubject: node.imageSubject, videoPreferred: node.videoPreferred,
    mediaDisplayOnly: node.mediaDisplayOnly, imageDisplayOnly: node.imageDisplayOnly, imageCurrentId: node.imageCurrentId,
    resultCurrentId: node.resultCurrentId, autoOutputFor: node.autoOutputFor }
}
