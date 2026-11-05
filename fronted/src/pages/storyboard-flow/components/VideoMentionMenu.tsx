import { createPortal } from 'react-dom'
import type { MouseEventHandler } from 'react'
import type { VideoInputReference } from '../logic/videoInputReferences'
import { useVideoMentionPosition } from '../logic/useVideoMentionPosition'
import styles from '../styles/videoMentionMenu.module.css'
interface Props { items: VideoInputReference[]; menuId: string; activeId?: string; activeIndex: number; preserveCaret: MouseEventHandler<HTMLButtonElement>; onPick: (index: number) => void; onHover: (index: number) => void }
export default function VideoMentionMenu({ items, menuId, activeId, activeIndex, preserveCaret, onPick, onHover }: Props) {
  const { setMenuEl } = useVideoMentionPosition(activeId)
  return createPortal(<div ref={setMenuEl} className={styles.menu}>
    <div className={styles.heading}>可能@的内容</div>
    <div id={menuId} role="listbox" aria-label="插入文件引用">{items.map((item, index) => <button key={item.assetId} id={`${menuId}-${index}`} role="option" type="button" tabIndex={-1} aria-selected={index === activeIndex} title={`${item.name} · ${item.source}`} className={styles.item} onMouseDown={preserveCaret} onMouseEnter={() => onHover(index)} onClick={() => onPick(index)}>
      {item.thumb ? <img loading="lazy" decoding="async" src={item.thumb} alt="" /> : <span className={styles.kind} aria-hidden="true">{item.kind === 'audio' ? '♫' : item.kind === 'video' ? '▷' : 'T'}</span>}
      <span className={styles.name}>{item.name}</span>
    </button>)}</div>
    {!items.length && <div className={styles.empty}>没有匹配的参考素材</div>}
  </div>, document.body)
}
