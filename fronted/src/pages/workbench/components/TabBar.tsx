import type { WorkbenchController } from '../logic/useWorkbench'
import { IconClose, IconOutline, IconServer } from './Icons'
import styles from '../styles/tabBar.module.css'

interface TabBarProps {
  wb: WorkbenchController
}

export default function TabBar({ wb }: TabBarProps) {
  return (
    <div className={styles.bar}>
      <div className={styles.tabs} role="tablist">
        {wb.tabs.map((tab) => (
          <div
            key={`${tab.source}:${tab.path}`}
            className={[
              styles.tab,
              wb.isTabActive(tab) ? styles.tabActive : '',
              tab.dirty ? styles.tabDirty : '',
            ].join(' ')}
            role="tab"
            aria-selected={wb.isTabActive(tab)}
            onClick={() => wb.activateTab(tab)}
          >
            {tab.source === 'server' && <IconServer className={styles.srcIcon} />}
            <span className={styles.name}>{tab.name}</span>
            <span className={styles.dot} />
            <button
              className={styles.close}
              aria-label={`关闭 ${tab.name}`}
              onClick={(e) => wb.onTabClose(e, tab)}
            >
              <IconClose />
            </button>
          </div>
        ))}
      </div>
      <div className={styles.side}>
        <button
          className={styles.iconBtn}
          title="显示 / 隐藏右侧大纲与高亮词"
          aria-label="显示或隐藏右侧大纲与高亮词"
          aria-pressed={wb.outlineVisible}
          onClick={wb.toggleOutline}
        >
          <IconOutline />
        </button>
      </div>
    </div>
  )
}
