import type { CanvasSearch } from '../logic/useCanvasSearch'
import CanvasCommandIcon from './CanvasCommandIcon'
import styles from '../styles/flowNavigation.module.css'

interface Props { search: CanvasSearch; open: boolean; focusToken: number }

// 按需显示的任务搜索：Ctrl / ⌘ + F 或命令窗口呼出，Esc 清空并收起。
export default function FlowNavigation({ search, open, focusToken }: Props) {
  if (!open && !search.query) return null
  return (
    <div className={styles.navigation} role="search" data-canvas-navigation="true" onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}>
      <div className={styles.searchField}>
        <CanvasCommandIcon name="search" className={styles.searchIcon} />
        <input key={focusToken} autoFocus type="search" aria-label="搜索任务" placeholder="搜索任务名称或提示词…" value={search.query} onChange={event => search.setQuery(event.target.value)} onKeyDown={search.onSearchKey} />
        {search.query.trim() && <span className={styles.count} aria-hidden="true">{search.loading ? '…' : search.resultCount}</span>}
        <button type="button" className={styles.close} aria-label="关闭搜索" title="关闭搜索（Esc）" onClick={search.close}>×</button>
      </div>
      {search.query.trim() && <div className={styles.results} aria-label="任务搜索结果">
        <small role="status" aria-live="polite">{search.loading ? '正在补全关联正文…' : search.resultCount ? `找到 ${search.resultCount} 个任务 · 已高亮 · Enter 定位第一个` : search.needsDetails ? '部分关联正文尚未读取完整' : '没有匹配的任务'}</small>
        {search.needsDetails && !search.loading && <button type="button" onClick={search.prepare}>{search.error || '继续搜索完整关联正文'} · 重试</button>}
        {search.results.map(result => <button type="button" key={result.id} onClick={() => search.locate(result.id)}><span className={styles.resultText}><strong>{result.title}</strong><span>{result.excerpt}</span></span><small>{result.matchedField}</small></button>)}
        {search.resultCount > 50 && <small>显示前 50 项，全部匹配任务已高亮</small>}
      </div>}
    </div>
  )
}
