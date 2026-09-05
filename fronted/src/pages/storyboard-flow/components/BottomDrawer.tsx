import type { MouseEvent as ReactMouseEvent } from 'react'
import type { FlowController } from '../logic/useStoryboardFlow'
import { IconChevronUp, IconLog, IconMem } from './FlowIcons'
import styles from '../styles/drawer.module.css'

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
          aria-pressed={flow.drawerTab === 'mem'}
          onClick={() => flow.onDrawerTabClick('mem')}
        >
          <IconMem />
          记忆池 <span className={styles.cnt}>{flow.memory.length}</span>
        </button>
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
          <IconLog />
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
      <div className={styles.body}>
        {flow.drawerTab === 'mem' ? (
          <div className={styles.memPanel}>
            {flow.memory.length === 0 ? (
              <div className={styles.memEmpty}>
                记忆池为空 · 可在下方手动预置(运行时作为初始记忆),任务写入的共享设定也会出现在这里
              </div>
            ) : (
              flow.memory.map((m) => (
                <div key={m.key} className={styles.memCard}>
                  <b>
                    <IconMem />
                    {m.key}
                    <span className={styles.memBtns}>
                      <button title="编辑该条记忆" aria-label={`编辑记忆 ${m.key}`} onClick={() => flow.editMemoryEntry(m.key)}>
                        ✎
                      </button>
                      <button title="删除该条记忆" aria-label={`删除记忆 ${m.key}`} onClick={() => flow.removeMemoryEntry(m.key)}>
                        ✕
                      </button>
                    </span>
                  </b>
                  <p>{m.value}</p>
                  <span className={styles.memMeta}>
                    <span>
                      写入:<i>{m.by}</i>
                    </span>
                    <span>被读取:{m.readBy.length ? m.readBy.join('、') : '—'}</span>
                  </span>
                </div>
              ))
            )}
            <div className={styles.memForm}>
              <input
                className={styles.memKeyInput}
                placeholder="键名,如:世界观"
                value={flow.memKey}
                onChange={(e) => flow.setMemKey(e.target.value)}
              />
              <input
                className={styles.memValInput}
                placeholder="内容(下次运行作为初始记忆注入)"
                value={flow.memValue}
                onChange={(e) => flow.setMemValue(e.target.value)}
              />
              <button className={styles.memSaveBtn} onClick={flow.saveMemoryEntry}>
                写入记忆
              </button>
            </div>
          </div>
        ) : flow.drawerTab === 'history' ? (
          <div className={styles.memPanel}>
            {flow.historyViews.length === 0 ? (
              <div className={styles.memEmpty}>暂无运行历史 · 每次运行结束后自动记录,最多保留 10 条</div>
            ) : (
              flow.historyViews.map((h) => (
                <button key={h.index} className={styles.histItem} onClick={() => flow.viewHistoryRun(h.index)}>
                  <span className={styles.histTime}>{h.time}</span>
                  <span className={h.status === 'done' ? styles.logOk : h.status === 'failed' ? styles.logErr : ''}>
                    {h.statusText}
                  </span>
                  <span className={styles.histMeta}>{h.nodeCount} 个任务 · 点击载入查看</span>
                </button>
              ))
            )}
          </div>
        ) : (
          <div className={styles.logPanel}>
            {flow.logs.length === 0 ? (
              <div className={styles.memEmpty}>暂无日志 · 点击「运行工作流」开始</div>
            ) : (
              flow.logs.map((l, i) => (
                <div key={i}>
                  <span className={styles.logTime}>[{l.time}]</span>{' '}
                  <span
                    className={l.level === 'ok' ? styles.logOk : l.level === 'error' ? styles.logErr : ''}
                  >
                    {l.message}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  )
}
