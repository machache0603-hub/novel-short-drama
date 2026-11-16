import Icon from '../../../components/Icon'
import { useRowMenu } from '../../../components/RowMenu/logic/useRowMenu'
import type { OpsAlert } from '../logic/opsAlerts'
import { updatedLabel } from '../logic/alertView'
import styles from '../styles/alertBell.module.css'

interface Props {
  alerts: OpsAlert[]
  badge: number
  loading: boolean
  updatedAt: number
  onRefresh: () => void
}

export default function AlertBell({ alerts, badge, loading, updatedAt, onRefresh }: Props) {
  const { id, open, onToggle, setButtonEl, setMenuEl, hide } = useRowMenu()
  return <>
    <button ref={setButtonEl} type="button" className={styles.bell} popoverTarget={id} aria-expanded={open} aria-label={badge ? `告警与待办，${badge} 项需要处理` : '告警与待办'}>
      <Icon name="bell" size={17} />
      {badge > 0 && <span className={styles.badge} aria-hidden="true">{badge > 99 ? '99+' : badge}</span>}
    </button>
    <div ref={setMenuEl} id={id} popover="auto" onToggle={onToggle} className={styles.panel} role="region" aria-label="告警与待办">
      <header className={styles.head}>
        <div><b>告警与待办</b><small>{updatedLabel(updatedAt, loading)}</small></div>
        <button type="button" className={styles.refresh} onClick={onRefresh} disabled={loading}>
          <Icon name="refresh" size={14} />刷新
        </button>
      </header>
      {alerts.length === 0
        ? <p className={styles.empty}>{loading && !updatedAt ? '正在检查账号池、模型分组、服务器与今日请求…' : '一切正常：没有需要处理的事项。'}</p>
        : <ul className={styles.list}>
          {alerts.map(alert => (
            <li key={alert.id}>
              <a href={alert.href} className={styles.alert} data-tone={alert.tone} onClick={hide}>
                <span className={styles.dot} aria-hidden="true" />
                <span className={styles.text}><b>{alert.title}</b><small>{alert.detail}</small></span>
                <Icon name="chevronRight" size={14} className={styles.go} />
              </a>
            </li>
          ))}
        </ul>}
      <p className={styles.foot}>每分钟自动检查一次；来源：豆包账号池、模型分组、系统监控与今日使用记录。</p>
    </div>
  </>
}
