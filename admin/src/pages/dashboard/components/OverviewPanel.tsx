import type { DashboardController } from '../logic/useDashboard'
import { avatarChar, formatRecentTime } from '../logic/format'
import { maskAccount } from '../../../utils/mask'
import SparkLine from './SparkLine'
import TrendChart from './TrendChart'
import styles from '../styles/overviewPanel.module.css'

interface Props {
  dashboard: DashboardController
}

export default function OverviewPanel({ dashboard }: Props) {
  return (
    <section>
      <div className={styles.head}>
        <div>
          <small>OPERATION OVERVIEW</small>
          <h1>数据概览</h1>
          <p>实时掌握用户规模与账号状态。</p>
        </div>
        <button
          className={styles.refresh}
          disabled={dashboard.refreshing || dashboard.loading}
          onClick={dashboard.refresh}
        >
          {dashboard.refreshing ? '刷新中…' : '刷新数据'}
        </button>
      </div>
      <div className={dashboard.refreshing ? styles.dimmed : undefined}>
        <div className={styles.kpis}>
          <article className={`${styles.kpi} ${styles.primary}`}>
            <small>注册用户</small>
            <div className={styles.val}>{dashboard.stats?.users.total ?? '—'}</div>
            <span className={dashboard.newInTrend > 0 ? styles.up : styles.flat}>
              {dashboard.newInTrend > 0 ? `+${dashboard.newInTrend} · 近 14 日` : '近 14 日无新增'}
            </span>
            <div className={styles.spark}>
              <SparkLine points={dashboard.trend} />
            </div>
          </article>
          <article className={styles.kpi}>
            <small>活跃账号</small>
            <div className={styles.val}>{dashboard.stats?.users.active ?? '—'}</div>
            <span className={styles.flat}>占比 {dashboard.activeRate}</span>
          </article>
          <article className={styles.kpi}>
            <small>停用账号</small>
            <div className={styles.val}>{dashboard.stats?.users.disabled ?? '—'}</div>
            <span className={styles.flat}>已停用的账号</span>
          </article>
          <article className={styles.kpi}>
            <small>管理员</small>
            <div className={styles.val}>{dashboard.stats?.users.admins ?? '—'}</div>
            <span className={styles.flat}>拥有后台权限的账号</span>
          </article>
        </div>
        <div className={styles.grid}>
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <b>近 14 日新增注册</b>
              <small>按注册渠道</small>
            </div>
            <div className={styles.legend}>
              <span>
                <i className={styles.emailKey} />
                邮箱
              </span>
              <span>
                <i className={styles.phoneKey} />
                手机号
              </span>
            </div>
            <TrendChart points={dashboard.trend} />
          </div>
          <div className={styles.side}>
            <div className={styles.panel}>
              <div className={styles.panelHead}>
                <b>最近注册</b>
                <small>最新 {dashboard.recent.length} 位</small>
              </div>
              <ul className={styles.recent}>
                {dashboard.recent.map((item) => (
                  <li key={item.id}>
                    <i>{avatarChar(item.nickname)}</i>
                    <b>{item.nickname}</b>
                    <span className={styles.acc}>{maskAccount(item)}</span>
                    <time>{formatRecentTime(item.createdAt)}</time>
                  </li>
                ))}
                {!dashboard.loading && dashboard.recent.length === 0 && (
                  <li className={styles.recentEmpty}>还没有注册用户</li>
                )}
              </ul>
            </div>
            <div className={`${styles.panel} ${styles.insight}`}>
              <div className={styles.panelHead}>
                <b>今日建议</b>
              </div>
              <p>{dashboard.insight}</p>
              <button className={styles.enter} onClick={() => dashboard.setTab('users')}>
                进入用户管理 →
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
