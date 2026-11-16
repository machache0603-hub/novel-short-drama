import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import NotIntegrated from '../../../components/NotIntegrated'
import PageHeader from '../../../components/PageHeader'
import SectionCard from '../../../components/SectionCard'
import ui from '../../../styles/ui.module.css'
import { adminMoney } from '../../../utils/money'
import FinanceChart from './components/FinanceChart'
import { kindName } from './logic/financeView'
import { financeRanges, useFinance } from './logic/useFinance'
import styles from './styles/finance.module.css'

export default function FinancePage() {
  const view = useFinance()
  return (
    <section className={styles.page}>
      <PageHeader
        eyebrow="概览"
        title="收入与消费"
        description="充值、兑换、生成消费与退款的趋势，以及按模型、按用户的消费排行。金额以钱包流水为准。"
        actions={<>
          <div className={styles.ranges} role="group" aria-label="统计范围">
            {financeRanges.map(range => <button key={range.days} type="button" aria-pressed={view.days === range.days} disabled={view.loading} onClick={() => view.selectRange(range.days)}>{range.label}</button>)}
          </div>
          {view.canExport ? <a className={ui.btn} href={view.exportHref} download><Icon name="download" size={15} />导出明细</a> : <button type="button" className={ui.btn} disabled><Icon name="download" size={15} />导出明细</button>}
          <button type="button" className={ui.btn} disabled={view.loading} onClick={view.reload}><Icon name="refresh" size={15} />刷新</button>
        </>}
      />
      {view.notIntegrated ? (
        <NotIntegrated feature="收入与消费" onRetry={view.reload} endpoints={['GET /api/admin/finance/summary?days=7|30|90', 'GET /api/admin/finance/export?days=7|30|90（CSV）']} />
      ) : view.error ? (
        <ErrorBanner message={view.error} onRetry={view.reload} retrying={view.loading} />
      ) : !view.data ? (
        <EmptyState kind="loading" title="正在统计收支…" />
      ) : <>
        <div className={styles.kpis}>
          {view.kpis.map(kpi => (
            <article key={kpi.key} className={styles.kpi}>
              <small>{kpi.label}</small>
              <strong>{kpi.value}</strong>
              <span>{kpi.note}</span>
              {kpi.delta && <em>{kpi.delta}</em>}
            </article>
          ))}
        </div>
        <SectionCard title="每日收支" description={`${view.data.from} 至 ${view.data.to} · 北京时间按日汇总`}>
          {view.data.trend.length ? <FinanceChart trend={view.data.trend} /> : <EmptyState title="所选范围内没有收支记录" compact />}
        </SectionCard>
        <div className={styles.split}>
          <SectionCard title="按模型消费" description="同一模型跨服务商合并统计。">
            {view.data.byModel.length === 0 ? <EmptyState title="暂无模型消费" compact /> : <ol className={styles.rank}>
              {view.data.byModel.map((item, index) => <li key={item.model}><span className={styles.index} aria-hidden="true">{index + 1}</span><span className={styles.rankName}><b>{item.model}</b><small>{kindName(item.kind)} · {item.count} 次</small></span><strong>{adminMoney(item.amount)}</strong></li>)}
            </ol>}
          </SectionCard>
          <SectionCard title="用户消费排行" description="点击用户查看其使用记录。">
            {view.data.topUsers.length === 0 ? <EmptyState title="暂无用户消费" compact /> : <ol className={styles.rank}>
              {view.data.topUsers.map((item, index) => <li key={item.userId}><span className={styles.index} aria-hidden="true">{index + 1}</span><a className={styles.rankName} href={`#/usage-records?userId=${item.userId}`}><b>{item.nickname || `用户 #${item.userId}`}</b><small>#{item.userId} · {item.count} 次</small></a><strong>{adminMoney(item.amount)}</strong></li>)}
            </ol>}
          </SectionCard>
        </div>
      </>}
    </section>
  )
}
