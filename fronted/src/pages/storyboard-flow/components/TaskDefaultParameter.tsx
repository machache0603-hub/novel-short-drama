import VideoParameterSelect from './VideoParameterSelect'
import type { VideoParameterOption } from '../logic/useVideoParameterSelect'
import styles from '../styles/taskDefaultsDialog.module.css'

interface Props { label: string; 'aria-label': string; value: string | number; options: VideoParameterOption[]; onChange: (value: string) => void; disabled: boolean }
export default function TaskDefaultParameter({ label, 'aria-label': ariaLabel, value, options, onChange, disabled }: Props) {
  return <div className={styles.field}><span>{label}</span><VideoParameterSelect className={styles.parameterSelect} label={label} aria-label={ariaLabel} value={value} options={options} onChange={onChange} disabled={disabled} align="start" /></div>
}
