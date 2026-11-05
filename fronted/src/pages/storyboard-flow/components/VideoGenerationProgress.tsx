import styles from '../styles/videoGenerationProgress.module.css'

interface Props { value: number; label: string; variant: 'card' | 'compact' | 'editor' }

export default function VideoGenerationProgress({ value, label, variant }: Props) {
  return <div className={`${styles.progress} ${styles[variant]}`} role="status" aria-label={`${label}，阶段进度 ${value}%`} title="按实际处理阶段更新，不表示视频已完成的比例；生成阶段可能持续较久">
    <span>{label}</span><strong>{value}%</strong>
    <progress max={100} value={value} aria-label="视频生成阶段进度" />
    <small>阶段进度{variant === 'compact' ? ' · 保留已有视频' : ''}</small>
  </div>
}
