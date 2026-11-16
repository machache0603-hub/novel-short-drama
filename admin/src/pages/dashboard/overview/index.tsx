import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import PageHeader from '../../../components/PageHeader'
import Toast from '../../../components/Toast'
import { avatarChar, formatRecentTime } from '../../../utils/format'
import { maskAccount } from '../../../utils/mask'
import ui from '../../../styles/ui.module.css'
import type { useOpsSnapshot } from '../logic/useOpsSnapshot'
import OpsCards from './components/OpsCards'
import SparkLine from './components/SparkLine'
import TrendChart from './components/TrendChart'
import { useOverview } from './logic/useOverview'
import styles from './styles/overview.module.css'

interface Props {
  ops: ReturnType<typeof useOpsSnapshot>
}

export default function OverviewPage({ ops }: Props) {
  const view = useOverview(ops)
  return (
    <section>
      <PageHeader
        eyebrow="概览"
        title="数据概览"
        description="用户规模、今日请求、渠道与服务器状态一览；运营状态每分钟自动更新。"
        actions={<button type="button" className={`${ui.btn} ${ui.primary}`} disabled={view.refreshing || view.loading} onClick={view.refresh}><Icon name="refresh" size={15} />{view.refreshing ? '刷新中…' : '刷新数据'}</button>}
      />
      {view.error && <ErrorBanner message={`${view.error}；已显示的数据可能不是最新状态。`} onRetry={view.refresh} retrying={view.refreshing} />}
      <div className={view.refreshing ? ui.dimmed : undefined}>
        <div className={styles.kpis}>
          <article className={`${styles.kpi} ${styles.primary}`}>
            <small>注册用户</small>
            <div className={styles.val}>{view.stats?.users.total ?? '—'}</div>
            <span className={styles.delta}>{view.newInTrend > 0 ? `+${view.newInTrend} · 近 14 日` : '近 14 日无新增'}</span>
            <div className={styles.spark}><SparkLine points={view.trend} /></div>
          </article>
          <article className={styles.kpi}>
            <small>活跃账号</small>
            <div className={styles.val}>{view.stats?.users.active ?? '—'}</div>
            <span className={styles.flat}>占比 {view.activeRate}</span>
          </article>
          <article className={styles.kpi}>
            <small>停用账号</small>
            <div className={styles.val}>{view.stats?.users.disabled ?? '—'}</div>
            <span className={styles.flat}>已停用的账号</span>
          </article>
          <article className={styles.kpi}>
            <small>管理员</small>
            <div className={styles.val}>{view.stats?.users.admins ?? '—'}</div>
            <span className={styles.flat}>拥有后台权限的账号</span>
          </article>
        </div>

        <OpsCards cards={view.ops} show={view.show} loading={view.opsLoading} />

        <div className={styles.grid}>
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <h2>近 14 日新增注册</h2>
              <small>按注册渠道</small>
            </div>
            <div className={styles.legend}>
              <span><i className={styles.emailKey} />邮箱</span>
              <span><i className={styles.phoneKey} />手机号</span>
            </div>
            <TrendChart points={view.trend} />
          </div>
          <div className={styles.side}>
            <div className={styles.panel}>
              <div className={styles.panelHead}>
                <h2>最近注册</h2>
                <small>最新 {view.recent.length} 位</small>
              </div>
              <ul className={styles.recent}>
                {view.recent.map(item => (
                  <li key={item.id}>
                    <i aria-hidden="true">{avatarChar(item.nickname)}</i>
                    <b>{item.nickname}</b>
                    <span className={styles.acc}>{maskAccount(item)}</span>
                    <time>{formatRecentTime(item.createdAt)}</time>
                  </li>
                ))}
                {!view.loading && view.recent.length === 0 && <li className={styles.recentEmpty}>还没有注册用户</li>}
                {view.loading && view.recent.length === 0 && <li className={styles.recentEmpty}>正在读取…</li>}
              </ul>
            </div>
            <div className={`${styles.panel} ${styles.insight}`}>
              <div className={styles.panelHead}><h2>今日建议</h2></div>
              <p>{view.insight}</p>
              {view.show.users && <a className={styles.enter} href="#/users">进入用户管理 <Icon name="chevronRight" size={14} /></a>}
            </div>
          </div>
        </div>
      </div>
      <Toast message={view.toast} />
    </section>
  )
}
