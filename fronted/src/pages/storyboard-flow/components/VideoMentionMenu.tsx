import { createPortal } from 'react-dom'
import type { MouseEventHandler } from 'react'
import type { MentionMenuItem } from '../logic/useVideoComposer'
import { useVideoMentionPosition } from '../logic/useVideoMentionPosition'
import styles from '../styles/videoMentionMenu.module.css'
import theme from '../styles/referencePickerTheme.module.css'
import ReferencePickerIcon from './ReferencePickerIcon'
interface Props { items: MentionMenuItem[]; view: 'linked' | 'canvas'; menuId: string; activeId?: string; activeIndex: number; preserveCaret: MouseEventHandler<HTMLButtonElement>; onPick: (index: number) => void; onHover: (index: number) => void }
export default function VideoMentionMenu({ items, view, menuId, activeId, activeIndex, preserveCaret, onPick, onHover }: Props) {
  const { setMenuEl } = useVideoMentionPosition(activeId, view)
  const indexed = items.map((item, index) => ({ item, index }))
  const sources = indexed.filter(({ item }) => item.action)
  const references = indexed.filter(({ item }) => !item.action)
  function renderOption({ item, index }: typeof indexed[number]) {
    const detail = item.source && item.source !== item.name ? item.source : ''
    return <button key={item.key} id={`${menuId}-${index}`} role="option" type="button" tabIndex={-1} aria-selected={index === activeIndex} title={detail ? `${item.name} · ${detail}` : item.name} className={`${styles.item} ${item.action === 'back' ? styles.back : ''}`} onMouseDown={preserveCaret} onMouseEnter={() => onHover(index)} onClick={() => onPick(index)}>
      {item.thumb ? <img className={styles.thumb} loading="lazy" decoding="async" src={item.thumb} alt="" /> : <span className={styles.kind}><ReferencePickerIcon name={item.action ?? (item.kind === 'audio' || item.kind === 'video' ? item.kind : 'doc')} /></span>}
      <span className={styles.label}><span className={styles.name}>{item.name}</span>{detail && <span className={styles.source}>{detail}</span>}</span>
      {(item.action === 'canvas' || item.action === 'assets') && <ReferencePickerIcon name="right" className={styles.chevron} />}
    </button>
  }
  return createPortal(<div ref={setMenuEl} className={`${theme.surface} ${styles.menu}`} data-reference-mention="true" data-view={view}>
    <div className={styles.heading}><span>{view === 'canvas' ? '画布图片' : '添加参考'}</span><span className={styles.headingMark} aria-hidden="true">@</span></div>
    <div id={menuId} role="listbox" className={styles.body} aria-label="插入文件引用">
      <div className={styles.sources} role="presentation">{sources.map(renderOption)}</div>
      <div className={styles.section} role="presentation"><span>{view === 'canvas' ? '当前画布' : '已连线 / 已添加素材'}</span><span className={styles.count}>{references.length}</span></div>
      <div className={`${styles.list} ${theme.scroll} ${view === 'canvas' ? styles.grid : ''}`} data-mention-scroll="true" role="presentation">
        {references.map(renderOption)}
        {!references.length && <div className={styles.empty}><ReferencePickerIcon name="image" /><span>{view === 'canvas' ? '没有匹配的画布图片' : '暂无匹配素材，可从画布或资产库添加'}</span></div>}
      </div>
    </div>
    <div className={styles.hint}><span>输入名称筛选</span><span className={styles.keys}><kbd>↑↓</kbd> 选择 <kbd>↵</kbd> 确认</span></div>
  </div>, document.body)
}
