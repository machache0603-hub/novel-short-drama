import type { NodeView } from '../logic/types'
import type { CanvasViewport } from '../logic/useCanvasWindow'
import type { GroupView } from '../logic/workflowGroups'
import { useFlowNavigation } from '../logic/useFlowNavigation'
import styles from '../styles/flowNavigation.module.css'

interface Props { nodes: NodeView[]; canvasNodes: NodeView[]; groups: GroupView[]; viewport: CanvasViewport; selectionCount: number; onGroup: () => void; onLocate: (id: string) => void; onNavigate: (x: number, y: number) => void }
export default function FlowNavigation({ nodes, canvasNodes, groups, viewport, selectionCount, onGroup, onLocate, onNavigate }: Props) {
  const nav = useFlowNavigation(nodes, canvasNodes, groups, viewport, onLocate, onNavigate)
  return <>
    <div className={styles.navigation} onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}>
      <div className={styles.search}>
        <input type="search" aria-label="搜索任务" placeholder="搜索任务名称…" value={nav.query} onChange={event => nav.setQuery(event.target.value)} onKeyDown={nav.onSearchKey} />
        {nav.query.trim() && <div className={styles.results} aria-label="任务搜索结果"><small>{nav.resultCount ? `找到 ${nav.resultCount} 个任务` : '没有匹配的任务'}</small>{nav.results.map(node => <button key={node.id} onClick={() => nav.locate(node.id)}><span>{node.title}</span><small>{node.statusText}</small></button>)}{nav.resultCount > 50 && <small>显示前 50 项，请输入更完整的名称</small>}</div>}
      </div>
      <button className={styles.groupButton} disabled={!selectionCount} title="Ctrl / ⌘ 点选或框选后创建分组" onClick={onGroup}>＋ 分组{selectionCount > 0 && ` (${selectionCount})`}</button>
    </div>
    <div className={styles.minimap} onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}>
      <button className={styles.mapHeading} aria-expanded={nav.mapOpen} onClick={nav.toggleMap}>小地图<span>{nav.mapOpen ? '收起' : '展开'}</span></button>
      {nav.mapOpen && <svg viewBox={nav.viewBox} role="img" aria-label="画布小地图，点击定位，方向键平移" tabIndex={0} onPointerDown={nav.onMapDown} onPointerMove={nav.onMapMove} onKeyDown={nav.onMapKey}>
        {groups.map(group => <rect key={group.id} className={styles.groupRect} x={group.x} y={group.y} width={group.width} height={group.height} rx="10" />)}
        {canvasNodes.map(node => <rect key={node.id} data-selected={node.selected} className={styles.nodeRect} x={node.x} y={node.y} width={node.width} height={node.height} rx="8" />)}
        <rect className={styles.viewport} x={viewport.x} y={viewport.y} width={viewport.width} height={viewport.height} />
      </svg>}
    </div>
  </>
}
