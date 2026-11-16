import { createPortal } from 'react-dom'
import type { TaskCardNoticeProps } from '../logic/taskNoticePresentation'
import type { useTaskNoticePopover } from '../logic/useTaskNoticePopover'
import theme from '../styles/referencePickerTheme.module.css'
import styles from '../styles/taskCardFeedback.module.css'

interface Props extends TaskCardNoticeProps, Pick<ReturnType<typeof useTaskNoticePopover>, 'mode' | 'id' | 'setPanelEl' | 'enter' | 'leave' | 'blur' | 'stopPointer' | 'stopEvent' | 'keyDown' | 'dismiss' | 'showDetails'> {
  lines: string[]
  officialUrl?: string
  description: string
}
export function TaskCardNoticeContent({ mode, id, setPanelEl, enter, leave, blur, stopPointer, stopEvent, keyDown, dismiss, showDetails, label, subject, lines, details, officialUrl, helpLabel, description, progress, queue, actionLabel, actionDisabled, onAction, secondaryActionLabel, onSecondaryAction, tone }: Props) {
  return <section ref={setPanelEl} id={id} className={`${theme.surface} ${theme.scroll} ${styles.popover}`} data-task-notice-popover data-mode={mode} data-tone={tone} data-scroll="true" role={mode === 'pinned' ? 'dialog' : 'tooltip'} aria-label={`${label}详情与操作`} tabIndex={-1} onPointerEnter={enter} onPointerLeave={leave} onBlur={blur} onPointerDown={stopPointer} onMouseDown={stopPointer} onClick={stopEvent} onDoubleClick={stopEvent} onContextMenu={stopEvent} onKeyDown={keyDown} onWheel={stopEvent}>
    <header><strong>{label}</strong>{mode === 'pinned' && <button type="button" className={styles.close} aria-label="关闭任务状态" onClick={dismiss}>×</button>}</header>
    <div className={styles.popoverBody}>
      {subject && <p className={styles.subject}>{subject}</p>}
      {queue && <p>排队位置 {queue}</p>}
      {progress != null && <p className={styles.progressDescription}>{description}：{progress}%</p>}
      {lines.map((line, index) => <p key={index}>{line}</p>)}
      {officialUrl && mode === 'pinned' && <p className={styles.help}>{helpLabel || '官方文档参考'}：<a href={officialUrl} target="_blank" rel="noopener noreferrer">{officialUrl}</a></p>}
    </div>
    {mode === 'pinned' && <footer>
      {details && <button type="button" onClick={showDetails}>查看详情</button>}
      {actionLabel && <button type="button" disabled={actionDisabled} onClick={onAction}>{actionLabel}</button>}
      {secondaryActionLabel && <button type="button" disabled={actionDisabled} onClick={onSecondaryAction}>{secondaryActionLabel}</button>}
    </footer>}
  </section>
}

export default function TaskCardNoticePopover(props: Props) {
  return createPortal(<TaskCardNoticeContent {...props} />, document.body)
}
