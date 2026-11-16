import type { EditableGraph, FlowNode, NodeRole, VideoParams } from '../types'
import type { AgentPreview } from '../../../../components/Agent/logic/types'
import { connectCanvasNodes } from '../canvasConnections'
import { disconnectReferenceSource } from '../disconnectReference'
import { editableInputPatch, hasTextUpstream } from '../taskInput'
import { pruneGroups } from '../workflowGroups'

export type CanvasCommand =
  | { type: 'create_node'; kind: NodeRole | 'text'; id?: string; title?: string; input?: string; model?: string; position?: { x: number; y: number }; params?: Record<string, unknown> }
  | { type: 'update_node'; id: string; title?: string; input?: string; model?: string; params?: Record<string, unknown> }
  | { type: 'connect' | 'disconnect'; from: string; to: string }
  | { type: 'delete_nodes' | 'select'; ids: string[] }
  | { type: 'group'; ids: string[]; name?: string }
  | { type: 'arrange' }
  | { type: 'focus'; id: string }
export interface CommandHost {
  scope: () => string
  graph: () => EditableGraph
  blocked: () => string
  locked: (id: string) => boolean
  seed: (kind: NodeRole, id: string) => FlowNode
  validateNode: (node: FlowNode, command: Extract<CanvasCommand, { type: 'create_node' | 'update_node' }>) => string
  flushDrafts: () => void
  transact: (apply: () => void) => string
  execute: (command: CanvasCommand, aliases: Map<string, string>) => void
  undo: (id: string) => void
  save: () => Promise<unknown>
}
export interface CommandPreview extends AgentPreview { commands: CanvasCommand[]; scope: string }
const allowed: Record<string, string[]> = { create_node: ['type','kind','id','title','input','model','position','params'], update_node: ['type','id','title','input','model','params'], connect: ['type','from','to'], disconnect: ['type','from','to'], delete_nodes: ['type','ids'], select: ['type','ids'], group: ['type','ids','name'], arrange: ['type'], focus: ['type','id'] }
const parameterKeys = ['aspectRatio','durationSec','resolution','mode','seed','quality','generateAudio','cameraMovement']
const roleNames:Record<string,string>={input:'输入任务',output:'输出任务',work:'文字任务',universal:'万能任务',image:'图片任务',video:'视频任务'}
const fieldNames:Record<string,string>={title:'标题',input:'正文',model:'模型',aspectRatio:'画幅',durationSec:'时长（秒）',resolution:'分辨率',mode:'参考模式',seed:'随机种子',quality:'图片质量',generateAudio:'生成声音',cameraMovement:'运镜'}
function requireText(value: unknown, label: string, maximum = 128): asserts value is string { if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new Error(`${label}不合法`) }
export function parseCanvasCommands(value: unknown): CanvasCommand[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100 || new TextEncoder().encode(JSON.stringify(value)).byteLength > 65536) throw new Error('命令须为1～100项，且不超过64KB')
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || !allowed[raw.type] || Object.keys(raw).some(key => !allowed[raw.type].includes(key))) throw new Error('命令类型或字段不支持')
    const c = raw as Record<string, unknown>
    for (const field of ['id','from','to','model']) if (field in c) requireText(c[field], field)
    for (const field of ['title','name','input']) if (field in c && (typeof c[field] !== 'string' || (c[field] as string).length > (field === 'input' ? 32000 : 160))) throw new Error('标题或正文不合法')
    if ('title' in c && !(c.title as string).trim()) throw new Error('标题不能为空')
    if (['update_node','focus'].includes(raw.type)) requireText(c.id, '任务编号')
    if (['connect','disconnect'].includes(raw.type)) { requireText(c.from, '来源'); requireText(c.to, '目标') }
    if (['delete_nodes','group','select'].includes(raw.type)) { if (!Array.isArray(c.ids) || !c.ids.length || c.ids.length > 500) throw new Error('任务列表不合法'); c.ids.forEach(id => requireText(id, '任务编号')); if (new Set(c.ids).size !== c.ids.length) throw new Error('任务列表重复') }
    if (raw.type === 'create_node' && !['text','input','output','work','universal','image','video'].includes(raw.kind)) throw new Error('任务类型不支持')
    if ('position' in c) { const p = c.position as Record<string, unknown>; if (!p || Object.keys(p).some(key => !['x','y'].includes(key)) || typeof p.x !== 'number' || typeof p.y !== 'number' || !Number.isFinite(p.x) || !Number.isFinite(p.y) || Math.max(Math.abs(p.x), Math.abs(p.y)) > 1000000) throw new Error('位置不合法') }
    if ('params' in c) { if (!c.params || typeof c.params !== 'object' || Array.isArray(c.params) || Object.keys(c.params).some(key => !parameterKeys.includes(key))) throw new Error('参数字段不支持') }
  }
  // 复制模型输入，避免预览后原对象被更改。
  return structuredClone(value) as CanvasCommand[]
}
function patchNode(node: FlowNode, c: Extract<CanvasCommand, { type: 'update_node' | 'create_node' }>, graph: EditableGraph): FlowNode {
  let next = { ...node, ...(c.title !== undefined ? { title: c.title, titleSource: 'user' as const } : {}), ...(c.model !== undefined ? { model: c.model } : {}) }
  if (c.input !== undefined) {
    if (node.role === 'image') next = { ...next, image: { ...next.image, prompt: c.input } }
    else { const patch = editableInputPatch(next, hasTextUpstream(node.id, graph.nodes, graph.edges), c.input); if (!patch) throw new Error('此任务正文由上游提供，不能直接覆盖'); next = { ...next, ...patch } }
  }
  if (c.params) {
    if (node.role === 'video') next = { ...next, video: { ...next.video, ...c.params } as VideoParams }
    else if (node.role === 'image') next = { ...next, image: { ...next.image, ...c.params } }
    else throw new Error('文字任务不支持图片或视频参数')
  }
  return next
}
export function createCanvasCommandBus(host: CommandHost) {
  function plan(value: unknown) {
    const commands = parseCanvasCommands(value), blocked = host.blocked(); if (blocked) throw new Error(blocked)
    let graph = host.graph(); const lines: string[] = [], deleted = new Set<string>()
    // 记录预览涉及的已有任务（不含新建和整体整理），供助手高亮和定位。
    const existing = new Set(graph.nodes.map(node => node.id)), touched = new Set<string>()
    const touch = (...ids: string[]) => ids.forEach(id => { if (existing.has(id)) touched.add(id) })
    const get = (id: string) => { const n = graph.nodes.find(node => node.id === id); if (!n) throw new Error(`任务 ${id} 已不存在`); return n }
    const editable = (id: string) => { const n = get(id); if (host.locked(id) || n.autoOutputFor || n.mediaDisplayOnly || n.imageDisplayOnly) throw new Error(`任务「${n.title}」正在执行、上传或为只读，不能修改`); return n }
    commands.forEach((c, index) => {
      if (c.type === 'update_node' || c.type === 'focus') touch(c.id)
      else if (c.type === 'connect' || c.type === 'disconnect') touch(c.from, c.to)
      else if (c.type === 'delete_nodes' || c.type === 'group' || c.type === 'select') touch(...c.ids)
      switch (c.type) {
        case 'create_node': {
          const kind = c.kind === 'text' ? 'work' : c.kind, id = c.id ?? `new:${index + 1}`
          if (graph.nodes.some(n => n.id === id)) throw new Error('新任务临时编号重复')
          const node = patchNode(host.seed(kind, id), c, graph), issue = host.validateNode(node, c); if (issue) throw new Error(issue)
          graph = { ...graph, nodes: [...graph.nodes, node] }; lines.push(`新建${roleNames[kind]}「${node.title}」${c.input !== undefined ? `\n正文：${c.input}` : ''}${c.params ? `\n${Object.entries(c.params).map(([key,value])=>`${fieldNames[key]}：${String(value)}`).join('\n')}` : ''}`); break
        }
        case 'update_node': {
          const before = editable(c.id), after = patchNode(before, c, graph), issue = host.validateNode(after, c); if (issue) throw new Error(issue)
          graph = { ...graph, nodes: graph.nodes.map(n => n.id === c.id ? after : n) }
          const parameters = (before.role === 'video' ? before.video : before.image) as Record<string, unknown> | undefined
          const changes = Object.entries({ title: c.title, input: c.input, model: c.model, ...c.params }).filter(([,value]) => value !== undefined).map(([key,value]) => `${fieldNames[key]}：${key === 'title' ? before.title : key === 'input' ? before.role === 'image' ? before.image?.prompt ?? before.input : before.videoInputOverride ?? before.input : key === 'model' ? before.model : parameters?.[key] ?? '默认'} → ${String(value)}`)
          if (!changes.length) throw new Error('修改任务没有提供任何改动'); lines.push(`「${before.title}」\n${changes.join('\n')}`); break
        }
        case 'connect': {
          editable(c.from); editable(c.to); const result = connectCanvasNodes(graph.nodes, graph.edges, c.from, c.to, 'right', 'left'); if (!result.nodes || !result.edges) throw new Error(result.error)
          graph = { ...graph, nodes: result.nodes, edges: result.edges }; lines.push(`连接「${get(c.from).title}」→「${get(c.to).title}」`); break
        }
        case 'disconnect': {
          editable(c.from); editable(c.to); if (!graph.edges.some(e => e.from === c.from && e.to === c.to && e.kind !== 'version')) throw new Error('连线已不存在')
          lines.push(`断开「${get(c.from).title}」→「${get(c.to).title}」`); graph = disconnectReferenceSource(graph, c.to, c.from); break
        }
        case 'delete_nodes': {
          c.ids.forEach(id => { const n = editable(id); lines.push(`删除「${n.title}」及关联连线`); deleted.add(id) })
          const ids = new Set(c.ids), nodes = graph.nodes.filter(n => !ids.has(n.id)); graph = { nodes, edges: graph.edges.filter(e => !ids.has(e.from) && !ids.has(e.to)), groups: pruneGroups(graph.groups, new Set(nodes.map(n => n.id))) }; break
        }
        case 'group': {
          c.ids.forEach(editable); if (graph.groups.some(g => g.nodeIds.some(id => c.ids.includes(id)))) throw new Error('任务已有分组，请先在画布解散原分组')
          graph = { ...graph, groups: [...graph.groups, { id: `preview:${index}`, name: c.name || '新分组', nodeIds: c.ids, collapsed: false }] }; lines.push(`分组「${c.name || '新分组'}」：${c.ids.map(id=>get(id).title).join('、')}`); break
        }
        case 'arrange': graph.nodes.forEach(n => editable(n.id)); lines.push('按现有画布规则整理任务位置，保留名称、正文、参数和连线'); break
        case 'focus': get(c.id); lines.push(`定位「${get(c.id).title}」`); break
        case 'select': c.ids.forEach(get); lines.push(`选中 ${c.ids.length} 个任务`); break
      }
    })
    return { commands, lines, destructiveCount: deleted.size, nodeIds: [...touched] }
  }
  function preview(value: unknown): CommandPreview {
    const planned = plan(value), scope = host.scope(), baseline = host.graph()
    let applied = false
    return { ...planned, scope,
      async apply(confirmedLargeDelete) {
        if (applied || scope !== host.scope()) throw new Error('此操作已应用或画布已切换，请重新预览')
        // 草稿先独立进入原保存/历史队列；之后再核对预览依赖，避免覆盖确认期间的编辑。
        host.flushDrafts()
        const current = host.graph()
        if (current.nodes !== baseline.nodes || current.edges !== baseline.edges || current.groups !== baseline.groups) throw new Error('画布或编辑器草稿已变化，请让助手重新预览后应用')
        plan(planned.commands)
        if (planned.destructiveCount > 10 && !confirmedLargeDelete) throw new Error('超过10个任务的删除需要再次确认')
        const undoId = host.transact(() => { const aliases = new Map<string, string>(); planned.commands.forEach(command => host.execute(command, aliases)) })
        applied = true
        // 由现有队列提示“未保存”，图上的已应用修改和撤销入口保留。
        void host.save()
        return { undoId }
      },
      undo(id) { if (scope !== host.scope()) throw new Error('画布已切换，不能撤销此操作'); host.flushDrafts(); host.undo(id); void host.save() },
    }
  }
  return { validate: (value: unknown) => { try { plan(value); return { valid: true, error: '' } } catch (error) { return { valid: false, error: error instanceof Error ? error.message : '命令不合法' } } }, preview, apply: (value: CommandPreview, confirmedLargeDelete = false) => value.apply(confirmedLargeDelete), undo: (id: string) => host.undo(id) }
}
