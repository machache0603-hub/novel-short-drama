import type { MouseEvent } from 'react'
import type { GroupView } from '../logic/workflowGroups'
import type { BatchGroupAction } from '../logic/canvasBatchProgress'
import { useGroupFrame, type GroupBatchControl } from '../logic/useGroupFrame'
import styles from '../styles/groupFrame.module.css'
interface Props { batchAction?:BatchGroupAction; batchBusy?:boolean; onOpenBatch?:(id:string,send?:boolean)=>void; onBatchControl?:(id:string,action:GroupBatchControl)=>void; readOnly?: boolean; group: GroupView; searchMatched?: boolean; onMove: (event: MouseEvent, id: string) => void; onRename: (id: string, name: string) => void; onToggle: (id: string) => void; onDissolve: (id: string) => void }
export default function GroupFrame({ batchAction,batchBusy=false,onOpenBatch,onBatchControl,readOnly = false, group, searchMatched = false, onMove, onRename, onToggle, onDissolve }: Props) {
  const { onNameKey, onNameBlur, onCancel, confirmCancel, onEndReview, confirmEndReview, headerWidth, onPause, onResume } = useGroupFrame(group, onRename, readOnly ? undefined : batchAction, onBatchControl)
  const batch = readOnly ? undefined : batchAction
  return <g data-group-id={group.id} data-search-match={searchMatched || undefined}>
    <rect className={styles.frame} data-collapsed={group.collapsed} data-search-match={searchMatched || undefined} x={group.x} y={group.y} width={group.width} height={group.height} rx="15" />
    <foreignObject className={styles.headerBox} x={group.x + 8} y={group.y + 6} width={headerWidth} height={group.collapsed ? group.height - 12 : 40}>
      <div className={styles.header} data-batch={!!batch || undefined} onMouseDown={event => onMove(event, group.id)} onContextMenu={event => event.stopPropagation()}>
        {!readOnly && <span className={styles.grip} title="拖动以移动整个分组">⠿</span>}
        <input readOnly={readOnly} key={group.name} defaultValue={group.name} maxLength={80} aria-label={`分组名称 ${group.name}`} onBlur={onNameBlur} onKeyDown={onNameKey} />
        {batch&&<span className={styles.batchActions} role="toolbar" aria-label={`批次操作 ${group.name}`} onMouseDown={event=>event.stopPropagation()}>
          {batch.active&&<button className={styles.batchStatus} title={batch.hint} onClick={()=>onOpenBatch?.(group.id)} aria-label={`查看进度 ${group.name}：${batch.hint}`}>{batch.status}</button>}
          <button className={styles.batchAction} title={batch.hint} onClick={()=>onOpenBatch?.(group.id)} aria-label={`批量设置 ${group.name}`}>设置</button>
          {!batch.active&&<button className={styles.batchAction} data-primary="true" title={batch.sendHint} disabled={batch.sendBlocked||batchBusy} onClick={()=>onOpenBatch?.(group.id,true)} aria-label={`一键发送 ${group.name}`}>发送</button>}
          {batch.canPause&&<button className={styles.batchAction} disabled={batchBusy} title="暂停尚未发送的任务，已提交任务继续跟踪" onClick={onPause} aria-label={`暂停批次 ${group.name}`}>暂停</button>}
          {batch.canResume&&<button className={styles.batchAction} data-primary="true" disabled={batchBusy} title="继续本批次剩余任务" onClick={onResume} aria-label={`继续批次 ${group.name}`}>继续</button>}
          {batch.canCancel&&<button className={styles.batchAction} data-danger="true" data-confirm={confirmCancel || undefined} disabled={batchBusy} title="取消尚未提交的任务，已提交任务继续跟踪；画布任务与提示词保留" onClick={onCancel} aria-label={confirmCancel?`确认取消批次 ${group.name}`:`取消批次 ${group.name}`}>{confirmCancel?'确认取消':'取消'}</button>}
          {batch.reviewCount>0&&<button className={styles.batchAction} data-danger="true" data-confirm={confirmEndReview || undefined} disabled={batchBusy} title="结束提交结果待核对任务的本站等待；不会重新生成，豆包网页中已提交的生成不受影响" onClick={onEndReview} aria-label={confirmEndReview?`确认结束等待 ${group.name}`:`结束等待 ${group.name}`}>{confirmEndReview?'确认结束':'结束等待'}</button>}
        </span>}
        <button aria-label={`${group.collapsed ? '展开' : '折叠'}分组 ${group.name}`} aria-expanded={!group.collapsed} title={group.collapsed ? '展开分组' : '折叠分组'} onClick={() => onToggle(group.id)}>{group.collapsed ? '＋' : '−'}</button>
        {!readOnly && <button aria-label={`解散分组 ${group.name}`} title="解散分组，保留任务和连线" onClick={() => onDissolve(group.id)}>×</button>}
        {group.collapsed && <span className={styles.summary}>{group.count} 个任务 · 折叠不影响运行</span>}
      </div>
    </foreignObject>
  </g>
}
