import type { AttachRefMeta } from '../logic/refInput'
import { useVideoPromptCount } from '../logic/useVideoPromptCount'
import styles from '../styles/videoPromptCount.module.css'

interface Props { value: string; promptMax?: number; loading: boolean; metas: AttachRefMeta[] }

export default function VideoPromptCount({ value, promptMax, loading, metas }: Props) {
  const { exceeded, label, warning, hint } = useVideoPromptCount(value, promptMax, loading, metas)
  return <div className={styles.counter} data-over-limit={exceeded} title={hint}>
    {warning && <span className={styles.warning}>{warning}</span>}
    <output aria-label="视频输入字数" aria-live="off">{label}</output>
  </div>
}
