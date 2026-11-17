import ConfirmDialog from '../../../../components/ConfirmDialog'
import Drawer from '../../../../components/Drawer'
import EmptyState from '../../../../components/EmptyState'
import ErrorBanner from '../../../../components/ErrorBanner'
import { usePermissions } from '../../../../hooks/usePermissions'
import ui from '../../../../styles/ui.module.css'
import { billingReviewReason, billingStatusLabel, microsText } from '../../../../utils/billing'
import { useBillingSettlements } from '../logic/useBillingSettlements'
import styles from '../styles/billing.module.css'

export default function BillingSettlements() {
  const view = useBillingSettlements()
  const { can } = usePermissions()
  return <div className={styles.page}>
    <div className={styles.filters}><label>结算状态<select value={view.status} onChange={e => view.setStatus(e.target.value)}><option value="">全部</option><option value="review">待核对</option><option value="rejected">未受理（未扣费）</option><option value="settled">已结算</option><option value="released">已释放预留</option><option value="refunded">已退款</option><option value="exempt">不由本站收费</option></select></label><label className={styles.search}>任务、调用或用户编号<input value={view.search} onChange={e => view.setSearch(e.target.value)} /></label><button type="button" className={ui.btn} onClick={view.applyFilters} disabled={view.busy || view.loading}>查询结算记录</button><button type="button" className={ui.btn} onClick={view.refresh} disabled={view.busy || view.loading}>刷新结算记录</button></div>
    <p className={ui.notice}>只核对原调用，不重新提交上游。未知回执、超授权费用和本地资金动作失败分别保留原因；没有可靠用量不能把预计金额当实际费用。</p>
    {view.error && !view.selected && <ErrorBanner message={view.error} />}
    {view.loading ? <EmptyState kind="loading" title="正在读取结算记录…" /> : !view.rows.length ? <EmptyState title="没有匹配的结算记录" /> : <div className={styles.rows}>{view.rows.map(row => <article key={`${row.userId}:${row.id}`} className={styles.row}><div><h2>{row.label}</h2><code>{row.id}</code><p>用户 #{row.userId} · {billingStatusLabel(row.settlement.status)}</p></div><div><strong>{row.settlement.status === 'rejected' ? '未扣费' : row.settlement.result ? microsText(row.settlement.result.totalMicros) : '实际费用未知'}</strong><p>{billingReviewReason(row.settlement.reviewReason)}</p><small>{row.pendingActions} 个未完成本地资金动作 · {row.createdAt}</small></div><button type="button" className={ui.btn} onClick={() => view.choose(row)}>查看结算明细</button></article>)}</div>}
    <div className={ui.actions} aria-label="结算记录分页"><span>共 {view.pagination.total} 条 · 第 {view.pagination.page} 页</span><button type="button" className={ui.btn} disabled={view.loading || view.busy || view.pagination.page <= 1} onClick={() => view.changePage(view.pagination.page - 1)}>上一页</button><button type="button" className={ui.btn} disabled={view.loading || view.busy || view.pagination.page * view.pagination.pageSize >= view.pagination.total} onClick={() => view.changePage(view.pagination.page + 1)}>下一页</button></div>
    {view.selected && <Drawer title={view.selected.label} titleId="billing-settlement-title" eyebrow="统一计价与钱包核对" description={view.selected.id} size="lg" busy={view.busy} onDismiss={view.close}>
      <div className={ui.form}><dl className={styles.facts}>{view.fields.map(field => <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>
        <details><summary>原始规范化用量事实（不含提示词）</summary><ul>{view.selected.settlement.facts?.map((fact, index) => <li key={`${fact.receiptId}:${fact.version}:${index}`}>{fact.metric}：{fact.quantity} · {fact.source} · {fact.kind} · v{fact.version} · {fact.final ? '最终用量' : '中间回执'}<code>{fact.receiptId}</code></li>)}</ul></details>
        {view.selected.settlement.status === 'review' && <><label className={ui.field}>核对原因<input value={view.reason} onChange={e => view.setReason(e.target.value)} maxLength={500} placeholder="填写原请求核对依据，勿填凭据或提示词" /></label><div className={ui.actions}><button type="button" className={ui.btn} disabled={view.busy || !view.reason.trim() || !view.selected.fingerprint || !can('wallet.reconcile')} onClick={() => view.setAction('retry')}>仅重试本地资金动作</button><button type="button" className={`${ui.btn} ${ui.danger}`} disabled={view.busy || !view.reason.trim() || !view.selected.fingerprint || !can('wallet.reconcile')} onClick={() => view.setAction('refund')}>结束核对并释放 / 退款</button></div></>}
        {view.error && <ErrorBanner message={view.error} />}<button type="button" className={ui.btn} disabled={view.busy} onClick={view.reloadSelected}>读取原账单最新状态</button>{view.message && <p role="status" className={ui.success}>{view.message}</p>}
      </div>
    </Drawer>}
    {view.action && <ConfirmDialog title={view.action === 'retry' ? '重试原资金动作' : '结束核对并释放或退款'} body={`${view.selected?.id}。${view.action === 'retry' ? '只重试已持久化的本地钱包动作，不调用上游。' : '未扣款时释放预留，已扣款时按原流水退款；不会重新生成。'} 原因：${view.reason}`} confirmText="确认核对动作" danger={view.action !== 'retry'} busy={view.busy} onCancel={() => view.setAction('')} onConfirm={view.review} />}
  </div>
}
