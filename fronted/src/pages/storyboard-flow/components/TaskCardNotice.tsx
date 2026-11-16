import { useTaskProgressDescription } from '../logic/taskCardFeedback'
import { useOfficialImageHelp } from '../../../utils/imageErrors'
import styles from '../styles/taskCardFeedback.module.css'
import { TaskNoticeDetailsDialog } from './TaskCardNoticeDetails'
import { useTaskCardDetailsDialog, useTaskCardNoticeDetails } from '../logic/useTaskCardNoticeDetails'
import { useGenerationEstimate } from '../../../hooks/useGenerationEstimate'
import { taskNoticePresentation, type TaskCardNoticeProps } from '../logic/taskNoticePresentation'
import { useTaskNoticePopover } from '../logic/useTaskNoticePopover'
import TaskCardNoticePopover from './TaskCardNoticePopover'

export default function TaskCardNotice({ label, message, subject, details, helpUrl, helpLabel, tone = 'status', progress: reportedProgress, progressKind, compactProgress, generationEstimate, queue, full, priority = 1, actionLabel, actionDisabled, onAction, secondaryActionLabel, onSecondaryAction }: TaskCardNoticeProps) {
  const progress = useGenerationEstimate(generationEstimate, reportedProgress)
  const description = useTaskProgressDescription(progressKind, progress, compactProgress, !!generationEstimate)
  const officialUrl = useOfficialImageHelp(helpUrl)
  const noticeDetails = useTaskCardNoticeDetails(label, message, tone, details, !!officialUrl)
  const dialog = useTaskCardDetailsDialog()
  const { mode, id, setTriggerEl, setPanelEl, enter, leave, focus, blur, toggle, stopPointer, stopEvent, keyDown, dismiss, showDetails } = useTaskNoticePopover(dialog.show)
  const presentation = taskNoticePresentation({ label, message, subject, details: noticeDetails, tone, queue, compactProgress, progressKind }, progress)
  return <div className={styles.notice} data-task-corner-notice data-counter={presentation.compactCounter ? true : undefined} data-progress={presentation.progressVisible && !presentation.compactCounter || undefined} data-open={mode !== 'closed' || undefined} data-tone={tone} data-full={full || undefined} data-details={noticeDetails ? true : undefined} data-priority={priority} role={tone === 'error' ? 'alert' : 'status'} aria-label={presentation.accessibleLabel}>
    <button type="button" ref={setTriggerEl} className={styles.trigger} aria-label={`${presentation.accessibleLabel}，查看详情与操作`} aria-describedby={mode === 'hover' ? id : undefined} aria-controls={mode === 'pinned' ? id : undefined} aria-expanded={mode === 'pinned'} aria-haspopup="dialog" onPointerEnter={enter} onPointerLeave={leave} onFocus={focus} onBlur={blur} onPointerDown={stopPointer} onMouseDown={stopPointer} onDoubleClick={stopEvent} onClick={toggle} onKeyDown={keyDown}>
      {tone === 'error' ? <svg className={styles.failureIcon} data-task-failure-icon viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4.8v3.7M8 11h.01" /></svg>
        : tone === 'done' ? <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="m5.3 8 1.8 1.8 3.6-3.6" /></svg>
        : tone === 'paused' ? <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><path d="M5 4v8M11 4v8" /></svg>
        : <svg className={styles.loadingRing} data-indeterminate={progress == null || undefined} viewBox="0 0 16 16" fill="none" strokeWidth="1.5" aria-hidden="true"><circle className={styles.ringTrack} cx="8" cy="8" r="6" /><circle className={styles.ringValue} cx="8" cy="8" r="6" pathLength="100" strokeDasharray={presentation.progressRing} /></svg>}
      <span className={styles.visuallyHidden}>{presentation.label}</span>
      {presentation.compactCounter ? <span className={styles.counter}>{presentation.compactCounter}</span> : presentation.progressVisible && <span className={styles.percent}>{progress}</span>}
      {(progress != null || progressKind === 'indeterminate') && <progress className={styles.visuallyHidden} max={100} value={progress} aria-label={description.label} />}
    </button>
    {mode !== 'closed' && <TaskCardNoticePopover mode={mode} id={id} setPanelEl={setPanelEl} enter={enter} leave={leave} blur={blur} stopPointer={stopPointer} stopEvent={stopEvent} keyDown={keyDown} dismiss={dismiss} showDetails={showDetails} label={label} subject={subject} lines={presentation.lines} details={noticeDetails} officialUrl={officialUrl} helpLabel={helpLabel} description={description.label} progress={progress} queue={queue} actionLabel={actionLabel} actionDisabled={actionDisabled} onAction={onAction} secondaryActionLabel={secondaryActionLabel} onSecondaryAction={onSecondaryAction} tone={tone} />}
    {dialog.open && noticeDetails && <TaskNoticeDetailsDialog details={noticeDetails} onClose={dialog.close} />}
  </div>
}
