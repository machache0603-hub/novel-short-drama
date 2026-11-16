import type { CanvasDownloadBusy } from '../logic/canvasSaveFile'
import PageLoading from '../../../components/PageLoading'
import type { DragEvent, MouseEvent as ReactMouseEvent } from 'react'
import type { EdgeView, NodeView } from '../logic/types'
import { IconFit, IconMinus, IconPlus } from './FlowIcons'
import GroupFrame from './GroupFrame'
import FlowNavigation from './FlowNavigation'
import CanvasSelectionBar from './CanvasSelectionBar'
import type { GroupView } from '../logic/workflowGroups'
import NodeCard from './NodeCard'
import CanvasUploadCard from './CanvasUploadCard'
import type { CanvasUploadDrag, CanvasUploadPreview } from '../logic/useCanvasUploads'
import EdgeLine from './EdgeLine'
import OverviewEdges from './OverviewEdges'
import type { EdgeActionHandler } from '../logic/useEdgeLine'
import { useStableEvent } from '../logic/useStableEvent'
import { useCanvasActions } from '../logic/useNodeCard'
import type { PortContextMenuHandler } from '../logic/useNodePort'
import { useCanvasWindow } from '../logic/useCanvasWindow'
import { CanvasPreviewMemoryContext, useCanvasPreviewMemory } from '../logic/useCanvasPreviewMemory'
import { useCanvasRaster } from '../logic/useCanvasRaster'
import { useCanvasSearch } from '../logic/useCanvasSearch'
import type { CanvasSearchEntry } from '../logic/canvasSearch'
import styles from '../styles/canvas.module.css'
import type { CanvasSelectionTools } from '../logic/canvasClassification'
import type { VideoResultNavigation } from '../logic/videoResultNavigation'
import type { CanvasBatchController } from '../logic/useCanvasBatch'

interface FlowCanvasProps {
  batch?:CanvasBatchController
  videoHistory?: VideoResultNavigation
  readOnly?: boolean
  workflowId: string
  searchIndex: CanvasSearchEntry[]
  loadSearchDetails: () => Promise<CanvasSearchEntry[]>
  downloadBusy?: CanvasDownloadBusy
  uploads: CanvasUploadPreview[]
  uploadBusy: boolean
  uploadDrag?: CanvasUploadDrag
  onUploadRetry: (batchId: string) => void
  onUploadCancel: (batchId: string) => void
  onUploadDismiss: (batchId: string) => void
  onImageDragOver: (event: DragEvent<HTMLDivElement>) => void
  onImageDrop: (event: DragEvent<HTMLDivElement>) => void
  onNodeImageAction: (id:string, action:string) => void
  onNodeImageHistory: (event: ReactMouseEvent, id: string) => void
  groups: GroupView[]
  selectionCount: number
  selectionTools: CanvasSelectionTools
  onGroup: () => void
  onRenameGroup: (id: string, name: string) => void
  onToggleGroup: (id: string) => void
  onDissolveGroup: (id: string) => void
  onGroupMouseDown: (event: ReactMouseEvent, id: string) => void
  onLocate: (id: string) => void
  loaded: boolean
  nodeViews: NodeView[]
  edgeViews: EdgeView[]
  connecting: boolean
  setWrapEl: (el: HTMLDivElement | null) => void
  setWorldEl: (el: HTMLDivElement | null) => void
  setGhostEl: (el: SVGPathElement | null) => void
  setAlignmentEl: (el: SVGSVGElement | null) => void
  setMarqueeEl: (el: HTMLDivElement | null) => void
  setSelectionEl: (el: HTMLDivElement | null) => void
  nodeElRef: (id: string) => (el: HTMLDivElement | null) => void
  onImageSize: (assetId: string, width: number, height: number) => void
  edgeElRef: (i: number) => (el: SVGGElement | null) => void
  onCanvasMouseDown: (e: ReactMouseEvent) => void
  onNodeMouseDown: (e: ReactMouseEvent, id: string) => void
  onPortMouseDown: (e: ReactMouseEvent, id: string, portId: string) => void
  onPortContextMenu: PortContextMenuHandler
  onEdgeClick: EdgeActionHandler
  onEdgeContextMenu: EdgeActionHandler
  onCanvasContextMenu: (e: ReactMouseEvent) => void
  onNodeContextMenu: (e: ReactMouseEvent, id: string) => void
  onNodeSettingsClick: (e: ReactMouseEvent, id: string) => void
  onNodeDeleteClick: (e: ReactMouseEvent, id: string) => void
  onNodeDoubleClick: (id: string, centerViewport?: boolean) => void
  onNodeRenameStart: (id: string) => void
  onNodeRenameCommit: (id: string, title: string) => void
  onNodeRunClick: (e: ReactMouseEvent, id: string) => void
  onNodeResumeClick: (e: ReactMouseEvent, id: string) => void
  onNodeStopVideo?: (id: string) => Promise<void>
  onNodeRetryVideo?: (id: string, runId: string) => Promise<void>
  zoomIn: () => void
  zoomOut: () => void
  zoomReset: () => void
  /** 搜索框按需显示：由画布命令窗口或 Ctrl / ⌘ + F 打开。 */
  searchOpen: boolean
  searchToken: number
  onSearchClose: () => void
}

export default function FlowCanvas({
  batch,
  videoHistory,
  readOnly = false, workflowId, searchIndex, loadSearchDetails,
  selectionTools,
  downloadBusy,
  uploads, uploadBusy, uploadDrag, onUploadRetry, onUploadCancel, onUploadDismiss,
  onImageDragOver, onImageDrop,
  onNodeImageAction, onNodeImageHistory, groups, selectionCount, onGroup, onRenameGroup, onToggleGroup, onDissolveGroup, onGroupMouseDown, onLocate,
  loaded,
  nodeViews,
  edgeViews,
  connecting,
  setWrapEl,
  setWorldEl,
  setGhostEl,
  setAlignmentEl,
  setMarqueeEl,
  setSelectionEl,
  nodeElRef,
  onImageSize,
  edgeElRef,
  onCanvasMouseDown,
  onNodeMouseDown,
  onPortMouseDown,
  onPortContextMenu,
  onEdgeClick,
  onEdgeContextMenu,
  onCanvasContextMenu,
  onNodeContextMenu,
  onNodeSettingsClick,
  onNodeDeleteClick,
  onNodeDoubleClick,
  onNodeRenameStart,
  onNodeRenameCommit,
  onNodeRunClick,
  onNodeResumeClick,
  onNodeStopVideo,
  onNodeRetryVideo,
  zoomIn,
  zoomOut,
  zoomReset,
  searchOpen,
  searchToken,
  onSearchClose,
}: FlowCanvasProps) {
  const previewMemory = useCanvasPreviewMemory(workflowId)
  const selectEdge = useStableEvent(onEdgeClick)
  const openEdgeMenu = useStableEvent(onEdgeContextMenu)
  const actions = useCanvasActions({ onNodeRetryVideo, onNodeStopVideo, downloadBusy, onNodeImageAction, onNodeImageHistory, onImageSize, nodeElRef, onNodeMouseDown, onPortMouseDown, onPortContextMenu, onNodeContextMenu, onNodeSettingsClick, onNodeDeleteClick, onNodeDoubleClick, onNodeRenameStart, onNodeRenameCommit, onNodeRunClick, onNodeResumeClick })
  const { visibleNodes, visibleEdges, setWrapEl: setCanvasWrapEl, setZoomLabelEl, compact, overview, raster, detailedIds } = useCanvasWindow(nodeViews, edgeViews, setWrapEl)
  const search = useCanvasSearch(workflowId, searchIndex, groups, onLocate, loadSearchDetails, onSearchClose)
  const { setRasterEl, onRasterMouseDown, onRasterContextMenu, onRasterDoubleClick } = useCanvasRaster({ active: raster, nodes: nodeViews, edges: edgeViews, matched: search.matchedIds, actions })
  return (
    <CanvasPreviewMemoryContext.Provider key={previewMemory.scope} value={previewMemory}>
    <div
      className={styles.wrap}
      data-canvas-connecting={connecting}
      data-canvas-overview={compact}
      data-canvas-detail={raster ? 'raster' : overview ? 'overview' : 'full'}
      data-read-only={readOnly}
      data-selection-mode={selectionTools.mode}
      ref={setCanvasWrapEl}
      onDragOver={onImageDragOver}
      onDrop={onImageDrop}
      onMouseDown={onCanvasMouseDown}
      onContextMenu={onCanvasContextMenu}
      onMouseDownCapture={onRasterMouseDown}
      onContextMenuCapture={onRasterContextMenu}
      onDoubleClickCapture={onRasterDoubleClick}
    >
      <div className={styles.grid} data-canvas-grid="true" aria-hidden="true" />
      <div className={styles.world} ref={setWorldEl}>
        <svg className={styles.groupSvg}>{groups.map(group => <GroupFrame readOnly={readOnly} key={group.id} group={group} batchAction={batch?.enabled?batch.groupActions.get(group.id):undefined} batchBusy={batch?.busy} onOpenBatch={batch?.openGroup} onBatchControl={batch?.groupControl} searchMatched={search.matchedGroupIds.has(group.id)} onMove={onGroupMouseDown} onRename={onRenameGroup} onToggle={onToggleGroup} onDissolve={onDissolveGroup} />)}</svg>
        <svg className={styles.edgeSvg} data-raster-hidden={raster}>
          <defs>
            <marker id="flowArrowDefault" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto" markerUnits="userSpaceOnUse">
              <path className={styles.arrowDefault} d="M 1 1 L 9 5 L 1 9 Z" />
            </marker>
            <marker id="flowArrowActive" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto" markerUnits="userSpaceOnUse">
              <path className={styles.arrowActive} d="M 1 1 L 9 5 L 1 9 Z" />
            </marker>
            <marker id="flowArrowDone" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto" markerUnits="userSpaceOnUse">
              <path className={styles.arrowDone} d="M 1 1 L 9 5 L 1 9 Z" />
            </marker>
            <marker id="flowArrowSelected" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto" markerUnits="userSpaceOnUse">
              <path className={styles.arrowSelected} d="M 1 1 L 9 5 L 1 9 Z" />
            </marker>
            <marker id="flowArrowGhost" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto" markerUnits="userSpaceOnUse">
              <path className={styles.arrowGhost} d="M 1 1 L 9 5 L 1 9 Z" />
            </marker>
          </defs>
          {overview ? <OverviewEdges edges={visibleEdges} /> : visibleEdges.map(({ edge, index }) => (
            <EdgeLine key={index} edge={edge} index={index} register={edgeElRef} onSelect={selectEdge} onContextMenu={openEdgeMenu} />
          ))}
          <path className={styles.ghostEdge} data-connection-preview="true" ref={setGhostEl} d="" />
        </svg>

        <canvas className={styles.raster} ref={setRasterEl} hidden={!raster} aria-label="任务概览：可选择、拖动、右键操作或双击定位任务；放大可查看详细状态" />

        <div className={styles.marquee} ref={setMarqueeEl} aria-hidden="true" />
        <div className={styles.selectionOutline} ref={setSelectionEl} data-selection-outline="true" aria-hidden="true" />

        <div className={styles.nodeLayer} data-raster-hidden={raster}>
          {visibleNodes.map((node) => (
            <NodeCard key={node.id} node={node} actions={actions} compact={compact || !detailedIds.has(node.id)} dormant={!overview && !detailedIds.has(node.id) && !node.selected && !node.renaming && !node.settingsOpen} overview={!detailedIds.has(node.id) && !node.renaming && !node.settingsOpen} searchMatched={search.matchedIds.has(node.id)} videoHistory={videoHistory?.nodeId === node.id ? videoHistory : undefined} />
          ))}
        </div>
        {uploads.map(upload => <CanvasUploadCard key={upload.id} upload={upload} busy={uploadBusy} drag={uploadDrag} onRetry={onUploadRetry} onCancel={onUploadCancel} onDismiss={onUploadDismiss} />)}
        <svg className={styles.alignmentSvg} ref={setAlignmentEl} aria-hidden="true">
          <path className={styles.alignmentGuide} data-alignment-axis="x" d="" />
          <path className={styles.alignmentGuide} data-alignment-axis="y" d="" />
        </svg>
      </div>

      <FlowNavigation search={search} open={searchOpen} focusToken={searchToken} />
      {!readOnly && <CanvasSelectionBar count={selectionCount} tools={selectionTools} onGroup={onGroup} />}
      {!loaded && <PageLoading label="正在打开画布…" />}

      <div className={styles.tools} data-canvas-chrome="true" onMouseDown={(e) => e.stopPropagation()}>
        <button title="缩小" aria-label="缩小" onClick={zoomOut}>
          <IconMinus />
        </button>
        <span className={styles.zoomPct} ref={setZoomLabelEl} />
        <button title="放大" aria-label="放大" onClick={zoomIn}>
          <IconPlus />
        </button>
        <button title="居中显示全部任务" aria-label="居中显示全部任务" onClick={zoomReset}>
          <IconFit />
        </button>
      </div>
      {connecting && <div className={styles.connectTip}>正在连线：右侧出线接左侧，左侧出线接右侧；拖到目标任务松开，Esc 取消</div>}
    </div>
    </CanvasPreviewMemoryContext.Provider>
  )
}
