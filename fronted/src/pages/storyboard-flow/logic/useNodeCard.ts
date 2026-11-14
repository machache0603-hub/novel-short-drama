import type { CanvasDownloadBusy } from './canvasSaveFile'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { useStableEvent } from './useStableEvent'
import type { NodeView } from './types'
import { equalMediaItems, isMediaRole } from './nodeMedia'
import { equalPortViews } from './nodePorts'
import type { PortContextMenuHandler } from './useNodePort'
import { assetPreviewUrl } from '../../../api/asset'
import { CanvasPreviewMemoryContext } from './useCanvasPreviewMemory'
import { imagePreviewUrl } from '../../../utils/mediaPreview'
import type { VideoResultNavigation } from './videoResultNavigation'

export interface CanvasActions {
onNodeStopVideo?: (id: string) => Promise<void>
onNodeRetryVideo?: (id: string, runId: string) => Promise<void>
downloadBusy?: CanvasDownloadBusy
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
onNodeDoubleClick: (id: string, centerViewport?: boolean) => void
onNodeRenameStart: (id: string) => void
onNodeRenameCommit: (id: string, title: string) => void
}
export interface NodeCardProps { node: NodeView; actions: CanvasActions; compact: boolean; overview?: boolean; dormant?: boolean; searchMatched?: boolean; videoHistory?: VideoResultNavigation }

export function useCanvasActions(handlers: CanvasActions) {
  const hasVideoControl = !!handlers.onNodeStopVideo
  const stopVideo = useStableEvent(async (id: string) => { await handlers.onNodeStopVideo?.(id) })
  const hasVideoRetry = !!handlers.onNodeRetryVideo
  const retryVideo = useStableEvent(async (id: string, runId: string) => { await handlers.onNodeRetryVideo?.(id, runId) })
  const downloadBusy = handlers.downloadBusy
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
  return useMemo(() => ({ onNodeRetryVideo: hasVideoRetry ? retryVideo : undefined, onNodeStopVideo: hasVideoControl ? stopVideo : undefined, downloadBusy, onNodeImageAction, onNodeImageHistory, onImageSize, nodeElRef, onNodeMouseDown, onPortMouseDown, onPortContextMenu, onNodeContextMenu, onNodeSettingsClick, onNodeDeleteClick, onNodeDoubleClick, onNodeRenameStart, onNodeRenameCommit, onNodeRunClick, onNodeResumeClick }), [hasVideoRetry, retryVideo, hasVideoControl, stopVideo, downloadBusy, onNodeImageAction, onNodeImageHistory, onImageSize, nodeElRef, onNodeMouseDown, onPortMouseDown, onPortContextMenu, onNodeContextMenu, onNodeSettingsClick, onNodeDeleteClick, onNodeDoubleClick, onNodeRenameStart, onNodeRenameCommit, onNodeRunClick, onNodeResumeClick])
}

// 只比较卡片真正渲染的字段，详情正文变化不应刷新没有展示它的卡片。
const CARD_KEYS = ['videoReviewRejected','videoRetryRunId','statePreview','submissionFeedback','error','resultCount','imageError','videoProgress', 'videoProgressLabel', 'videoPaused','videoStopLabel', 'imageProgress','imageProgressAssetId','imageProgressCompact','imagePaused','mediaDisplayOnly','imageDisplayOnly','imageHistoryCount','videoPreferred','id','title','icon','io','model','statusCls','selected','multiSelected','roleText','statusText','previewLabel','preview','extraPromptPreview','inputPreview','role','statText','canResume','runDisabled','settingsOpen','renaming','mediaEmptyText','mediaNotice'] as const
export function equalNodeCard(a: NodeCardProps, b: NodeCardProps) {
  if (a.overview !== b.overview || a.dormant !== b.dormant) return false
  if (a.node.videoResumeRunId !== b.node.videoResumeRunId) return false
  if (a.videoHistory !== b.videoHistory) return false
  if (a.node.videoProgressKind !== b.node.videoProgressKind) return false
  if (a.searchMatched !== b.searchMatched || a.node.queuePosition !== b.node.queuePosition || a.node.queueTotal !== b.node.queueTotal) return false
  return a.actions === b.actions && a.compact === b.compact && a.node.x === b.node.x && a.node.y === b.node.y && a.node.width === b.node.width && a.node.height === b.node.height && CARD_KEYS.every((key) => a.node[key] === b.node[key]) && equalMediaItems(a.node.mediaItems, b.node.mediaItems) && equalPortViews(a.node.canvasPorts, b.node.canvasPorts) && equalPortViews(a.node.inputPorts, b.node.inputPorts) && equalPortViews(a.node.outputPorts, b.node.outputPorts) &&
    a.node.imageThumbs.length === b.node.imageThumbs.length && a.node.imageThumbs.every((img, i) => {
      const other = b.node.imageThumbs[i]; return img.assetId === other.assetId && img.name === other.name && img.thumb === other.thumb
    })
}

export function useNodeCard(node: NodeView, actions: CanvasActions) {
  const previewMemory = useContext(CanvasPreviewMemoryContext)
  const primaryMedia = node.mediaItems[0]
  const retainedPreview = primaryMedia?.kind === 'image' && previewMemory?.get(`${previewMemory.scope}:${imagePreviewUrl(primaryMedia.url, primaryMedia.assetId)?.split('?')[0]}`)
  const [loadedMedia, setLoadedMedia] = useState<string>()
  const canvasThumbs = useMemo(() => node.imageThumbs.slice(0, 4).map(item => ({ ...item, preview: assetPreviewUrl(item.assetId) })), [node.imageThumbs])
  function onThumbnailError(event: React.SyntheticEvent<HTMLImageElement>) {
    const image = event.currentTarget
    image.alt = '预览暂不可用'
  }
  const nodeEl = useRef<HTMLDivElement | null>(null)
  const setNodeEl = useCallback((el: HTMLDivElement | null) => {
    nodeEl.current = el
    actions.nodeElRef(node.id)(el)
  }, [actions, node.id])
  // 布局改变坐标时回调 ref 不会重新挂载，显式同步坐标。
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
  useEffect(() => {
    if (!node.renaming) return
    // Canvas gestures prevent the browser's default focus change. Commit the
    // title before their handlers run, including an immediate Save click.
    const onOutsidePointer = (event: PointerEvent) => {
      const input = nodeEl.current?.querySelector<HTMLInputElement>('input[aria-label="重命名任务块"]')
      if (input && document.activeElement === input && event.target instanceof Node && !input.contains(event.target)) input.blur()
    }
    document.addEventListener('pointerdown', onOutsidePointer, true)
    return () => document.removeEventListener('pointerdown', onOutsidePointer, true)
  }, [node.renaming])
  function onNaturalSize(width: number, height: number) {
    const media = node.mediaItems[0]
    if (media?.kind === 'image') setLoadedMedia(media.url)
    if (node.role === 'image' && media) actions.onImageSize(media.assetId, width, height)
  }
  function onRenameKey(e: KeyboardEvent<HTMLInputElement>) {
    e.stopPropagation()
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
    if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.value = node.title; e.currentTarget.blur() }
  }
  function onRenameStart(e: MouseEvent) { e.stopPropagation(); actions.onNodeRenameStart(node.id) }
  function onDoubleClick(e: MouseEvent<HTMLDivElement>) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const target = e.target
    if (target instanceof Element && target.closest('button, a, input, textarea, select, [contenteditable], [data-node-title], [data-node-label], [data-canvas-port], [role="toolbar"], video[controls], audio[controls]')) return
    e.stopPropagation()
    actions.onNodeDoubleClick(node.id)
  }
  function onMediaKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    e.stopPropagation()
    actions.onNodeDoubleClick(node.id, false)
  }
  const mediaNode = isMediaRole(node.role) || !!node.mediaDisplayOnly || !!node.imageDisplayOnly
  const titleIcon = mediaNode ? node.role === 'video' || node.mediaItems[0]?.kind === 'video' ? 'shot' : node.mediaItems[0]?.kind === 'audio' ? 'audio' : 'image' : node.icon
  return { canvasThumbs, onThumbnailError, onRenameKey, onRenameStart, onDoubleClick, setNodeEl, mediaNode, titleIcon, onMediaKeyDown, onNaturalSize, previewReady: !!retainedPreview || !!loadedMedia && loadedMedia === node.mediaItems[0]?.url }
}
