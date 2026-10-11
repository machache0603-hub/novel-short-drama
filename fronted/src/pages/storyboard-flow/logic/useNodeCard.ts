import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { useStableEvent } from './useStableEvent'
import type { NodeView } from './types'
import { equalMediaItems, isMediaRole } from './nodeMedia'
import { equalPortViews } from './nodePorts'
import type { PortContextMenuHandler } from './useNodePort'

export interface CanvasActions {
onNodeImageAction: (id:string, action:string) => void
onNodeImageHistory: (event: MouseEvent, id: string) => void
onImageSize: (assetId: string, width: number, height: number) => void
nodeElRef: (id: string) => (el: HTMLDivElement | null) => void
onNodeMouseDown: (event: MouseEvent, id: string) => void
onPortMouseDown: (event: MouseEvent, id: string, portId: string) => void
onPortContextMenu: PortContextMenuHandler
onNodeContextMenu: (event: MouseEvent, id: string) => void
onNodeSettingsClick: (event: MouseEvent, id: string) => void
onNodeDeleteClick: (event: MouseEvent, id: string) => void
onNodeRunClick: (event: MouseEvent, id: string) => void
onNodeResumeClick: (event: MouseEvent, id: string) => void
onNodeDoubleClick: (id: string) => void
onNodeRenameStart: (id: string) => void
onNodeRenameCommit: (id: string, title: string) => void
}
export interface NodeCardProps { node: NodeView; actions: CanvasActions; compact: boolean }

export function useCanvasActions(handlers: CanvasActions) {
  const onNodeImageAction = useStableEvent(handlers.onNodeImageAction)
  const onNodeImageHistory = useStableEvent(handlers.onNodeImageHistory)
  const onImageSize = useStableEvent(handlers.onImageSize)
  const nodeElRef = useStableEvent(handlers.nodeElRef)
  const onNodeMouseDown = useStableEvent(handlers.onNodeMouseDown)
  const onPortMouseDown = useStableEvent(handlers.onPortMouseDown)
  const onPortContextMenu = useStableEvent(handlers.onPortContextMenu)
  const onNodeContextMenu = useStableEvent(handlers.onNodeContextMenu)
  const onNodeSettingsClick = useStableEvent(handlers.onNodeSettingsClick)
  const onNodeDeleteClick = useStableEvent(handlers.onNodeDeleteClick)
  const onNodeDoubleClick = useStableEvent(handlers.onNodeDoubleClick)
  const onNodeRenameStart = useStableEvent(handlers.onNodeRenameStart)
  const onNodeRenameCommit = useStableEvent(handlers.onNodeRenameCommit)
  const onNodeRunClick = useStableEvent(handlers.onNodeRunClick)
  const onNodeResumeClick = useStableEvent(handlers.onNodeResumeClick)
  return useMemo(() => ({ onNodeImageAction, onNodeImageHistory, onImageSize, nodeElRef, onNodeMouseDown, onPortMouseDown, onPortContextMenu, onNodeContextMenu, onNodeSettingsClick, onNodeDeleteClick, onNodeDoubleClick, onNodeRenameStart, onNodeRenameCommit, onNodeRunClick, onNodeResumeClick }), [onNodeImageAction, onNodeImageHistory, onImageSize, nodeElRef, onNodeMouseDown, onPortMouseDown, onPortContextMenu, onNodeContextMenu, onNodeSettingsClick, onNodeDeleteClick, onNodeDoubleClick, onNodeRenameStart, onNodeRenameCommit, onNodeRunClick, onNodeResumeClick])
}

// 只比较卡片真正渲染的字段，详情正文变化不应刷新没有展示它的卡片。
const CARD_KEYS = ['resultCount','imageError','mediaDisplayOnly','imageDisplayOnly','imageHistoryCount','videoPreferred','id','title','icon','io','model','statusCls','selected','roleText','statusText','previewLabel','preview','extraPromptPreview','inputPreview','role','statText','canResume','runDisabled','settingsOpen','renaming','mediaEmptyText','mediaNotice'] as const
export function equalNodeCard(a: NodeCardProps, b: NodeCardProps) {
  return a.actions === b.actions && a.compact === b.compact && a.node.x === b.node.x && a.node.y === b.node.y && a.node.width === b.node.width && a.node.height === b.node.height && CARD_KEYS.every((key) => a.node[key] === b.node[key]) && equalMediaItems(a.node.mediaItems, b.node.mediaItems) && equalPortViews(a.node.canvasPorts, b.node.canvasPorts) && equalPortViews(a.node.inputPorts, b.node.inputPorts) && equalPortViews(a.node.outputPorts, b.node.outputPorts) &&
    a.node.imageThumbs.length === b.node.imageThumbs.length && a.node.imageThumbs.every((img, i) => {
      const other = b.node.imageThumbs[i]; return img.assetId === other.assetId && img.name === other.name && img.thumb === other.thumb
    })
}

export function useNodeCard(node: NodeView, actions: CanvasActions) {
  const nodeEl = useRef<HTMLDivElement | null>(null)
  const setNodeEl = useCallback((el: HTMLDivElement | null) => {
    nodeEl.current = el
    actions.nodeElRef(node.id)(el)
  }, [actions, node.id])
  // 布局/撤销改变坐标时回调 ref 不会重新挂载，显式同步坐标。
  useLayoutEffect(() => {
    const el = nodeEl.current
    if (el) el.style.transform = 'translate(' + node.x + 'px, ' + node.y + 'px)'
  }, [node.id, node.x, node.y])
  // 图片加载改变高度时只更新尺寸，不能把拖拽中的实时位置写回旧坐标。
  useLayoutEffect(() => {
    const el = nodeEl.current
    if (el) {
      el.style.width = `${node.width}px`
      el.style.height = `${node.height}px`
    }
  }, [node.id, node.width, node.height])
  function onNaturalSize(width: number, height: number) {
    const media = node.mediaItems[0]
    if (node.role === 'image' && media) actions.onImageSize(media.assetId, width, height)
  }
  function onRenameKey(e: KeyboardEvent<HTMLInputElement>) {
    e.stopPropagation()
    if (e.key === 'Enter') e.currentTarget.blur()
    if (e.key === 'Escape') { e.currentTarget.value = node.title; e.currentTarget.blur() }
  }
  function onRenameStart(e: MouseEvent) { e.stopPropagation(); actions.onNodeRenameStart(node.id) }
  function onMediaKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    e.stopPropagation()
    actions.onNodeDoubleClick(node.id)
  }
  return { onRenameKey, onRenameStart, setNodeEl, mediaNode: isMediaRole(node.role) || !!node.mediaDisplayOnly, onMediaKeyDown, onNaturalSize }
}
