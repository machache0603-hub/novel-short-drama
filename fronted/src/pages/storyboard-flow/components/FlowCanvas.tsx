import type { DragEvent, MouseEvent as ReactMouseEvent } from 'react'
import type { EdgeView, NodeView } from '../logic/types'
import { IconFit, IconMinus, IconPlus } from './FlowIcons'
import GroupFrame from './GroupFrame'
import FlowNavigation from './FlowNavigation'
import type { GroupView } from '../logic/workflowGroups'
import NodeCard from './NodeCard'
import EdgeLine from './EdgeLine'
import type { EdgeActionHandler } from '../logic/useEdgeLine'
import { useStableEvent } from '../logic/useStableEvent'
import { useCanvasActions } from '../logic/useNodeCard'
import type { PortContextMenuHandler } from '../logic/useNodePort'
import { useCanvasWindow } from '../logic/useCanvasWindow'
import styles from '../styles/canvas.module.css'

interface FlowCanvasProps {
  onImageDragOver: (event: DragEvent<HTMLDivElement>) => void
  onImageDrop: (event: DragEvent<HTMLDivElement>) => void
  onNodeImageAction: (id:string, action:string) => void
  onNodeImageHistory: (event: ReactMouseEvent, id: string) => void
  allNodes: NodeView[]
  groups: GroupView[]
  selectionCount: number
  onGroup: () => void
  onRenameGroup: (id: string, name: string) => void
  onToggleGroup: (id: string) => void
  onDissolveGroup: (id: string) => void
  onGroupMouseDown: (event: ReactMouseEvent, id: string) => void
  onLocate: (id: string) => void
  onNavigate: (x: number, y: number) => void
  loaded: boolean
  nodeViews: NodeView[]
  edgeViews: EdgeView[]
  connecting: boolean
  zoomPct: number
  setWrapEl: (el: HTMLDivElement | null) => void
  setWorldEl: (el: HTMLDivElement | null) => void
  setGhostEl: (el: SVGPathElement | null) => void
  setAlignmentEl: (el: SVGSVGElement | null) => void
  setMarqueeEl: (el: HTMLDivElement | null) => void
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
  onNodeDoubleClick: (id: string) => void
  onNodeRenameStart: (id: string) => void
  onNodeRenameCommit: (id: string, title: string) => void
  onNodeRunClick: (e: ReactMouseEvent, id: string) => void
  onNodeResumeClick: (e: ReactMouseEvent, id: string) => void
  zoomIn: () => void
  zoomOut: () => void
  zoomReset: () => void
}

export default function FlowCanvas({
  onImageDragOver, onImageDrop,
  onNodeImageAction, onNodeImageHistory, allNodes, groups, selectionCount, onGroup, onRenameGroup, onToggleGroup, onDissolveGroup, onGroupMouseDown, onLocate, onNavigate,
  loaded,
  nodeViews,
  edgeViews,
  connecting,
  zoomPct,
  setWrapEl,
  setWorldEl,
  setGhostEl,
  setAlignmentEl,
  setMarqueeEl,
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
  zoomIn,
  zoomOut,
  zoomReset,
}: FlowCanvasProps) {
  const selectEdge = useStableEvent(onEdgeClick)
  const openEdgeMenu = useStableEvent(onEdgeContextMenu)
  const actions = useCanvasActions({ onNodeImageAction, onNodeImageHistory, onImageSize, nodeElRef, onNodeMouseDown, onPortMouseDown, onPortContextMenu, onNodeContextMenu, onNodeSettingsClick, onNodeDeleteClick, onNodeDoubleClick, onNodeRenameStart, onNodeRenameCommit, onNodeRunClick, onNodeResumeClick })
  const { visibleNodes, visibleEdges, setWrapEl: setCanvasWrapEl, compact, viewport } = useCanvasWindow(nodeViews, edgeViews, setWrapEl)
  return (
    <div
      className={styles.wrap}
      data-canvas-connecting={connecting}
      ref={setCanvasWrapEl}
      onDragOver={onImageDragOver}
      onDrop={onImageDrop}
      onMouseDown={onCanvasMouseDown}
      onContextMenu={onCanvasContextMenu}
    >
      <div className={styles.world} ref={setWorldEl}>
        <svg className={styles.groupSvg}>{groups.map(group => <GroupFrame key={group.id} group={group} onMove={onGroupMouseDown} onRename={onRenameGroup} onToggle={onToggleGroup} onDissolve={onDissolveGroup} />)}</svg>
        <svg className={styles.edgeSvg}>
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
          {visibleEdges.map(({ edge, index }) => (
            <EdgeLine key={index} edge={edge} index={index} register={edgeElRef} onSelect={selectEdge} onContextMenu={openEdgeMenu} />
          ))}
          <path className={styles.ghostEdge} ref={setGhostEl} d="" />
        </svg>

        <div className={styles.marquee} ref={setMarqueeEl} aria-hidden="true" />

        <div>
          {visibleNodes.map((node) => (
            <NodeCard key={node.id} node={node} actions={actions} compact={compact} />
          ))}
        </div>
        <svg className={styles.alignmentSvg} ref={setAlignmentEl} aria-hidden="true">
          <path className={styles.alignmentGuide} data-alignment-axis="x" d="" />
          <path className={styles.alignmentGuide} data-alignment-axis="y" d="" />
        </svg>
      </div>

      <FlowNavigation nodes={allNodes} canvasNodes={nodeViews} groups={groups} viewport={viewport} selectionCount={selectionCount} onGroup={onGroup} onLocate={onLocate} onNavigate={onNavigate} />
      {!loaded && <div className={styles.loading}>正在载入工作流…</div>}

      <div className={styles.tools} onMouseDown={(e) => e.stopPropagation()}>
        <button title="缩小" aria-label="缩小" onClick={zoomOut}>
          <IconMinus />
        </button>
        <span className={styles.zoomPct}>{zoomPct}%</span>
        <button title="放大" aria-label="放大" onClick={zoomIn}>
          <IconPlus />
        </button>
        <button title="居中显示全部任务" aria-label="居中显示全部任务" onClick={zoomReset}>
          <IconFit />
        </button>
      </div>
      <div className={styles.hint}>单击任务编辑输入与参数 · Ctrl / ⌘ + 左键点选或框选 · 拖动选中任务可整体移动 · 右键更多操作 · 滚轮缩放</div>
      {connecting && <div className={styles.connectTip}>正在连线：拖到目标任务块或连接点，松开连接；Esc 取消</div>}
    </div>
  )
}
