import UsageDetail from './components/UsageDetail'
import UsageProgress from './components/UsageProgress'
import { usageHistoryLabel } from './logic/canvasUsage'
import { useUsageRecords } from './logic/useUsageRecords'
import { money, usageCost, usageDuration, usageKindLabel, usageKinds, usageModelLabel, usageStatusLabel, usageStatuses, usageTime } from './logic/format'
import styles from './styles/usageRecords.module.css'

export default function UsageRecordsPage() {
  const view = useUsageRecords()
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div><small>USAGE RECORDS</small><h1>使用记录</h1><p>查看所有用户的 AI 请求与画布保存校验，追踪执行过程与失败原因。</p></div>
        <div className={styles.actions}><label><input type="checkbox" checked={view.automatic} onChange={view.toggleAutomatic} />自动刷新</label><button onClick={view.refresh} disabled={view.busy}>{view.busy ? '读取中…' : '刷新记录'}</button></div>
      </header>
      <form className={styles.filters} onSubmit={view.search}>
        <label className={styles.search}>搜索记录<input placeholder="用户昵称、模型、请求编号或失败原因" aria-label="搜索使用记录" maxLength={200} value={view.filters.query} onChange={event => view.changeFilter('query', event.target.value)} /></label>
        <label>用户 ID<input type="number" min="1" step="1" placeholder="全部用户" value={view.filters.userId} onChange={event => view.changeFilter('userId', event.target.value)} /></label>
        <label>请求类型<select value={view.filters.kind} onChange={event => view.changeFilter('kind', event.target.value)}>{usageKinds.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <label>请求状态<select value={view.filters.status} onChange={event => view.changeFilter('status', event.target.value)}>{usageStatuses.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <label>开始日期<input type="date" value={view.filters.from} onChange={event => view.changeFilter('from', event.target.value)} /></label>
        <label>结束日期<input type="date" value={view.filters.to} onChange={event => view.changeFilter('to', event.target.value)} /></label>
        <div className={styles.filterActions}><button type="submit" className={styles.primary}>查询</button><button type="button" onClick={view.reset}>重置</button></div>
      </form>
      {view.error && <p className={styles.error} role="alert">{view.error}</p>}
      <section className={styles.panel} aria-label="请求记录列表" aria-busy={view.busy}>
        <div className={styles.panelHeader}><h2>请求明细 <span>{view.data?.total ?? '—'}</span></h2><small>{view.updated ? `更新于 ${view.updated}` : '按提交时间倒序'}{view.automatic && ' · 每 10 秒刷新'}</small></div>
        <div className={styles.tableScroll}>
          <table><thead><tr><th>提交时间 / 用户</th><th>请求 / 模型</th><th>状态</th><th>费用回执</th><th>总耗时</th><th><span className={styles.srOnly}>操作</span></th></tr></thead>
            <tbody>{view.data?.list.map(record => <tr key={record.id}>
              <td><time>{usageTime(record.createdAt)}</time><small>{record.userName || '未命名用户'} · #{record.userId}</small></td>
              <td className={styles.modelCell}><strong title={record.title}>{record.title}</strong><small title={usageModelLabel(record)}>{usageKindLabel(record)} · {usageModelLabel(record)}</small>{record.historical && <span className={styles.history}>{usageHistoryLabel(record)}</span>}</td>
              <td><span className={styles.status} data-status={record.status}>{usageStatusLabel(record)}</span>{record.progress ? <UsageProgress record={record} checkedAt={view.checkedAt} /> : record.error && <small className={styles.reason} title={record.error}>{record.error}</small>}</td>
              <td className={styles.amount}><span className={styles.costText}>{usageCost(record)}</span>{record.usage?.refundedCost && <small>已退 {money(record.usage.refundedCost)}</small>}</td>
              <td>{usageDuration(record)}</td>
              <td><button className={styles.detailButton} aria-label={`查看 ${record.title} 的日志`} onClick={() => view.openDetail(record.id)}>查看日志 <span aria-hidden="true">↗</span></button></td>
            </tr>)}</tbody>
          </table>
        </div>
        {!view.data?.list.length && <div className={styles.empty} role="status">{view.busy ? '正在加载使用记录…' : view.error ? '记录读取失败，请刷新重试' : '没有符合条件的请求记录'}</div>}
        <footer className={styles.pagination}><span>第 {view.data?.page ?? 1} / {view.totalPages} 页 · 每页 20 条</span><div><button disabled={view.busy || !view.data || view.data.page <= 1} onClick={() => view.goPage((view.data?.page ?? 1) - 1)}>上一页</button><button disabled={view.busy || !view.data || view.data.page >= view.totalPages} onClick={() => view.goPage((view.data?.page ?? 1) + 1)}>下一页</button></div></footer>
      </section>
      <p className={styles.footnote}>覆盖文本、图片、视频、AI 辅助请求及画布保存校验。新请求独立保存执行日志；历史导入仅显示已有数据。金额为费用回执，实际收支以钱包流水为准。</p>
      {view.selected && <UsageDetail record={view.detail} busy={view.detailBusy} error={view.detailError} copied={view.copied} checkedAt={view.checkedAt} setDialogEl={view.setDialogEl} onClose={view.closeDetail} onRefresh={view.refreshDetail} onCopy={view.copyID} actionBusy={view.actionBusy} refundConfirm={view.refundConfirm} onRetryDelivery={view.retryDelivery} onRefundDelivery={view.refundDelivery} onCancelRefund={view.cancelRefund} />}
    </div>
  )
}
