import styles from '../styles/videoPromptNotice.module.css'

interface Props { message: string; kind?: 'status' | 'error'; canSwitch: boolean; disabled: boolean; onSwitch: () => void }

export default function VideoPromptNotice({ message, kind = 'error', canSwitch, disabled, onSwitch }: Props) {
  return <div className={styles.notice} data-kind={kind} role={kind === 'status' ? 'status' : 'alert'} aria-label="视频生成提示">
    <p>{message}</p>
    {canSwitch && <button type="button" disabled={disabled} onClick={onSwitch}>切换全能参考</button>}
  </div>
}
