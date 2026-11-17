import type { ApiWfListItem } from '../../../api/workflow'
import type { Theme } from '../../../hooks/useTheme'
import { useCanvasStart } from '../logic/useCanvasStart'
import CanvasMenu from './CanvasMenu'
import CanvasThemeToggle from './CanvasThemeToggle'
import styles from '../styles/canvasStart.module.css'

interface Props {
  used: boolean
  workflows: ApiWfListItem[]
  canManage: boolean
  busy: boolean
  error: string
  theme: Theme
  onToggleTheme: () => void
  onCreate: (name: string) => void
  onSelect: (id: string) => void
  onTrash: (item: ApiWfListItem) => void
  onList: (items: ApiWfListItem[]) => void
  onRestored: (item: ApiWfListItem) => void
  onRetry: () => void
}

function CanvasIcon() { return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /><path d="M10 6h5a3 3 0 0 1 3 3v5M6 10v5a3 3 0 0 0 3 3h5" /></svg> }

// 没有示例画布时的开始页：居中卡片里新建画布、打开最近画布；全部画布与回收站在卡片底部的“我的画布”菜单。
// 不显示页头和右上角常驻按钮；余额可在智能助手的账户菜单中查看。
export default function CanvasStart(props: Props) {
  const ui = useCanvasStart({ used: props.used, workflows: props.workflows, busy: props.busy, onCreate: props.onCreate })
  return <section className={styles.page} aria-label="开始创作">
    <div className={styles.card}>
      <span className={styles.mark}><CanvasIcon /></span>
      <h1>{ui.title}</h1>
      <p className={styles.lead}>{ui.description}</p>
      {props.error && <div className={styles.error} role="alert"><span>{props.error}</span><button type="button" onClick={props.onRetry}>重新加载</button></div>}
      {props.canManage && <form className={styles.create} onSubmit={ui.submit}>
        <input aria-label="画布名称" value={ui.name} onChange={event => ui.setName(event.target.value)} placeholder="画布名称（可留空）" maxLength={80} disabled={props.busy} />
        <button type="submit" className={styles.primary} disabled={props.busy}>{props.busy ? '正在新建…' : '＋ 新建画布'}</button>
      </form>}
      {ui.recent.length > 0 && <section className={styles.recent} aria-label="我的画布">
        <h2>我的画布<small>{props.workflows.length}</small></h2>
        <ul>{ui.recent.map(item => <li key={item.id}><button type="button" onClick={() => props.onSelect(item.id)} disabled={props.busy} title={item.name}>
          <span className={styles.thumb}><CanvasIcon /></span>
          <span className={styles.itemText}><b>{item.name || '未命名画布'}</b><small>{item.nodeCount} 个任务</small></span>
        </button></li>)}</ul>
        {ui.more > 0 && <p className={styles.more}>还有 {ui.more} 张画布，可在下方“我的画布”中查看。</p>}
      </section>}
      <div className={styles.footer}>
        <CanvasMenu currentId="" items={props.workflows} canManage={props.canManage} busy={props.busy} onSelect={props.onSelect} onCreate={props.onCreate} onTrash={props.onTrash} onList={props.onList} onRestored={props.onRestored} />
        <CanvasThemeToggle theme={props.theme} onToggleTheme={props.onToggleTheme} />
      </div>
    </div>
    <ul className={styles.tips}>
      <li><kbd>Ctrl / ⌘ + K</kbd>进入画布后打开操作窗口</li>
      <li><kbd>Ctrl / ⌘ + J</kbd>智能助手</li>
      <li><a href="#/docs?topic=workflow" target="_blank" rel="noopener noreferrer">查看使用文档</a></li>
    </ul>
  </section>
}
