import type { MouseEvent as ReactMouseEvent } from 'react'
import type { FlowController } from '../logic/useStoryboardFlow'
import { IconChevronUp, IconHistory, IconLog } from './FlowIcons'
import styles from '../styles/drawer.module.css'
import VirtualRows from './VirtualRows'
import RunHistoryPanel from './RunHistoryPanel'

interface BottomDrawerProps {
  flow: FlowController
  setPanelEl: (el: HTMLDivElement | null) => void
  onResizeStart: (e: ReactMouseEvent) => void
}

export default function BottomDrawer({ flow, setPanelEl, onResizeStart }: BottomDrawerProps) {
  return (
    <div className={`${styles.drawer} ${flow.drawerOpen ? '' : styles.closed}`} ref={setPanelEl}>
      {flow.drawerOpen && (
        <div
          className={styles.resizer}
          role="separator"
          aria-orientation="horizontal"
          title="拖拽调整高度"
          onMouseDown={onResizeStart}
        />
      )}
      <div className={styles.bar}>
        <button
          className={styles.tab}
          aria-pressed={flow.drawerTab === 'log'}
          onClick={() => flow.onDrawerTabClick('log')}
        >
          <IconLog />
          运行日志 <span className={styles.cnt}>{flow.logs.length}</span>
        </button>
        <button
          className={styles.tab}
          aria-pressed={flow.drawerTab === 'history'}
          onClick={() => flow.onDrawerTabClick('history')}
        >
          <IconHistory />
          历史
        </button>
        <span className={styles.flex} />
        {flow.drawerTab === 'log' && flow.logs.length > 0 && (
          <button className={styles.tabAction} onClick={flow.copyLogs}>
            复制日志
          </button>
        )}
        <button
          className={styles.toggle}
          aria-label="收起或展开面板"
          onClick={() => flow.setDrawerOpen(!flow.drawerOpen)}
        >
          <IconChevronUp />
        </button>
      </div>
      {flow.drawerOpen && <div className={styles.body}>
        {flow.drawerTab === 'history' ? (
          <RunHistoryPanel items={flow.historyViews} loading={flow.historyLoading} error={flow.historyError} openingId={flow.historyOpeningId}
            running={flow.runStatus === 'running'} onRefresh={flow.refreshRunHistory} onView={flow.viewHistoryRun} />
        ) : (
          <div className={styles.logPanel}>
            {flow.logs.length === 0 ? (
              <div className={styles.memEmpty}>暂无日志 · 从任务块运行后查看进度</div>
            ) : (
              <VirtualRows items={flow.logs} kind="logs">{(l, i) => (
                <div key={i}>
                  <span className={styles.logTime}>[{l.time}]</span>{' '}
                  <span
                    className={l.level === 'ok' ? styles.logOk : l.level === 'error' ? styles.logErr : ''}
                  >
                    {l.message}
                  </span>
                </div>
              )}</VirtualRows>
            )}
          </div>
        )}
      </div>}
    </div>
  )
}
