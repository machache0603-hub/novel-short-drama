import type { Theme } from '../../../hooks/useTheme'
import styles from '../styles/canvasThemeToggle.module.css'

interface Props { theme: Theme; onToggleTheme: () => void; className?: string }

export default function CanvasThemeToggle({ theme, onToggleTheme, className = '' }: Props) {
  return <div className={`${styles.control} ${className}`}>
    <button type="button" className={styles.button} onClick={onToggleTheme} aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到暗色模式'} title={theme === 'dark' ? '切换到浅色模式' : '切换到暗色模式'}>
      {theme === 'dark' ? <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3.5" /><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M15.7 4.3l-1.4 1.4M5.7 14.3l-1.4 1.4" /></svg> : <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.5 12.5A7 7 0 0 1 7.5 3.5a7 7 0 1 0 9 9z" /></svg>}
      <span className={styles.label}>{theme === 'dark' ? '浅色' : '暗色'}</span>
    </button>
  </div>
}
