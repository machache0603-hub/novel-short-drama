import type { TaskCardMessage } from '../logic/taskCardFeedback'
import styles from '../styles/taskCardFeedback.module.css'

interface Props extends TaskCardMessage { priority?: 1 | 2; actionLabel?: string; actionDisabled?: boolean; onAction?: () => void }
export default function TaskCardNotice({ label, message, tone = 'status', progress, queue, full, priority = 1, actionLabel, actionDisabled, onAction }: Props) {
  return <div className={styles.notice} data-tone={tone} data-full={full || undefined} data-priority={priority} role={tone === 'error' ? 'alert' : 'status'} aria-label={message ? `${label}：${message}` : label} title={message || (progress != null ? '按实际处理阶段更新，不代表视频或图片的渲染完成比例' : label)}>
    <div className={styles.heading}>{tone === 'done' && <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="m5.3 8 1.8 1.8 3.6-3.6" /></svg>}<strong>{label}</strong>{progress != null && <span>{progress}%</span>}</div>
    {queue && <div className={styles.queue} aria-label={`排队位置 ${queue}`}><strong>{queue}</strong><small>当前位置 / 排队总数</small></div>}
    {progress != null && <><progress max={100} value={progress} aria-label="任务阶段进度" /><small>阶段进度</small></>}
    {message && <p data-scroll="true">{message}</p>}
    {actionLabel && <button type="button" disabled={actionDisabled} onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onClick={onAction}>{actionLabel}</button>}
  </div>
}
