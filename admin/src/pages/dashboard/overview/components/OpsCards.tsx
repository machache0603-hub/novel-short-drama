import Icon from '../../../../components/Icon'
import type { OpsCards as Cards } from '../logic/opsCards'
import styles from '../styles/opsCards.module.css'

interface Props {
  cards: Cards
  show: { usage: boolean; pool: boolean; server: boolean; routes: boolean }
  loading: boolean
}

// 运营状态：今日请求、豆包账号池、服务器资源、模型分组健康；数据来自外壳每分钟一次的快照。
export default function OpsCards({ cards, show, loading }: Props) {
  if (!show.usage && !show.pool && !show.server && !show.routes) return null
  return (
    <section className={styles.ops} aria-label="运营状态">
      {show.usage && <article className={styles.card}>
        <header><h2><Icon name="usage" size={15} />今日请求</h2><a href={cards.usage?.totalHref ?? '#/usage-records'}>查看</a></header>
        {cards.usage ? <>
          <div className={styles.big}><strong>{cards.usage.total}</strong><span>成功率 {cards.usage.rate}</span></div>
          <a className={styles.line} data-tone={cards.usage.failed ? 'warning' : 'normal'} href={cards.usage.failedHref}>失败请求 <b>{cards.usage.failed}</b><Icon name="chevronRight" size={13} /></a>
        </> : <p className={styles.wait}>{cards.usageError || (loading ? '正在统计…' : '暂无数据')}</p>}
      </article>}

      {show.pool && <article className={styles.card}>
        <header><h2><Icon name="doubao" size={15} />豆包账号池</h2><a href="#/doubao-accounts">管理</a></header>
        {cards.pool ? <>
          <div className={styles.big}><strong>{cards.pool.usable}<small> / {cards.pool.total}</small></strong><span>{cards.pool.open ? '网站号池已开放' : '网站号池未开放'}</span></div>
          <dl className={styles.facts}>
            <div><dt>排队 / 处理中</dt><dd>{cards.pool.queued} / {cards.pool.active}</dd></div>
            <div><dt>需要处理</dt><dd data-tone={cards.pool.needsAction ? 'danger' : undefined}>{cards.pool.needsAction}</dd></div>
          </dl>
        </> : <p className={styles.wait}>{cards.poolError || (loading ? '正在读取…' : '暂无数据')}</p>}
      </article>}

      {show.server && <article className={styles.card}>
        <header><h2><Icon name="monitor" size={15} />服务器</h2><a href="#/system-monitor">详情</a></header>
        {cards.server ? <ul className={styles.meters}>
          {cards.server.meters.map(meter => (
            <li key={meter.label} data-tone={meter.tone}>
              <span>{meter.label}</span><b>{meter.value}</b>
              <progress max={100} value={meter.progress} aria-label={`${meter.label}使用率`} />
            </li>
          ))}
        </ul> : <p className={styles.wait}>{cards.monitorError || (loading ? '正在采集…' : '暂无数据')}</p>}
      </article>}

      {show.routes && <article className={styles.card}>
        <header><h2><Icon name="routes" size={15} />模型分组</h2><a href="#/model-routes">管理</a></header>
        {cards.routes ? <>
          <div className={styles.big}><strong>{cards.routes.enabled}<small> / {cards.routes.total}</small></strong><span>已启用分组</span></div>
          {cards.routes.unhealthy.length === 0
            ? <p className={styles.ok}><Icon name="check" size={14} />所有启用分组的服务商运行正常</p>
            : <ul className={styles.issues}>{cards.routes.unhealthy.slice(0, 3).map(group => <li key={group.id}><b>{group.name}</b><span>{group.blocked} / {group.members} 故障停用</span></li>)}</ul>}
        </> : <p className={styles.wait}>{cards.routesError || (loading ? '正在读取…' : '暂无数据')}</p>}
      </article>}
    </section>
  )
}
