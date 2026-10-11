import styles from '../styles/formatInput.module.css'
interface Props { onFormat: () => void; disabled?: boolean; inline?: boolean }
export default function FormatInputButton({ onFormat, disabled, inline }: Props) {
  return <div className={`${styles.tools} ${inline ? styles.inline : ''}`}><button type="button" disabled={disabled} title="JSON 缩进对齐，普通文本按句换行" onClick={onFormat}>格式化</button></div>
}
