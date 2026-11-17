import type { AgentThread } from '../../../api/agent'
import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import { PopoverMenu, PopoverTrigger } from './AgentPopover'
import styles from '../styles/agent.module.css'

// 已保存的对话列表：浮动窗口左侧常驻，停靠和手机上在标题下拉里显示。
// 顶部搜索标题和内容；无搜索时分“当前画布 / 其他画布”，按最后使用时间排序；
// 每行悬停出现“⋯”菜单：重命名（也可双击标题）与删除（两步确认）；底部显示数量与保留上限。
function Row({ ui, thread, showCanvas }: { ui: AgentSession; thread: AgentThread; showCanvas: boolean }) {
  const title = thread.title || '未命名对话'
  if (ui.renaming?.id === thread.id) return <div className={styles.historyRow} data-current={thread.id === ui.thread?.id}>
    <input className={styles.renameInput} value={ui.renaming.title} maxLength={60} onChange={event => ui.setRenameTitle(event.target.value)} onKeyDown={ui.renameKey} onBlur={() => void ui.commitRename()} aria-label="对话名称" autoFocus />
  </div>
  if (ui.confirmDelete === thread.id) return <div className={styles.historyRow} data-confirm="true" role="group" aria-label={`确认删除对话 ${title}`}>
    <span className={styles.confirmText}>删除这个对话？</span>
    <button type="button" className={styles.confirmDanger} onClick={() => void ui.removeThread(thread.id)}>删除</button>
    <button type="button" className={styles.confirmCancel} onClick={ui.cancelDelete} autoFocus>取消</button>
  </div>
  return <div className={styles.historyRow} data-current={thread.id === ui.thread?.id}>
    <button type="button" className={styles.historyItem} onClick={() => void ui.openThread(thread.id)} onDoubleClick={() => ui.startRename(thread)} disabled={ui.busy} title={`${title}（双击改名）`}>
      <AgentIcon name="chat" />
      <span className={styles.historyText}>
        <span>{title}</span>
        {showCanvas && <small>{ui.canvasLabel(thread)}</small>}
        {thread.match && <small className={styles.historyMatch}>{thread.match}</small>}
      </span>
    </button>
    <PopoverTrigger name="row" className={styles.historyMore} label={`更多操作 ${title}`} title="更多操作" expanded={ui.rowPop.open && ui.rowMenuId === thread.id} onClick={event => ui.openRowMenu(thread.id, event.currentTarget)}><AgentIcon name="more" /></PopoverTrigger>
    {ui.rowPop.open && ui.rowMenuId === thread.id && <PopoverMenu name="row" setEl={ui.rowPop.setMenu} className={styles.rowMenu} label={`对话 ${title}`} onKey={ui.rowPop.menuKey}>
      <button type="button" role="menuitem" aria-label={`重命名对话 ${title}`} onClick={() => ui.rowAction(() => ui.startRename(thread))} disabled={ui.busy && thread.id === ui.thread?.id}><AgentIcon name="pencil" />重命名</button>
      <button type="button" role="menuitem" aria-label={`删除对话 ${title}`} data-danger="true" onClick={() => ui.rowAction(() => ui.askDelete(thread.id))} disabled={ui.busy}><AgentIcon name="trash" />删除</button>
    </PopoverMenu>}
  </div>
}

export default function AgentThreads({ ui }: { ui: AgentSession }) {
  const view = ui.threadView
  return <div className={styles.historyBody}>
    <label className={styles.threadSearch}>
      <AgentIcon name="search" />
      <input type="search" value={ui.threadQuery} onChange={event => ui.changeThreadQuery(event.target.value)} onKeyDown={ui.searchKey} placeholder="搜索标题和内容" aria-label="搜索对话" maxLength={100} />
    </label>
    {!view.loaded ? <p className={styles.historyEmpty}>正在读取对话…</p>
      : view.results ? <div className={styles.historyList}>
        {view.results.map(thread => <Row key={thread.id} ui={ui} thread={thread} showCanvas={thread.canvasId !== view.currentCanvas} />)}
        {!view.results.length && <p className={styles.historyEmpty}>{view.searching ? '正在搜索内容…' : '没有找到相关对话'}</p>}
        {view.searching && view.results.length > 0 && <p className={styles.historyHint}>正在搜索内容…</p>}
      </div>
      : !view.count ? <p className={styles.historyEmpty}>还没有保存的对话</p>
      : <div className={styles.historyList}>
        {view.current.length > 0 && <small className={styles.groupLabel}>当前画布</small>}
        {view.current.map(thread => <Row key={thread.id} ui={ui} thread={thread} showCanvas={false} />)}
        {view.other.length > 0 && <small className={styles.groupLabel}>其他画布</small>}
        {view.other.map(thread => <Row key={thread.id} ui={ui} thread={thread} showCanvas />)}
      </div>}
    {view.loaded && view.count > 0 && <p className={styles.historyFoot} data-warn={view.nearLimit}>共 {view.count} 个对话，最多保留 {view.limit} 个{view.nearLimit && '；新建时会自动清理最久未使用的对话'}</p>}
  </div>
}
