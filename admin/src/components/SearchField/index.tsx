import Icon from '../Icon'
import { enterHandler } from './logic/searchKeys'
import styles from './styles/searchField.module.css'

interface Props {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  maxLength?: number
  // 不在表单里时，回车触发查询。
  onEnter?: () => void
  wide?: boolean
}

export default function SearchField({ label, value, onChange, placeholder, maxLength, onEnter, wide }: Props) {
  return (
    <label className={`${styles.field} ${wide ? styles.wide : ''}`}>
      <span className={styles.label}>{label}</span>
      <span className={styles.control}>
        <Icon name="search" size={15} className={styles.icon} />
        <input
          type="search"
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={event => onChange(event.target.value)}
          onKeyDown={enterHandler(onEnter)}
        />
      </span>
    </label>
  )
}
