import type { NodeView } from '../logic/types'
import type { CanvasViewportSource } from '../logic/canvasWindow'
import type { GroupView } from '../logic/workflowGroups'
import { useFlowNavigation } from '../logic/useFlowNavigation'
import type { CanvasSearch } from '../logic/useCanvasSearch'
import styles from '../styles/flowNavigation.module.css'
import type { CanvasSelectionTools } from '../logic/canvasClassification'

interface Props { readOnly?: boolean; search: CanvasSearch; canvasNodes: NodeView[]; groups: GroupView[]; viewportSource: CanvasViewportSource; selectionCount: number; selectionTools: CanvasSelectionTools; onGroup: () => void; onNavigate: (x: number, y: number) => void }
export default function FlowNavigation({ readOnly = false, search, canvasNodes, groups, viewportSource, selectionCount, selectionTools, onGroup, onNavigate }: Props) {
  const { setMapEl, setLensEl, ...nav } = useFlowNavigation(canvasNodes, groups, viewportSource, onNavigate)
  return <>
    <div className={styles.navigation} data-read-only={readOnly} onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}>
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
      {selectionTools.mode && <span className={styles.selectionHint}>拖动框选 · 右键选区设置分类</span>}
    </div>
    <div className={styles.minimap} onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}>
      <button className={styles.mapHeading} aria-expanded={nav.mapOpen} onClick={nav.toggleMap}>小地图<span>{nav.mapOpen ? '收起' : '展开'}</span></button>
      {nav.mapOpen && <svg ref={setMapEl} viewBox={nav.viewBox} role="img" aria-label="画布小地图，点击定位，方向键平移" tabIndex={0} onPointerDown={nav.onMapDown} onPointerMove={nav.onMapMove} onKeyDown={nav.onMapKey}>
        {groups.map(group => <rect key={group.id} className={styles.groupRect} data-search-match={search.matchedGroupIds.has(group.id) || undefined} x={group.x} y={group.y} width={group.width} height={group.height} rx="10" />)}
        {canvasNodes.map(node => <rect key={node.id} data-selected={node.selected} data-search-match={search.matchedIds.has(node.id) || undefined} className={styles.nodeRect} x={node.x} y={node.y} width={node.width} height={node.height} rx="8" />)}
        <rect ref={setLensEl} className={styles.viewport} />
      </svg>}
    </div>
  </>
}
