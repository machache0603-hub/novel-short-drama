import type { TaskCardMessage } from '../logic/taskCardFeedback'
import { useTaskProgressDescription } from '../logic/taskCardFeedback'
import { stopHelpLinkEvent } from '../logic/imageTaskFeedback'
import { useOfficialImageHelp } from '../../../utils/imageErrors'
import styles from '../styles/taskCardFeedback.module.css'
import TaskCardNoticeDetails from './TaskCardNoticeDetails'
import { useTaskCardNoticeDetails } from '../logic/useTaskCardNoticeDetails'
import { useGenerationEstimate } from '../../../hooks/useGenerationEstimate'

interface Props extends TaskCardMessage { priority?: 1 | 2; actionLabel?: string; actionDisabled?: boolean; onAction?: () => void; secondaryActionLabel?: string; onSecondaryAction?: () => void }
export default function TaskCardNotice({ label, message, subject, details, helpUrl, helpLabel, tone = 'status', progress: reportedProgress, progressKind, compactProgress, generationEstimate, queue, full, priority = 1, actionLabel, actionDisabled, onAction, secondaryActionLabel, onSecondaryAction }: Props) {
  const progress = useGenerationEstimate(generationEstimate, reportedProgress)
  const description = useTaskProgressDescription(progressKind, progress, compactProgress, !!generationEstimate)
  const officialUrl = useOfficialImageHelp(helpUrl)
  const noticeDetails = useTaskCardNoticeDetails(label, message, tone, details, !!officialUrl)
  return <div className={styles.notice} data-tone={tone} data-full={full || undefined} data-details={noticeDetails ? true : undefined} data-priority={priority} role={tone === 'error' ? 'alert' : 'status'} aria-label={message ? `${label}：${subject ? subject + '，' : ''}${message}` : label} title={noticeDetails ? undefined : message || description.title || label}>
    <div className={styles.heading}>{tone === 'error' && <svg className={styles.failureIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4.8v3.7M8 11h.01" /></svg>}{tone === 'done' && <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="m5.3 8 1.8 1.8 3.6-3.6" /></svg>}<strong>{label}</strong>{progress != null && !(compactProgress && progressKind === 'upload') && <span>{progress}%</span>}{noticeDetails && <TaskCardNoticeDetails key={noticeDetails.lines.join('\n')} details={noticeDetails} />}</div>
    {subject && <div className={styles.subject} title={subject}>{subject}</div>}
    {queue && <div className={styles.queue} aria-label={`排队位置 ${queue}`}><strong>{queue}</strong><small>当前位置 / 排队总数</small></div>}
    {(progress != null || progressKind === 'indeterminate') && <><progress max={100} value={progress} aria-label={description.label} />{!compactProgress && <small>{description.label}</small>}</>}
    {(message || officialUrl) && <div className={styles.body} data-scroll={noticeDetails ? undefined : 'true'} data-summary={noticeDetails ? true : undefined}><p>{message}</p>{officialUrl && <p className={styles.help}>{helpLabel || '官方文档参考'}：<a href={officialUrl} target="_blank" rel="noopener noreferrer" onPointerDown={stopHelpLinkEvent} onMouseDown={stopHelpLinkEvent} onDoubleClick={stopHelpLinkEvent} onKeyDown={stopHelpLinkEvent} onClick={stopHelpLinkEvent}>{officialUrl}</a></p>}</div>}
    {(actionLabel || secondaryActionLabel) && <div className={styles.actions}>
      {actionLabel && <button type="button" disabled={actionDisabled} onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onClick={onAction}>{actionLabel}</button>}
      {secondaryActionLabel && <button type="button" disabled={actionDisabled} onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onClick={onSecondaryAction}>{secondaryActionLabel}</button>}
    </div>}
  </div>
}
