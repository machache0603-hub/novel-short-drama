import type { RunHistoryView } from '../logic/runHistory'
import { IconHistory, IconLog } from './FlowIcons'
import styles from '../styles/runHistoryPanel.module.css'

interface Props {
  items: RunHistoryView[]
  loading: boolean
  error: string
  openingId: string
  running: boolean
  onRefresh: () => void
  onView: (index: number) => void
}

export default function RunHistoryPanel({ items, loading, error, openingId, running, onRefresh, onView }: Props) {
  return (
    <section className={styles.panel} aria-label="运行历史" aria-busy={loading}>
      <div className={styles.toolbar}>
        <div className={styles.heading}>
          <h3>运行记录</h3>
          <span className={styles.count}>{items.length} 条</span>
          <span className={styles.hint}>{running ? '运行结束后可查看历史' : '最近 10 条 · 按时间倒序'}</span>
        </div>
        <button className={styles.refresh} onClick={onRefresh} disabled={loading || !!openingId} aria-label="刷新运行历史">
          <IconHistory className={loading ? styles.spinning : undefined} />
          {loading ? '加载中' : '刷新'}
        </button>
      </div>
      <div className={styles.content}>
        {error && <div className={styles.error} role="alert"><span>{error}</span><button onClick={onRefresh} disabled={loading}>重试</button></div>}
        {items.length === 0 ? (
          <div className={styles.empty} role="status">
            <span className={styles.emptyIcon}><IconHistory className={loading ? styles.spinning : undefined} /></span>
            <span><b>{loading ? '正在读取运行记录' : error ? '暂时无法读取历史' : '还没有运行记录'}</b>
              <small>{loading ? '稍等片刻，历史记录即将呈现' : error ? '请稍后重试，已有运行结果不会受影响' : '工作流运行后，记录会显示在这里'}</small>
            </span>
          </div>
        ) : (
          <ol className={styles.list} aria-label="运行记录列表">
            {items.map((item) => (
              <li key={item.id}>
                <button className={`${styles.card} ${item.current ? styles.current : ''}`} onClick={() => onView(item.index)}
                  aria-label={item.label} aria-current={item.current ? 'true' : undefined} aria-busy={openingId === item.id}
                  disabled={running || !!openingId} title={running ? '工作流运行中，结束后可查看历史' : item.fullTime}>
                  <span className={styles.cardHead}>
                    <time className={styles.dateTime} dateTime={item.dateTime}><b>{item.time}</b><span>{item.date}</span></time>
                    <span className={`${styles.status} ${styles[item.tone]}`}><i aria-hidden="true" />{item.statusText}</span>
                  </span>
                  <span className={styles.cardFoot}>
                    <span className={styles.tasks}><IconLog />{item.nodeCount} 个任务</span>
                    {item.current && <span className={styles.currentLabel}>当前查看</span>}
                    <span className={styles.view}>{openingId === item.id ? '载入中…' : '查看日志'}<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg></span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  )
}
