import type { ApiVideoModel } from '../../../api/workflow'
import type { FlowNode, FlowGroup, NodeAttachment, VideoParams } from './types'
import { videoParameterError, currentVideoMode, collectVideoReferences, videoReferenceError, videoPromptLengthError } from './videoModes'
import type { FlowEdge } from './types'

export const DEFAULT_BATCH_SEPARATOR = '===任务==='
export const batchHasResult = (node:FlowNode) => !!node.resultCurrentId || !!node.resultHistory?.some(r=>r.state.status==='done'&&r.state.outputAssetId)
export interface BatchCreation { count: number; start: string; prefix: string; columns: number }
export function parseBatchPrompts(text: string, separator: string) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!normalized.trim()) return { prompts: [] as string[], error: '' }
  if (!separator.trim() || /[\r\n]/.test(separator)) return { prompts: [], error: '分隔符必须是非空的单行文字' }
  const parts: string[] = []; let current: string[] = []
  for (const line of normalized.split('\n')) {
    if (line.trim() === separator.trim()) { parts.push(current.join('\n').trim()); current = [] }
    else current.push(line)
  }
  parts.push(current.join('\n').trim())
  const empty = parts.flatMap((p,i) => p ? [] : [i+1])
  return { prompts: parts, error: empty.length ? `第 ${empty.join('、')} 段为空，请检查连续或首尾分隔符` : '' }
}
export function batchNames(config: BatchCreation) {
  if (!Number.isInteger(config.count) || config.count < 1 || config.count > 100) throw new Error('每批创建数量为 1～100')
  if (!/^\d{1,9}$/.test(config.start) || Number(config.start)+config.count-1>999999999) throw new Error('起始编号请输入 0～999999999，且末项不能超出范围')
  if (!Number.isInteger(config.columns) || config.columns < 1 || config.columns > 10) throw new Error('每行任务数量为 1～10')
  if (config.prefix.length > 40) throw new Error('名称前缀最多 40 字')
  return Array.from({length:config.count},(_,i)=> config.prefix+(Number(config.start)+i).toString().padStart(config.start.length,'0'))
}
export function createBatchNodes(config: BatchCreation, template: FlowNode, existing: FlowNode[], prompts: string[], makeId: () => string, x: number, y: number) {
  const names = batchNames(config)
  if (prompts.length && prompts.length !== names.length) throw new Error(`识别到 ${prompts.length} 条提示词，创建数量为 ${names.length}，请先对齐数量`)
  const conflict = names.find(name => existing.some(node => node.title === name))
  if (conflict) throw new Error(`画布已有名称「${conflict}」，请调整起始编号或前缀`)
  // 落点区域（含分组标题栏与任务名称留白）空闲时就地创建；与已有任务重叠时放到已有内容下方，
  // 预留分组标题栏与较高图片块的空间，避免组框压住旧任务。已有块按较大尺寸估算。
  const rows = Math.ceil(names.length / config.columns)
  const area = { left: x - 60, top: y - 110, right: x + (Math.min(config.columns, names.length) - 1) * 340 + 236 + 60, bottom: y + (rows - 1) * 300 + 133 + 60 }
  const occupied = existing.some(node => node.x < area.right && node.x + 236 > area.left && node.y < area.bottom && node.y + 420 > area.top)
  const top = occupied ? Math.max(y,...existing.map(node=>node.y+440)) : y
  const nodes = names.map((title,i):FlowNode => ({...structuredClone(template), id:makeId(),title,x:x+i%config.columns*340,y:top+Math.floor(i/config.columns)*300,input:prompts[i]??'',instr:'',videoInputOverride:prompts[i]??''}))
  const group: FlowGroup = {id:'batch_'+makeId(),name:`视频批次 ${names[0]}～${names.at(-1)}`,nodeIds:nodes.map(n=>n.id),collapsed:false}
  return {nodes,group}
}
export function batchNodeIssue(node: FlowNode, model: ApiVideoModel | undefined, nodes: FlowNode[], edges: FlowEdge[]) {
  if (!model || model.ready === false) return '请选择可用视频模型'
  const text = node.videoInputOverride ?? node.input ?? node.instr
  if (!text.trim()) return '尚未填写提示词'
  const mode = currentVideoMode(model,node.video??{})
  const lengthError = videoPromptLengthError(text, model, node.video ?? {})
  if (lengthError) return lengthError
  return videoParameterError(model,node.video??{}) || videoReferenceError(mode,node.video??{},collectVideoReferences(node.id,nodes,edges))
}
export function mergeBatchReferences(node: FlowNode, references: NodeAttachment[]) {
  const all = [...node.attachments??[]]
  for (const reference of references) if (!all.some(a=>a.assetId===reference.assetId)) all.push({...reference})
  return {...node,attachments:all}
}
export function patchBatchSettings(node:FlowNode,model:string,params:VideoParams){
  return {...node,model,video:{...node.video,...params}}
}
export function batchCost(nodes:FlowNode[],models:ApiVideoModel[]) {
  let low=0,high=0,unknown=false
  for(const node of nodes){
    const model=models.find(m=>m.ref===node.model)
    if(model?.protocol==='doubao-canvas-workspace')continue
    if(model?.protocol==='doubao-browser'&&!model.ref.startsWith('browser:pool:'))continue
    const p=model?.price
    if(!p||p.mode==='per_token'){unknown=true;continue}
    const factor=p.mode==='per_second'?(node.video?.durationSec||currentVideoMode(model,node.video??{})?.durationDefault||0):1
    if(!factor||p.min===undefined||p.max===undefined){unknown=true;continue}
    low+=Number(p.min)*factor;high+=Number(p.max)*factor
  }
  const amount=low===high?`¥${low.toFixed(2)}`:`¥${low.toFixed(2)}～¥${high.toFixed(2)}`
  return unknown?`已知部分预计 ${amount}，部分模型费用以实际结算为准`:`预计本站费用 ${amount}`
}
