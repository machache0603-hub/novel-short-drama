import type { FlowController } from '../logic/useStoryboardFlow'
import MemoryPoolPanel from './MemoryPoolPanel'
import { IconMem } from './FlowIcons'
import styles from '../styles/library.module.css'

interface LibraryPanelProps {
  flow: FlowController
  setPanelEl: (el: HTMLElement | null) => void
}

export default function LibraryPanel({ flow, setPanelEl }: LibraryPanelProps) {
  return (
    <div className={styles.layer} onKeyDown={flow.onMemoryPanelKeyDown}>
      <div className={`${styles.dock} ${flow.sidebarOpen ? styles.dockOpen : ''}`} ref={setPanelEl}>
        <aside id="workflow-memory-panel" aria-label="MCP 共享记忆池" aria-hidden={!flow.sidebarOpen} inert={!flow.sidebarOpen} className={styles.panel}>
          <div className={styles.head}>
            <span className={styles.headIcon}><IconMem /></span>
            <div className={styles.heading}><strong>MCP 共享记忆池</strong><span>工作流共享上下文</span></div>
          </div>
          <MemoryPoolPanel key={flow.wfId} flow={flow} />
        </aside>
        {flow.sidebarOpen && (
          <div className={styles.resizer} role="separator" aria-orientation="vertical" aria-label="调整记忆池宽度" title="拖拽调整记忆池宽度" onMouseDown={flow.onSidebarResizeStart} />
        )}
        <button
          className={styles.toggle}
          title={flow.sidebarOpen ? '收起记忆池' : '展开记忆池'}
          aria-label={flow.sidebarOpen ? '隐藏记忆池' : '显示记忆池'}
          aria-expanded={flow.sidebarOpen}
          aria-controls="workflow-memory-panel"
          onClick={flow.toggleSidebar}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 3.5 10.5 8 6 12.5" />
          </svg>
        </button>
      </div>
    </div>
  )
}
