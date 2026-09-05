import type { MouseEvent as ReactMouseEvent } from 'react'
import type { EdgeView, NodeView } from '../logic/types'
import { FlowIcon, IconFit, IconMinus, IconPlus, IconSliders, IconTrash } from './FlowIcons'
import styles from '../styles/canvas.module.css'

interface FlowCanvasProps {
  loaded: boolean
  nodeViews: NodeView[]
  edgeViews: EdgeView[]
  connecting: boolean
  zoomPct: number
  setWrapEl: (el: HTMLDivElement | null) => void
  setWorldEl: (el: HTMLDivElement | null) => void
  setGhostEl: (el: SVGPathElement | null) => void
  setMarqueeEl: (el: HTMLDivElement | null) => void
  nodeElRef: (id: string) => (el: HTMLDivElement | null) => void
  edgeElRef: (i: number) => (el: SVGGElement | null) => void
  onCanvasMouseDown: (e: ReactMouseEvent) => void
  onNodeMouseDown: (e: ReactMouseEvent, id: string) => void
  onPortMouseDown: (e: ReactMouseEvent, id: string) => void
  onEdgeClick: (i: number) => void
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
  loaded,
  nodeViews,
  edgeViews,
  connecting,
  zoomPct,
  setWrapEl,
  setWorldEl,
  setGhostEl,
  setMarqueeEl,
  nodeElRef,
  edgeElRef,
  onCanvasMouseDown,
  onNodeMouseDown,
  onPortMouseDown,
  onEdgeClick,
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
  return (
    <div
      className={styles.wrap}
      ref={setWrapEl}
      onMouseDown={onCanvasMouseDown}
      onContextMenu={onCanvasContextMenu}
    >
      <div className={styles.world} ref={setWorldEl}>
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
          {edgeViews.map((edge, index) => (
            <g key={index} ref={edgeElRef(index)} onClick={() => onEdgeClick(index)}>
              <path className={styles.edgeHit} d={edge.d} />
              <path
                className={[
                  styles.edge,
                  edge.kind === 'active' ? styles.edgeActive : '',
                  edge.kind === 'done' ? styles.edgeDone : '',
                  edge.selected ? styles.edgeSelected : '',
                ].join(' ')}
                d={edge.d}
              />
            </g>
          ))}
          <path className={styles.ghostEdge} ref={setGhostEl} d="" />
        </svg>

        <div className={styles.marquee} ref={setMarqueeEl} aria-hidden="true" />

        <div>
          {nodeViews.map((node) => (
            <div
              key={node.id}
              ref={nodeElRef(node.id)}
              data-node-id={node.id}
              className={[
                styles.node,
                styles[node.statusCls],
                node.io ? styles.io : '',
                node.selected ? styles.selected : '',
              ].join(' ')}
              onMouseDown={(e) => onNodeMouseDown(e, node.id)}
              onDoubleClick={() => onNodeDoubleClick(node.id)}
              onContextMenu={(e) => onNodeContextMenu(e, node.id)}
            >
              <div className={styles.head}>
                <span className={styles.headIcon}>
                  <FlowIcon name={node.icon} />
                </span>
                {node.renaming ? (
                  <input
                    className={styles.titleInput}
                    defaultValue={node.title}
                    autoFocus
                    aria-label="重命名任务块"
                    onFocus={(e) => e.currentTarget.select()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation()
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') {
                        e.currentTarget.value = node.title
                        e.currentTarget.blur()
                      }
                    }}
                    onBlur={(e) => onNodeRenameCommit(node.id, e.currentTarget.value)}
                  />
                ) : (
                  <span
                    className={styles.title}
                    data-node-title="true"
                    title={`${node.title}(双击重命名)`}
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      onNodeRenameStart(node.id)
                    }}
                  >
                    {node.title}
                  </span>
                )}
                {node.roleText && <span className={styles.roleTag}>{node.roleText}</span>}
                <span className={styles.stateTag}>{node.statusText}</span>
              </div>
              <div className={styles.body}>
                {node.model && <span className={styles.model}>{node.model}</span>}
                {node.imageThumbs.length > 0 && (
                  <div className={styles.thumbRow}>
                    {node.imageThumbs.slice(0, 4).map((t) => (
                      <img key={t.assetId} src={t.thumb} alt={t.name} title={t.name} loading="lazy" />
                    ))}
                    {node.imageThumbs.length > 4 && <span className={styles.thumbMore}>+{node.imageThumbs.length - 4}</span>}
                  </div>
                )}
                <div className={styles.taskPreview}>
                  <span className={styles.previewLabel}>{node.previewLabel}</span>
                  <div className={styles.instr}>{node.preview}</div>
                </div>
                {node.role === 'video' ? (
                  <div
                    className={styles.inputPreview}
                    title={`本任务提示词\n${node.extraPromptPreview || '(空)'}`}
                  >
                    <span className={styles.inputSource}>本任务提示词</span>
                    <span className={styles.inputText}>
                      {node.extraPromptPreview || '(空)在任务编辑器里填写本任务的提示词…'}
                    </span>
                  </div>
                ) : (
                  <div className={styles.inputPreview} title={`${node.inputSourceText}\n${node.inputPreview}`}>
                    <span className={styles.inputSource}>当前输入 · {node.inputSourceText}</span>
                    <span className={styles.inputText}>{node.inputPreview}</span>
                  </div>
                )}
              </div>
              <div className={styles.foot}>
                <span className={styles.stats}>{node.statText}</span>
                <span className={styles.footBtns}>
                  <button
                    className={`${styles.footBtn} ${styles.footBtnRun}`}
                    title="仅运行当前任务块(其余复用上次输出)"
                    aria-label="仅运行当前任务块"
                    disabled={node.runDisabled}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => onNodeRunClick(e, node.id)}
                  >
                    <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" stroke="none" aria-hidden="true">
                      <path d="M5 3.2v9.6c0 .5.55.8.98.55l7.2-4.8a.65.65 0 0 0 0-1.1l-7.2-4.8A.65.65 0 0 0 5 3.2z" />
                    </svg>
                  </button>
                  {node.canResume && (
                    <button
                      className={styles.footBtn}
                      title="重跑当前及下游任务"
                      aria-label="重跑当前及下游任务"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => onNodeResumeClick(e, node.id)}
                    >
                      <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 8a5 5 0 1 0 1.5-3.5M3 2.5v3h3" />
                      </svg>
                    </button>
                  )}
                  <button
                    className={styles.footBtn}
                    title="打开任务编辑器"
                    aria-label="打开任务编辑器"
                    aria-pressed={node.settingsOpen}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => onNodeSettingsClick(e, node.id)}
                  >
                    <IconSliders />
                  </button>
                  {!node.io && (
                    <button
                      className={`${styles.footBtn} ${styles.footBtnDanger}`}
                      title="删除节点"
                      aria-label="删除节点"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => onNodeDeleteClick(e, node.id)}
                    >
                      <IconTrash />
                    </button>
                  )}
                </span>
              </div>
              <span className={styles.portIn} title="输入" />
              <span
                className={styles.portOut}
                title="按住左键拖出连线"
                onMouseDown={(e) => onPortMouseDown(e, node.id)}
              />
            </div>
          ))}
        </div>
      </div>

      {!loaded && <div className={styles.loading}>正在载入工作流…</div>}
      {loaded && nodeViews.length === 0 && (
        <div className={styles.loading}>
          画布是空的
          <br />
          右键任意位置新建任务,或从左侧节点库点击添加
        </div>
      )}

      <div className={styles.tools} onMouseDown={(e) => e.stopPropagation()}>
        <button title="缩小" aria-label="缩小" onClick={zoomOut}>
          <IconMinus />
        </button>
        <span className={styles.zoomPct}>{zoomPct}%</span>
        <button title="放大" aria-label="放大" onClick={zoomIn}>
          <IconPlus />
        </button>
        <button title="回到原点" aria-label="回到原点" onClick={zoomReset}>
          <IconFit />
        </button>
      </div>
      <div className={styles.hint}>单击任务编辑输入 · 双击或 ⚙ 打开任务编辑器 · 滚轮缩放 · 左键拖拽空白处移动</div>
      {connecting && <div className={styles.connectTip}>正在连线:拖到目标节点上松开完成连接,Esc 取消</div>}
    </div>
  )
}
