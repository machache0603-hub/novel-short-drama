import { createPortal } from 'react-dom'
import type { MouseEventHandler } from 'react'
import type { MentionMenuItem } from '../logic/useVideoComposer'
import { useVideoMentionPosition } from '../logic/useVideoMentionPosition'
import styles from '../styles/videoMentionMenu.module.css'
interface Props { items: MentionMenuItem[]; view: 'linked' | 'canvas'; menuId: string; activeId?: string; activeIndex: number; preserveCaret: MouseEventHandler<HTMLButtonElement>; onPick: (index: number) => void; onHover: (index: number) => void }
export default function VideoMentionMenu({ items, view, menuId, activeId, activeIndex, preserveCaret, onPick, onHover }: Props) {
  const { setMenuEl } = useVideoMentionPosition(activeId)
  return createPortal(<div ref={setMenuEl} className={styles.menu} data-reference-mention="true">
    <div className={styles.heading}>{view === 'canvas' ? '画布图片' : '添加参考'}</div>
    <div id={menuId} role="listbox" aria-label="插入文件引用">{items.map((item, index) => <div key={item.key} role="presentation">
      {view === 'linked' && item.reference && !items[index - 1]?.reference && <div className={styles.section}>已连线 / 已添加素材</div>}
      <button id={`${menuId}-${index}`} role="option" type="button" tabIndex={-1} aria-selected={index === activeIndex} title={item.source ? `${item.name} · ${item.source}` : item.name} className={styles.item} onMouseDown={preserveCaret} onMouseEnter={() => onHover(index)} onClick={() => onPick(index)}>
        {item.thumb ? <img loading="lazy" decoding="async" src={item.thumb} alt="" /> : <span className={styles.kind} aria-hidden="true">{item.action ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">{item.action === 'back' ? <path d="m14 6-6 6 6 6" /> : item.action === 'canvas' ? <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M8 3v18M3 8h18" /></> : <><path d="M3 7h7l2 2h9v11H3zM3 7V4h7l2 3" /><path d="m8 17 3-3 3 3 2-2 3 3" /></>}</svg> : item.kind === 'audio' ? '♫' : item.kind === 'video' ? '▷' : 'T'}</span>}
        <span className={styles.label}><span className={styles.name}>{item.name}</span>{item.source && <span className={styles.source}>{item.source}</span>}</span>
        {(item.action === 'canvas' || item.action === 'assets') && <svg className={styles.chevron} viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>}
      </button>
    </div>)}</div>
    {!items.some(item => item.reference || item.image) && <div className={styles.empty}>{view === 'canvas' ? '没有匹配的画布图片' : '暂无匹配素材，可从画布或资产库添加'}</div>}
    <div className={styles.hint}>输入名称筛选 · ↑↓ 选择 · Enter 确认</div>
  </div>, document.body)
}
