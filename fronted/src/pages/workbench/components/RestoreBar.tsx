import type { WorkbenchController } from '../logic/useWorkbench'
import { IconClock } from './Icons'
import styles from '../styles/restoreBar.module.css'

interface RestoreBarProps {
  wb: WorkbenchController
}

export default function RestoreBar({ wb }: RestoreBarProps) {
  if (!wb.restore) return null
  return (
    <div className={styles.bar} role="status">
      <IconClock />
      <span className={styles.text}>
        检测到 <b>「{wb.restore.name}」</b> 有一份未保存的草稿,要恢复吗?
      </span>
      <button className={styles.action} onClick={wb.applyRestore}>
        恢复草稿
      </button>
      <button className={styles.ghost} onClick={wb.dismissRestore}>
        放弃
      </button>
    </div>
  )
}
