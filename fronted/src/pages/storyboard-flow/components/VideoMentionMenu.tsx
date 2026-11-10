import { createPortal } from 'react-dom'
import type { useVideoComposer, MentionMenuItem } from '../logic/useVideoComposer'
import { useVideoMentionPosition } from '../logic/useVideoMentionPosition'
import { useReferenceMenuHover } from '../logic/useReferenceMenuHover'
import { useMentionMenuFocus } from '../logic/useMentionMenuFocus'
import styles from '../styles/videoMentionMenu.module.css'
import theme from '../styles/referencePickerTheme.module.css'
import ReferencePickerIcon from './ReferencePickerIcon'

type Props = { composer: ReturnType<typeof useVideoComposer> }
export default function VideoMentionMenu({ composer }: Props) {
  const { mentionItems: items, mentionRootItems: rootItems, mentionView: view, menuId, activeId, activeIndex, preserveCaret, pickMention, pickMentionRoot, highlightMention, highlightMentionRoot, openMentionSource, closeMentionSource, openMentionAssets, mentionAssets } = composer
  const { mentionSearch, setMentionSearchEl, rememberMentionInsertion, updateMentionSearch, clearMentionSearch, onMentionSearchKeyDown, commit } = composer
  const { setMenuEl: setPositionEl, setSubmenuEl } = useVideoMentionPosition(activeId, view)
  const setMenuEl = useMentionMenuFocus(setPositionEl, commit)
  const hover = useReferenceMenuHover(view, openMentionSource, closeMentionSource, highlightMentionRoot)
  const references = items.map((item, index) => ({ item, index })).filter(({ item }) => !item.action)
  const roots = rootItems.map((item, index) => ({ item, index }))
  const rootReferences = roots.filter(({ item }) => !item.action)
  function renderOption(item: MentionMenuItem, index: number, root: boolean) {
    const current = root ? view === 'linked' : view !== 'linked'
    const detail = item.source && item.source !== item.name ? item.source : ''
    const expanded = root && item.action === view
    return <button key={item.key} id={`${menuId}-${root && !current ? 'root-' : ''}${index}`} role={item.action === 'back' ? 'button' : 'option'} type="button" tabIndex={-1} aria-selected={item.action === 'back' ? undefined : current && index === activeIndex} aria-haspopup={root && item.action ? 'listbox' : undefined} aria-expanded={root && item.action ? expanded : undefined} title={detail ? `${item.name} · ${detail}` : item.name} className={`${styles.item} ${item.action === 'back' ? styles.back : ''}`} data-source={root ? item.action : undefined} data-expanded={expanded || undefined} onMouseDown={preserveCaret} onPointerDown={hover.cancel} onPointerEnter={event => root ? hover.enterRoot(event, item, index) : (hover.cancel(), highlightMention(index))} onClick={() => { hover.cancel(); if (root) pickMentionRoot(index); else pickMention(index) }}>
      {item.thumb ? <img className={styles.thumb} loading="lazy" decoding="async" src={item.thumb} alt="" /> : <span className={styles.kind}><ReferencePickerIcon name={item.action ?? (item.kind === 'audio' || item.kind === 'video' ? item.kind : 'doc')} /></span>}
      <span className={styles.label}><span className={styles.name}>{item.name}</span>{detail && <span className={styles.source}>{detail}</span>}</span>
      {(item.action === 'canvas' || item.action === 'assets') && <ReferencePickerIcon name="right" className={styles.chevron} />}
    </button>
  }
  return createPortal(<div ref={setMenuEl} id={menuId} role="group" aria-label="插入文件引用" className={`${theme.surface} ${styles.menu}`} data-reference-mention="true" data-view={view} onPointerEnter={hover.cancel} onPointerLeave={hover.leave} onPointerMove={hover.move} onFocusCapture={hover.cancel}>
    <div className={`${styles.panel} ${styles.main}`} data-reference-main="true">
      <div className={styles.heading}><span>添加参考</span><span className={styles.headingMark} aria-hidden="true">@</span></div>
      <div className={styles.body} role="listbox" aria-label="参考来源与已添加素材">
        <div className={styles.sources} role="presentation">{roots.filter(({ item }) => item.action).map(({ item, index }) => renderOption(item, index, true))}</div>
        <div className={styles.section} role="presentation"><span>已连线 / 已添加素材</span><span className={styles.count}>{rootReferences.length}</span></div>
        <div className={`${styles.list} ${theme.scroll}`} data-mention-scroll="true" role="presentation">
          {rootReferences.map(({ item, index }) => renderOption(item, index, true))}
          {!rootReferences.length && <div className={styles.empty}><ReferencePickerIcon name="image" /><span>暂无匹配素材，可从画布或资产库添加</span></div>}
        </div>
      </div>
      <div className={styles.hint}><span>输入名称筛选</span><span className={styles.keys}><kbd>↑↓</kbd> 选择 <kbd>↵</kbd> 确认</span></div>
    </div>
    {view !== 'linked' && <div ref={setSubmenuEl} className={styles.flyout} data-reference-submenu={view} onPointerEnter={hover.cancel}>
      <div key={view} className={`${styles.panel} ${styles.subpanel}`}>
        <div className={styles.heading}><div className={styles.headingTitle}>{items[0] && renderOption(items[0], 0, false)}<span>{view === 'canvas' ? '画布图片' : '资产库图片'}</span></div><span className={styles.count}>{view === 'assets' && mentionAssets.loading ? '读取中' : view === 'assets' ? mentionAssets.total : references.length}</span></div>
        <div className={styles.searchBox} data-reference-search="true">
          <ReferencePickerIcon name="search" />
          <input ref={setMentionSearchEl} className={styles.searchInput} role="combobox" aria-label={view === 'canvas' ? '搜索画布图片' : '搜索资产库图片'} aria-expanded="true" aria-autocomplete="list" aria-controls={`${menuId}-results`} aria-activedescendant={activeIndex > 0 ? activeId : undefined} placeholder={view === 'canvas' ? '搜索任务名或文件名' : '搜索资产名称'} value={mentionSearch} autoComplete="off" spellCheck={false} onPointerDown={rememberMentionInsertion} onFocus={rememberMentionInsertion} onChange={event => updateMentionSearch(event.target.value)} onKeyDown={onMentionSearchKeyDown} />
          {mentionSearch && <button className={styles.clearSearch} aria-label="清空搜索" title="清空搜索" onMouseDown={preserveCaret} onClick={clearMentionSearch}><ReferencePickerIcon name="close" /></button>}
        </div>
        <div id={`${menuId}-results`} className={`${styles.list} ${theme.scroll} ${styles.grid}`} data-mention-scroll="true" role="listbox" aria-label={view === 'canvas' ? '画布图片搜索结果' : '资产库图片搜索结果'}>
          {references.map(({ item, index }) => renderOption(item, index, false))}
          {!references.length && <div className={styles.empty} role={view === 'assets' && mentionAssets.loading ? 'status' : undefined}><ReferencePickerIcon name="image" /><span>{view === 'assets' ? mentionAssets.loading ? '正在读取图片…' : mentionAssets.error ? '读取资产库失败，请重试' : '没有匹配的资产图片' : '没有匹配的画布图片'}</span>{view === 'assets' && mentionAssets.error && <button className={styles.textButton} onMouseDown={preserveCaret} onClick={mentionAssets.retry}>重试</button>}</div>}
        </div>
        <div className={styles.hint}>{view === 'assets' ? <button className={styles.browse} onMouseDown={preserveCaret} onClick={openMentionAssets}><ReferencePickerIcon name="assets" />打开资产库搜索 / 多选<ReferencePickerIcon name="right" /></button> : <><span>点击图片插入引用</span><span className={styles.keys}><kbd>Esc</kbd> 返回</span></>}</div>
      </div>
    </div>}
  </div>, document.body)
}
