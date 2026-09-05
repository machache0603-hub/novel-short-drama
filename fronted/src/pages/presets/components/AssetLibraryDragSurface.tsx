import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import styles from '../styles/characters.module.css'

// 资产库拖拽外壳只接收所需回调，避免 DOM ref 污染页面主控制器。
interface Props {
  children: ReactNode
  setPanelEl: (element: HTMLElement | null) => void
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void
  onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void
  onPointerFinish: (e: ReactPointerEvent<HTMLDivElement>) => void
  onToggle: () => void
}

export default function AssetLibraryDragSurface({
  children,
  setPanelEl,
  onPointerDown,
  onPointerMove,
  onPointerFinish,
  onToggle,
}: Props) {
  return (
    <aside ref={setPanelEl} className={`${styles.float} ${styles.floatLib}`}>
      <div
        className={`${styles.floatHead} ${styles.assetLibraryDragHead}`}
        title="按住标题栏拖动资产库"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerFinish}
        onPointerCancel={onPointerFinish}
      >
        <span className={styles.assetLibraryDragGrip} aria-hidden="true">⠿</span>
        <b>资产库</b>
        <small>拖动标题栏移动 · 拖素材到角色卡</small>
        <button className={styles.floatFold} title="收起资产库" onClick={onToggle}>
          «
        </button>
      </div>
      {children}
    </aside>
  )
}
