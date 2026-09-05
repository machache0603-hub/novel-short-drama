import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import styles from '../styles/characters.module.css'

// 名册拖拽外壳使用窄化 props 接收回调式 DOM 句柄，避免 ref 污染页面主控制器。
interface Props {
  children: ReactNode
  setPanelEl: (element: HTMLElement | null) => void
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void
  onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void
  onPointerFinish: (e: ReactPointerEvent<HTMLDivElement>) => void
  onToggle: () => void
}

export default function RosterDragSurface({
  children,
  setPanelEl,
  onPointerDown,
  onPointerMove,
  onPointerFinish,
  onToggle,
}: Props) {
  return (
    <aside ref={setPanelEl} className={`${styles.float} ${styles.floatRoster}`}>
      <div
        className={`${styles.floatHead} ${styles.rosterDragHead}`}
        title="按住标题栏拖动名册"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerFinish}
        onPointerCancel={onPointerFinish}
      >
        <span className={styles.rosterDragGrip} aria-hidden="true">⠿</span>
        <b>名册</b>
        <small>拖动标题栏移动 · 三列名册</small>
        <button className={styles.floatFold} title="收起名册" onClick={onToggle}>
          «
        </button>
      </div>
      {children}
    </aside>
  )
}
