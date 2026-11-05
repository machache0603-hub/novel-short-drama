import { assetPreviewUrl } from '../../../api/asset'
import type { ApiCharacter } from '../../../api/preset'
import type { FlowEdge, FlowNode, NodeAttachment, NodeRun } from './types'
import { upstreamNodeIndex } from './nodePorts'
import { assembleAutomaticInput, assembleEffectiveInput } from './nodeViews'
import { hasVideoInputOverride, standaloneInput } from './taskInput'

export function inputSources(node: FlowNode, nodes: FlowNode[], edges: FlowEdge[], states: Record<string, NodeRun>, characters: ApiCharacter[]) {
  const byId = new Map(nodes.map(item => [item.id, item])), upstream = upstreamNodeIndex(edges)
  const ids = upstream.get(node.id) ?? []
  const automatic = assembleAutomaticInput(node, byId, upstream, states), current = assembleEffectiveInput(node, byId, upstream, states)
  const texts = ids.length ? ids.flatMap(id => { const source = byId.get(id); return source ? [{ id, title: source.title, text: states[id]?.output ?? '', ready: states[id]?.status === 'done', truncated: !!states[id]?.outputTruncated }] : [] })
    : [{ id: node.id, title: '本任务输入', text: standaloneInput(node), ready: true, truncated: false }]
  const files: (NodeAttachment & { sourceId: string; source: string; thumb: string })[] = []
  const seen = new Set<string>()
  function add(source: FlowNode, attachment: NodeAttachment) {
    const key = `${source.id}:${attachment.assetId}`
    if (seen.has(key)) return
    seen.add(key)
    files.push({ ...attachment, sourceId: source.id, source: source.id === node.id ? '本任务附件' : source.title, thumb: attachment.kind === 'img' ? assetPreviewUrl(attachment.assetId) : '' })
  }
  for (const attachment of node.attachments ?? []) add(node, attachment)
  if (node.role === 'video') for (const id of ids) { const source = byId.get(id); if (source) for (const attachment of source.attachments ?? []) if (attachment.kind === 'img') add(source, attachment) }
  for (const match of current.matchAll(/\{\{图片:([^:}]+):([^}]+)\}\}/g)) {
    const source = byId.get(match[1]), attachment = source?.attachments?.find(item => item.name === match[2] && item.kind === 'img')
    if (source && attachment) add(source, attachment)
  }
  const names = new Set([...current.matchAll(/\{\{角色:([^}]+)\}\}/g)].map(match => match[1]))
  const roles = characters.filter(character => names.has(character.name) || character.aliases.some(name => names.has(name))).map(character => ({ id: character.id, name: character.name, description: character.description, thumb: character.images.length ? assetPreviewUrl((character.images.find(image => image.isPrimary) ?? character.images[0]).assetId) : '' }))
  return { nodeId: node.id, title: node.title, texts, files, roles, automatic, current, overridden: hasVideoInputOverride(node), canRestore: node.role === 'video' && ids.length > 0 && hasVideoInputOverride(node) }
}
export type InputSourceView = ReturnType<typeof inputSources>
