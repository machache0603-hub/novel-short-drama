import { useRef, useState } from 'react'
import type { ApiImageMerge } from '../../../api/workflow'
import { buildImageMergePlan, imageMergeAffectedIds, imageMergeChoices, imageMergeSnapshotMatches, imageMergeSourceVersions, imageMergeVersionKey, imageMergeVersions, pendingImageMerges, type ImageMergeChoice, type ImageMergeLimits, type ImageMergePlan, type RecordedImageMerge } from './imageMerge'
import { currentImage } from './imageTask'
import { assetPreviewUrl } from '../../../api/asset'
import { useStableEvent } from './useStableEvent'
import type { EditableGraph, FlowNode } from './types'

interface Options extends ImageMergeLimits {
  scope: string
  entry: number
  readGeneration: () => unknown
  readScope: () => string
  readGraph: () => EditableGraph
  prepare: () => Promise<boolean>
  flushDrafts: () => void
  blocked: (ids: readonly string[]) => string
  apply: (plan: ImageMergePlan) => Promise<boolean>
  makeId: () => string
  notify: (message: string) => void
}
interface Dialog { scope: string; entry: number; generation: unknown; base: EditableGraph; choices: ImageMergeChoice[]; error: string; applied: boolean; acknowledged: boolean }

export function useImageMerge(options: Options) {
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false), mappings = useRef(new Map<string, RecordedImageMerge[]>())
  const read = useStableEvent(options.readGraph), blocked = useStableEvent(options.blocked), prepare = useStableEvent(options.prepare), apply = useStableEvent(options.apply)
  async function open(mode: 'same-name' | 'selection', ids: readonly string[] = [], targetId?: string) {
    if (pending.current) return
    const scope = options.readScope()
    const generation = options.readGeneration()
    if (!scope) return
    pending.current = true; setBusy(true)
    try {
      options.flushDrafts()
      const before = read(), candidates = imageMergeChoices(before, mode, ids, targetId)
      if (!candidates.length) throw new Error(mode === 'same-name' ? '没有找到名称完全相同的其他图片块。' : '请至少选择两个图片块。')
      const participants = candidates.flatMap(choice => choice.nodeIds), reason = blocked(imageMergeAffectedIds(before, participants))
      if (reason) throw new Error(reason)
      if (!await prepare() || options.readScope() !== scope || options.readGeneration() !== generation) return
      const graph = read(), choices = imageMergeChoices(graph, mode, ids, targetId)
      if (!choices.length) throw new Error('候选图片已变化，请重新选择。')
      if (choices.some(choice => choice.nodeIds.some(id => !graph.nodes.find(node => node.id === id)?.taskRevision))) throw new Error('图片版本尚未取得保存确认，请刷新核对后重新合并。')
      // 先完整验证，不允许缺少当前采用图的候选进入确认阶段。
      buildImageMergePlan(graph, choices, options.makeId, options)
      setDialog({ scope, entry: options.entry, generation, base: graph, choices, error: '', applied: false, acknowledged: false })
    } catch (error) { options.notify(error instanceof Error ? error.message : '无法准备图片合并，请重试。') }
    finally { pending.current = false; setBusy(false) }
  }
  function close() { if (!pending.current) setDialog(null) }
  function change(key: string, patch: Partial<ImageMergeChoice>) {
    if (pending.current) return
    setDialog(previous => previous && !previous.applied ? { ...previous, error: '', acknowledged: false, choices: previous.choices.map(choice => choice.key === key ? { ...choice, ...patch } : choice) } : previous)
  }
  function target(key: string, nodeId: string) {
    const node = dialog?.base.nodes.find(item => item.id === nodeId), version = node && currentImage(node)
    if (version) change(key, { targetId: nodeId, currentKey: imageMergeVersionKey(nodeId, version.id) })
  }
  async function confirm() {
    if (!dialog || dialog.applied || pending.current || dialog.scope !== options.readScope() || dialog.generation !== options.readGeneration()) return
    pending.current = true; setBusy(true)
    const context = dialog
    try {
      options.flushDrafts()
      const graph = read(), participants = context.choices.filter(choice => choice.enabled).flatMap(choice => choice.nodeIds), ids = imageMergeAffectedIds(context.base, participants)
      if (ids.some(id => !participants.includes(id)) && !context.acknowledged) throw new Error('请先确认已经核对受影响的下游任务。')
      if (!imageMergeSnapshotMatches(context.base, graph, participants)) throw new Error('图片、采用版本或受影响的任务范围已变化，请关闭后重新核对合并。')
      const reason = blocked(ids)
      if (reason) throw new Error(reason)
      const plan = buildImageMergePlan(graph, context.choices, options.makeId, options)
      const finalReason = blocked(plan.affectedIds)
      if (finalReason) throw new Error(finalReason)
      mappings.current.set(context.scope, [...mappings.current.get(context.scope) ?? [], ...plan.requests.map(request => ({ request, sourceRevision: graph.nodes.find(node => node.id === request.sourceNodeId)!.taskRevision! }))])
      // 在任何 await 前一次应用完整计划；保存失败保留可撤销草稿，不能再次合并。
      setDialog(previous => previous === context ? { ...previous, applied: true } : previous)
      const saved = await apply(plan)
      if (options.readScope() !== context.scope || options.readGeneration() !== context.generation) return
      if (saved) { setDialog(null); options.notify(`已合并 ${plan.participantIds.length} 个图片块并保存；可撤销。`) }
      else setDialog(previous => previous?.scope === context.scope ? { ...previous, applied: true, error: '已在当前画布合并，但保存尚未成功。请关闭窗口后使用保存重试，或撤销；不要再次合并。' } : previous)
    } catch (error) { if (options.readScope() === context.scope && options.readGeneration() === context.generation) setDialog(previous => previous?.scope === context.scope ? { ...previous, error: error instanceof Error ? error.message : '合并未完成，请重新核对。' } : previous) }
    finally { pending.current = false; setBusy(false) }
  }
  const shown = dialog?.scope === options.scope && dialog.entry === options.entry ? dialog : null
  const choices = shown?.choices.map(choice => ({ ...choice, title: choice.key === 'selection' ? '所选图片' : choice.key,
    nodes: choice.nodeIds.flatMap(id => { const node = shown.base.nodes.find(item => item.id === id), version = node && currentImage(node); return node && version ? [{ id, title: node.title, thumb: assetPreviewUrl(version.attachment.assetId), versions: imageMergeVersions(shown.base, choice).filter(item => item.nodeId === id).length }] : [] }),
    versions: imageMergeVersions(shown.base, choice).map(version => ({ ...version, thumb: assetPreviewUrl(version.assetId) })) })) ?? []
  const participants = shown?.choices.filter(choice => choice.enabled).flatMap(choice => choice.nodeIds) ?? []
  const affected = shown ? imageMergeAffectedIds(shown.base, participants).filter(id => !participants.includes(id)).flatMap(id => { const node = shown.base.nodes.find(item => item.id === id); return node ? [{ id, title: node.title }] : [] }) : []
  return { opened: !!shown, choices, affected, error: shown?.error ?? '', applied: shown?.applied ?? false, acknowledged: shown?.acknowledged ?? false, busy, canConfirm: !!shown && !shown.applied && choices.some(choice => choice.enabled) && (!affected.length || shown.acknowledged), close, confirm: () => void confirm(),
    acknowledge: (value: boolean) => { if (!pending.current) setDialog(previous => previous ? { ...previous, acknowledged: value } : previous) },
    setTarget: target, setCurrent: (key: string, value: string) => change(key, { currentKey: value }), toggle: (key: string, enabled: boolean) => change(key, { enabled }),
    openSameName: (nodeId?: string) => {
      const graph = read(), name = nodeId && graph.nodes.find(node => node.id === nodeId)?.title.trim(), ids = name ? graph.nodes.filter(node => node.role === 'image' && node.title.trim() === name).map(node => node.id) : []
      if (nodeId && !name) { options.notify('请先给目标图片块命名。'); return }
      void open('same-name', ids, nodeId)
    }, openSelection: (ids: readonly string[], targetId?: string) => void open('selection', ids, targetId),
    saveRequests: (graph: EditableGraph, savedNodes: readonly FlowNode[]) => pendingImageMerges((mappings.current.get(options.readScope()) ?? []).map(item => item.request), graph, savedNodes),
    sourceVersions: (requests: readonly ApiImageMerge[]) => imageMergeSourceVersions(requests, mappings.current.get(options.readScope()) ?? []),
  }
}
export type ImageMergeUI = ReturnType<typeof useImageMerge>
