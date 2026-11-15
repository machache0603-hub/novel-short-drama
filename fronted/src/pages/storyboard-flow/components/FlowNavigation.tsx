import type { CanvasSearch } from '../logic/useCanvasSearch'
import styles from '../styles/flowNavigation.module.css'
import type { CanvasSelectionTools } from '../logic/canvasClassification'

interface Props { readOnly?: boolean; search: CanvasSearch; selectionCount: number; selectionTools: CanvasSelectionTools; onGroup: () => void }
export default function FlowNavigation({ readOnly = false, search, selectionCount, selectionTools, onGroup }: Props) {
  return (
    <div className={styles.navigation} data-canvas-navigation="true" data-read-only={readOnly} data-merge-selection={selectionTools.imageCount > 1} onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}>
      <div className={styles.search}>
        <div className={styles.searchField}>
        <input type="search" aria-label="搜索任务" placeholder="搜索名称或提示词…" value={search.query} onChange={event => search.setQuery(event.target.value)} onKeyDown={search.onSearchKey} />
        {search.query && <button type="button" className={styles.clearSearch} aria-label="清空搜索" title="清空搜索（Esc）" onClick={search.clear}>×</button>}
        </div>
        {search.query.trim() && <div className={styles.results} aria-label="任务搜索结果">
          <small role="status" aria-live="polite">{search.loading ? '正在补全关联正文…' : search.resultCount ? `找到 ${search.resultCount} 个任务 · 已高亮` : search.needsDetails ? '部分关联正文尚未读取完整' : '没有匹配的任务'}</small>
          {search.needsDetails && !search.loading && <button type="button" onClick={search.prepare}>{search.error || '继续搜索完整关联正文'} · 重试</button>}
          {search.results.map(result => <button type="button" key={result.id} onClick={() => search.locate(result.id)}><span className={styles.resultText}><strong>{result.title}</strong><span>{result.excerpt}</span></span><small>{result.matchedField}</small></button>)}
          {search.resultCount > 50 && <small>显示前 50 项，全部匹配任务已高亮</small>}
        </div>}
      </div>
      {!readOnly && <button className={styles.groupButton} aria-label="框选参考图" aria-pressed={selectionTools.mode} disabled={!selectionTools.enabled} title="点击后拖动框选，Esc 取消" onClick={selectionTools.onToggle}>框选</button>}
      {!readOnly && <button className={styles.groupButton} disabled={!selectionCount} title="Ctrl / ⌘ 点选或框选后创建分组" onClick={onGroup}>＋ 分组{selectionCount > 0 && ` (${selectionCount})`}</button>}
      {!readOnly && selectionTools.imageCount > 1 && selectionTools.onMerge && <button className={`${styles.groupButton} ${styles.mergeButton}`} disabled={!selectionTools.mergeEnabled} onClick={selectionTools.onMerge}>合并为多个版本…</button>}
      {selectionTools.mode && <span className={styles.selectionHint}>拖动框选 · 右键选区设置分类</span>}
    </div>
  )
}
