import Icon from '../../../components/Icon'
import { useTheme } from '../../../hooks/useTheme'
import { themeIcon } from '../logic/themeIcon'
import styles from '../styles/themeSwitch.module.css'

export default function ThemeSwitch() {
  const { theme, options, setTheme } = useTheme()
  return (
    <div className={styles.switch} role="group" aria-label="界面主题">
      {options.map(option => (
        <button key={option.value} type="button" aria-pressed={theme === option.value} aria-label={option.label} title={option.label} onClick={() => setTheme(option.value)}>
          <Icon name={themeIcon(option.value)} size={15} />
        </button>
      ))}
    </div>
  )
}
