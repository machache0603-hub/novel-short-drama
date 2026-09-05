import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react'
import type { AssetItem, DirNode, ViewMode } from '../logic/types'
import { KIND_TEXT, fmtSize, fmtTime } from '../logic/types'
import AssetThumb from './AssetThumb'
import styles from '../styles/grid.module.css'

interface AssetGridProps {
  loading: boolean
  view: ViewMode
  shown: AssetItem[]
  childDirs: DirNode[]
  selIds: ReadonlySet<string>
  showFolders: boolean
  setContentEl: (el: HTMLDivElement | null) => void
  setMarqueeEl: (el: HTMLDivElement | null) => void
  onCanvasMouseDown: (e: ReactMouseEvent) => void
  onCanvasContextMenu: (e: ReactMouseEvent) => void
  selectItem: (e: ReactMouseEvent, id: string) => void
  onItemContextMenu: (e: ReactMouseEvent, id: string) => void
  draggingIds: string[]
  onItemDragStart: (e: ReactDragEvent, id: string) => void
  onItemDragEnd: () => void
  onItemDragOver: (e: ReactDragEvent, id: string) => void
  onItemDrop: (e: ReactDragEvent) => void
  onDirDragOver: (e: ReactDragEvent) => void
  onDirDrop: (e: ReactDragEvent, path: string) => void
  onDirContextMenu: (e: ReactMouseEvent, path: string) => void
  openLightbox: (id: string) => void
  setDir: (path: string) => void
}

export default function AssetGrid({
  loading,
  view,
  shown,
  childDirs,
  selIds,
  showFolders,
  setContentEl,
  setMarqueeEl,
  onCanvasMouseDown,
  onCanvasContextMenu,
  selectItem,
  onItemContextMenu,
  draggingIds,
  onItemDragStart,
  onItemDragEnd,
  onItemDragOver,
  onItemDrop,
  onDirDragOver,
  onDirDrop,
  onDirContextMenu,
  openLightbox,
  setDir,
}: AssetGridProps) {
  const dragCls = (id: string) => (draggingIds.includes(id) ? styles.dragSrc : '')

  const empty = shown.length === 0 && (!showFolders || childDirs.length === 0)

  return (
    <div
      className={styles.content}
      ref={setContentEl}
      onMouseDown={onCanvasMouseDown}
      onContextMenu={onCanvasContextMenu}
    >
      {loading ? (
        <div className={styles.blank}>正在载入资产…</div>
      ) : empty ? (
        <div className={styles.blank}>
          这里还没有资产
          <br />
          <small>右键画布新建/上传,或把文件直接拖进页面</small>
        </div>
      ) : view !== 'list' ? (
        <div className={view === 'gallery' ? styles.galleryGrid : styles.grid}>
          {showFolders &&
            childDirs.map((d) => (
              <button
                key={d.path}
                className={styles.folderCard}
                onClick={() => setDir(d.path)}
                onContextMenu={(e) => onDirContextMenu(e, d.path)}
                onDragOver={onDirDragOver}
                onDrop={(e) => onDirDrop(e, d.path)}
              >
                <span className={styles.fIcon}>
                  <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
                    <path d="M1.5 4.5A1.5 1.5 0 0 1 3 3h3l1.5 1.8H13A1.5 1.5 0 0 1 14.5 6.3v5.2A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z" />
                  </svg>
                </span>
                <span className={styles.fText}>
                  <b>{d.name}</b>
                  <small>{d.count} 项 · 子目录</small>
                </span>
              </button>
            ))}
          {shown.map((it) => (
            <button
              key={it.id}
              data-aid={it.id}
              className={`${styles.card} ${view === 'gallery' ? styles.galleryCard : ''} ${dragCls(it.id)}`}
              aria-pressed={selIds.has(it.id)}
              draggable
              onClick={(e) => selectItem(e, it.id)}
              onDoubleClick={() => openLightbox(it.id)}
              onContextMenu={(e) => onItemContextMenu(e, it.id)}
              onDragStart={(e) => onItemDragStart(e, it.id)}
              onDragEnd={onItemDragEnd}
              onDragOver={(e) => onItemDragOver(e, it.id)}
              onDrop={onItemDrop}
            >
              <span className={`${styles.thumb} ${styles[`bg-${it.kind}`]}`}>
                <AssetThumb item={it} />
                <span className={`${styles.kindDot} ${styles[`k-${it.kind}`]}`}>{KIND_TEXT[it.kind]}</span>
              </span>
              <span className={styles.cardBody}>
                <span className={styles.cardName}>{it.name}</span>
                <span className={styles.cardMeta}>{fmtSize(it.size)}</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className={styles.list}>
          <div className={styles.listHead}>
            <span></span>
            <span>名称</span>
            <span>标签</span>
            <span>类型</span>
            <span>大小</span>
            <span>修改时间</span>
          </div>
          {shown.map((it) => (
            <button
              key={it.id}
              data-aid={it.id}
              className={`${styles.row} ${dragCls(it.id)}`}
              aria-pressed={selIds.has(it.id)}
              draggable
              onClick={(e) => selectItem(e, it.id)}
              onDoubleClick={() => openLightbox(it.id)}
              onContextMenu={(e) => onItemContextMenu(e, it.id)}
              onDragStart={(e) => onItemDragStart(e, it.id)}
              onDragEnd={onItemDragEnd}
              onDragOver={(e) => onItemDragOver(e, it.id)}
              onDrop={onItemDrop}
            >
              <span className={`${styles.miniThumb} ${styles[`bg-${it.kind}`]}`}>
                <AssetThumb item={it} mini />
              </span>
              <span className={styles.nm}>{it.name}</span>
              <span className={styles.tg}>
                {it.tags.map((t) => (
                  <span key={t}>{t}</span>
                ))}
              </span>
              <span className={`${styles.kd} ${styles[`t-${it.kind}`]}`}>{KIND_TEXT[it.kind]}</span>
              <span className={styles.mono}>{fmtSize(it.size)}</span>
              <span className={styles.mono}>{fmtTime(it.updatedAt)}</span>
            </button>
          ))}
        </div>
      )}

      {/* 框选矩形:位置尺寸由 hook 直接写 DOM */}
      <div className={styles.marquee} ref={setMarqueeEl} aria-hidden="true" />
    </div>
  )
}
