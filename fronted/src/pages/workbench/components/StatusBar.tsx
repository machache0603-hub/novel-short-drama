import type { WorkbenchController } from '../logic/useWorkbench'
import { IconCheck, IconMark } from './Icons'
import styles from '../styles/statusBar.module.css'

interface StatusBarProps {
  wb: WorkbenchController
}

export default function StatusBar({ wb }: StatusBarProps) {
  return (
    <footer className={styles.bar}>
      <span className={styles.chip}>
        <span className={styles.dot} />
        {wb.sourceLabel}
      </span>
      {wb.mark && (
        <span className={styles.mark}>
          <button className={styles.markGo} title="跳到标记处" onClick={wb.gotoMark}>
            <IconMark />
            {wb.markLabel}
          </button>
          <button className={styles.markX} title="清除标记" aria-label="清除标记" onClick={wb.clearMark}>
            ✕
          </button>
        </span>
      )}
      <span className={styles.flex} />
      {wb.codeIssue && <span className={styles.issue}>{wb.codeIssue}</span>}
      {wb.selStatText && <span className={styles.selStat}>{wb.selStatText}</span>}
      <span>{wb.wordCountText}</span>
      <span className={`${styles.save} ${styles[wb.saveState]}`}>
        <IconCheck />
        {wb.saveText}
      </span>
      <span className={styles.kbd}>Ctrl+S 保存 · Ctrl+M 标记</span>
    </footer>
  )
}
