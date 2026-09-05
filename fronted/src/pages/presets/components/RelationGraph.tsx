import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react'
import styles from '../styles/relationGraph.module.css'

// 关系画布用窄化 props 接收(含回调式 ref),不整包接收主 hook 对象。
// 节点为图片大卡:主形象完整自适应显示,高度随比例变化,连线端点由 hook 实测几何写入。
interface RelationGraphProps {
  nodes: {
    id: number
    name: string
    initial: string
    aliasText: string
    thumb: string
    imageCount: number
    relationCount: number
    x: number
    y: number
  }[]
  edges: { id: number; labelText: string }[]
  refImages: { id: number; x: number; y: number; thumb: string }[]
  relEditView: { aName: string; bName: string; labelAb: string; labelBa: string; isNew: boolean } | null
  zoomPct: number
  linkMode: boolean
  unplacedCount: number
  arrangingUnplaced: boolean
  setWorldEl: (el: HTMLDivElement | null) => void
  setWrapEl: (el: HTMLDivElement | null) => void
  setGhostEl: (el: SVGLineElement | null) => void
  nodeElRef: (id: number) => (el: HTMLDivElement | null) => void
  edgeElRef: (id: number) => (el: SVGLineElement | null) => void
  chipElRef: (id: number) => (el: HTMLButtonElement | null) => void
  refImgElRef: (id: number) => (el: HTMLElement | null) => void
  onDragOver: (e: ReactDragEvent) => void
  onDrop: (e: ReactDragEvent) => void
  onCanvasMouseDown: (e: ReactMouseEvent) => void
  onCanvasContextMenu: (e: ReactMouseEvent) => void
  onCanvasDoubleClick: (e: ReactMouseEvent) => void
  onRefImgMouseDown: (e: ReactMouseEvent, id: number) => void
  onZoomIn: () => void
  onZoomOut: () => void
  onZoomReset: () => void
  onFitAll: () => void
  onArrangeUnplaced: () => void
  onNodeMouseDown: (e: ReactMouseEvent, id: number) => void
  onNodeEdit: (id: number) => void
  onNodeImgLoad: () => void
  onNodeAssetDragOver: (e: ReactDragEvent) => void
  onNodeAssetDrop: (e: ReactDragEvent, id: number) => void
  onLinkHandleMouseDown: (e: ReactMouseEvent, id: number) => void
  onEdgeChipClick: (id: number) => void
  onRelEditField: (field: 'labelAb' | 'labelBa', value: string) => void
  onRelEditClose: () => void
  onRelEditSave: () => void
  onRelEditRemove: () => void
}

export default function RelationGraph({
  nodes,
  edges,
  refImages,
  relEditView,
  zoomPct,
  linkMode,
  unplacedCount,
  arrangingUnplaced,
  setWorldEl,
  setWrapEl,
  setGhostEl,
  nodeElRef,
  edgeElRef,
  chipElRef,
  refImgElRef,
  onDragOver,
  onDrop,
  onCanvasMouseDown,
  onCanvasContextMenu,
  onCanvasDoubleClick,
  onRefImgMouseDown,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onFitAll,
  onArrangeUnplaced,
  onNodeMouseDown,
  onNodeEdit,
  onNodeImgLoad,
  onNodeAssetDragOver,
  onNodeAssetDrop,
  onLinkHandleMouseDown,
  onEdgeChipClick,
  onRelEditField,
  onRelEditClose,
  onRelEditSave,
  onRelEditRemove,
}: RelationGraphProps) {
  return (
    <section
      className={styles.wrap}
      aria-label="人物关系图"
      ref={setWrapEl}
      onMouseDown={onCanvasMouseDown}
      onContextMenu={onCanvasContextMenu}
      onDoubleClick={onCanvasDoubleClick}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className={styles.world} ref={setWorldEl}>
        <svg className={styles.svg}>
          {edges.map((e) => (
            <line key={e.id} ref={edgeElRef(e.id)} className={styles.edge} />
          ))}
          <line ref={setGhostEl} className={styles.ghost} visibility="hidden" />
        </svg>

        {edges.map((e) => (
          <button
            key={e.id}
            ref={chipElRef(e.id)}
            className={styles.chip}
            title="点击编辑双方称谓"
            onClick={() => onEdgeChipClick(e.id)}
          >
            {e.labelText}
          </button>
        ))}

        {refImages.map((ri) => (
          <figure
            key={ri.id}
            ref={refImgElRef(ri.id)}
            className={styles.refImg}
            data-ref-img={ri.id}
            onMouseDown={(e) => onRefImgMouseDown(e, ri.id)}
          >
            <img src={ri.thumb} alt="参考图" draggable={false} loading="lazy" />
            <figcaption>参考图</figcaption>
          </figure>
        ))}

        {nodes.map((n) => (
          <div
            key={n.id}
            ref={nodeElRef(n.id)}
            className={styles.gNode}
            data-rel-node={n.id}
            onMouseDown={(e) => onNodeMouseDown(e, n.id)}
            onDoubleClick={() => onNodeEdit(n.id)}
            onDragOver={onNodeAssetDragOver}
            onDrop={(e) => onNodeAssetDrop(e, n.id)}
          >
            <span className={styles.gBadges}>
              {n.imageCount > 0 && <i>{n.imageCount} 图</i>}
              {n.relationCount > 0 && <i>{n.relationCount} 关系</i>}
            </span>
            <button
              className={styles.gEdit}
              title="编辑角色(双击卡片也可)"
              aria-label={`编辑角色 ${n.name}`}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => onNodeEdit(n.id)}
            >
              ✎
            </button>
            {n.thumb ? (
              <img
                className={styles.gPic}
                src={n.thumb}
                alt={n.name}
                draggable={false}
                loading="lazy"
                onLoad={onNodeImgLoad}
              />
            ) : (
              <span className={styles.gPicFallback}>{n.initial}</span>
            )}
            <span className={styles.gMeta}>
              <b>{n.name}</b>
              {n.aliasText && <span>{n.aliasText}</span>}
            </span>
            <span
              className={styles.linkHandle}
              title="按住拖到另一个角色上,建立关系"
              onMouseDown={(e) => onLinkHandleMouseDown(e, n.id)}
            />
          </div>
        ))}
      </div>

      {nodes.length === 0 && refImages.length === 0 && (
        <div className={styles.empty}>
          把左侧名册里的资料<b>拖进画布</b>,或点击右下角<b>一键排列</b>
          <small>单击卡片查看资料;按住即可拖动排布;卡片右侧圆点拖到另一张卡上建立关系</small>
          <small>右键 / 双击空白可插入图片 · 滚轮缩放 · 按住空白处拖动平移</small>
        </div>
      )}

      {linkMode && <div className={styles.linkHint}>连线模式:点击另一张角色卡完成,点空白取消</div>}

      <div className={styles.zoomBar}>
        <button
          className={styles.arrange}
          title={unplacedCount > 0 ? `把 ${unplacedCount} 项未上画布的资料分组排列` : '当前资料已全部在画布上'}
          disabled={arrangingUnplaced || unplacedCount === 0}
          onClick={onArrangeUnplaced}
        >
          {arrangingUnplaced ? '排列中…' : unplacedCount > 0 ? `一键排列 ${unplacedCount} 项` : '已全部排列'}
        </button>
        <button title="缩小" aria-label="缩小" onClick={onZoomOut}>
          −
        </button>
        <button title="恢复 100% 并回到原点" onClick={onZoomReset}>
          {zoomPct}%
        </button>
        <button title="放大" aria-label="放大" onClick={onZoomIn}>
          ＋
        </button>
        <button title="定位全部卡片" aria-label="定位全部卡片" onClick={onFitAll}>
          ⛶
        </button>
      </div>

      {relEditView && (
        <div className={styles.dlgOverlay}>
          <div className={styles.dlg} role="dialog" aria-modal="true" aria-label="编辑角色关系">
            <h4>
              {relEditView.isNew ? '建立关系' : '编辑关系'}:{relEditView.aName} ↔ {relEditView.bName}
            </h4>
            <label className={styles.dlgField}>
              <span>
                「{relEditView.aName}」是「{relEditView.bName}」的
              </span>
              <input
                value={relEditView.labelAb}
                maxLength={24}
                placeholder="如:父亲 / 师父 / 宿敌…"
                onChange={(e) => onRelEditField('labelAb', e.target.value)}
              />
            </label>
            <label className={styles.dlgField}>
              <span>
                「{relEditView.bName}」是「{relEditView.aName}」的
              </span>
              <input
                value={relEditView.labelBa}
                maxLength={24}
                placeholder="如:女儿 / 徒弟 / 宿敌…"
                onChange={(e) => onRelEditField('labelBa', e.target.value)}
              />
            </label>
            <div className={styles.dlgBtns}>
              {!relEditView.isNew && (
                <button className={styles.danger} onClick={onRelEditRemove}>
                  删除关系
                </button>
              )}
              <span className={styles.flex} />
              <button onClick={onRelEditClose}>取消</button>
              <button className={styles.primary} onClick={onRelEditSave}>
                保存
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
