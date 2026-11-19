import type { CanvasSelectionTools } from '../logic/canvasClassification'
import CanvasCommandIcon from './CanvasCommandIcon'
import styles from '../styles/canvasSelectionBar.module.css'

interface Props { count: number; tools: CanvasSelectionTools; onGroup: () => void }

// 选中两个及以上任务或处于框选模式时，在画布底部居中浮出选区操作；没有选区时不占位置。
export default function CanvasSelectionBar({ count, tools, onGroup }: Props) {
  if (!tools.mode && count < 2) return null
  return <div className={styles.bar} role="toolbar" aria-label="选区操作" data-selection-bar="true" onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}>
    <span className={styles.count}>{count >= 2 ? <>已选 <b>{count}</b> 个任务</> : '拖动鼠标框选任务'}</span>
    {count >= 2 && <button type="button" onClick={onGroup}><CanvasCommandIcon name="group" />创建分组</button>}
    {count >= 2 && tools.imageCount > 0 && tools.onSubject && <button type="button" disabled={!tools.enabled} onClick={tools.onSubject}><CanvasCommandIcon name="image" />设置主体与形象…</button>}
    {count >= 2 && tools.imageCount > 1 && tools.onMerge &&<button type="button" disabled={!tools.mergeEnabled} onClick={tools.onMerge}><CanvasCommandIcon name="merge" />合并为多个版本…</button>}
    <span className={styles.hint}>{count >= 2 ? '右键选区设置分类' : 'Esc 退出'}</span>
    {tools.mode && <button type="button" className={styles.exit} aria-pressed="true" onClick={tools.onToggle}>退出框选</button>}
  </div>
}
