import type { MouseEvent } from 'react'
import type { GroupView } from '../logic/workflowGroups'
import { useGroupFrame } from '../logic/useGroupFrame'
import styles from '../styles/groupFrame.module.css'
interface Props { readOnly?: boolean; group: GroupView; searchMatched?: boolean; onMove: (event: MouseEvent, id: string) => void; onRename: (id: string, name: string) => void; onToggle: (id: string) => void; onDissolve: (id: string) => void }
export default function GroupFrame({ readOnly = false, group, searchMatched = false, onMove, onRename, onToggle, onDissolve }: Props) {
  const { onNameKey, onNameBlur } = useGroupFrame(group.id, group.name, onRename)
  return <g data-group-id={group.id} data-search-match={searchMatched || undefined}>
    <rect className={styles.frame} data-collapsed={group.collapsed} data-search-match={searchMatched || undefined} x={group.x} y={group.y} width={group.width} height={group.height} rx="15" />
    <foreignObject x={group.x + 8} y={group.y + 6} width={group.width - 16} height={group.collapsed ? group.height - 12 : 40}>
      <div className={styles.header} onMouseDown={event => onMove(event, group.id)} onContextMenu={event => event.stopPropagation()}>
        {!readOnly && <span className={styles.grip} title="拖动以移动整个分组">⠿</span>}
        <input readOnly={readOnly} key={group.name} defaultValue={group.name} maxLength={80} aria-label={`分组名称 ${group.name}`} onBlur={onNameBlur} onKeyDown={onNameKey} />
        <button aria-label={`${group.collapsed ? '展开' : '折叠'}分组 ${group.name}`} aria-expanded={!group.collapsed} title={group.collapsed ? '展开分组' : '折叠分组'} onClick={() => onToggle(group.id)}>{group.collapsed ? '＋' : '−'}</button>
        {!readOnly && <button aria-label={`解散分组 ${group.name}`} title="解散分组，保留任务和连线" onClick={() => onDissolve(group.id)}>×</button>}
        {group.collapsed && <span className={styles.summary}>{group.count} 个任务 · 折叠不影响运行</span>}
      </div>
    </foreignObject>
  </g>
}
