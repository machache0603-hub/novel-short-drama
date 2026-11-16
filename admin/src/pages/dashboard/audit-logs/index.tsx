import { auditCategories } from '../../../api/auditLogs'
import DataTable from '../../../components/DataTable'
import Drawer from '../../../components/Drawer'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import NotIntegrated from '../../../components/NotIntegrated'
import PageHeader from '../../../components/PageHeader'
import Pagination from '../../../components/Pagination'
import SectionCard from '../../../components/SectionCard'
import StatusPill from '../../../components/StatusPill'
import Toolbar from '../../../components/Toolbar'
import ui from '../../../styles/ui.module.css'
import { auditTime, categoryLabel, snapshotText } from './logic/auditView'
import { useAuditLogs } from './logic/useAuditLogs'
import styles from './styles/auditLogs.module.css'

export default function AuditLogsPage() {
  const view = useAuditLogs()
  return (
    <section className={styles.page}>
      <PageHeader
        eyebrow="系统"
        title="操作审计"
        description="管理员在后台的每一次写操作：谁、何时、对什么对象做了什么，以及变更前后的内容。日志只读，不可修改或删除。"
        actions={<>
          {view.canExport ? <a className={ui.btn} href={view.exportHref} download><Icon name="download" size={15} />导出 CSV</a> : <button type="button" className={ui.btn} disabled><Icon name="download" size={15} />导出 CSV</button>}
          <button type="button" className={ui.btn} disabled={view.loading} onClick={view.reload}><Icon name="refresh" size={15} />刷新</button>
        </>}
      />
      {view.notIntegrated ? (
        <NotIntegrated feature="操作审计" onRetry={view.reload} endpoints={['GET /api/admin/audit-logs?page&pageSize&q&adminId&category&result&from&to', 'GET /api/admin/audit-logs/{id}', 'GET /api/admin/audit-logs/export?…（CSV）']} />
      ) : <>
        <SectionCard>
          <Toolbar onSubmit={view.search} label="筛选审计日志" end={<><button type="submit" className={`${ui.btn} ${ui.primary}`}>查询</button><button type="button" className={ui.btn} onClick={view.reset}>重置</button></>}>
            <label className={styles.search}>搜索<input placeholder="对象名称、摘要或请求编号" aria-label="搜索审计日志" maxLength={200} value={view.filters.query} onChange={e => view.changeFilter('query', e.target.value)} /></label>
            <label className={styles.short}>管理员 ID<input type="number" min="1" placeholder="全部" value={view.filters.adminId} onChange={e => view.changeFilter('adminId', e.target.value)} /></label>
            <label>操作类型<select value={view.filters.category} onChange={e => view.changeFilter('category', e.target.value)}>{auditCategories.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            <label>结果<select value={view.filters.result} onChange={e => view.changeFilter('result', e.target.value)}><option value="">全部结果</option><option value="success">成功</option><option value="failure">失败</option></select></label>
            <label>开始日期<input type="date" value={view.filters.from} onChange={e => view.changeFilter('from', e.target.value)} /></label>
            <label>结束日期<input type="date" value={view.filters.to} onChange={e => view.changeFilter('to', e.target.value)} /></label>
          </Toolbar>
        </SectionCard>
        {view.error && <ErrorBanner message={view.error} onRetry={view.reload} retrying={view.loading} />}
        <SectionCard title={<>审计记录<span className={styles.count}>{view.data?.total ?? '—'}</span></>} flush busy={view.loading}>
          <DataTable
            label="审计记录（可横向滚动）"
            busy={view.loading}
            state={!view.data?.list.length && (view.loading ? <EmptyState kind="loading" title="正在读取审计日志…" />
              : view.error ? <EmptyState kind="error" title="审计日志暂时无法读取" action={<button type="button" className={ui.btn} onClick={view.reload}>重试</button>} />
                : <EmptyState kind="search" title={view.filtered ? '没有符合条件的审计记录' : '暂无审计记录'} action={view.filtered && <button type="button" className={ui.btn} onClick={view.reset}>重置筛选</button>} />)}
            footer={<Pagination page={view.data?.page ?? 1} totalPages={view.totalPages} onChange={view.goPage} busy={view.loading} label="审计记录分页" summary={`共 ${view.data?.total ?? 0} 条 · 每页 20 条`} />}
          >
            <table>
              <thead><tr><th>时间</th><th>管理员</th><th>操作</th><th>对象</th><th>摘要</th><th>结果</th><th>来源 IP</th><th data-sticky="end"><span className={ui.srOnly}>操作</span></th></tr></thead>
              <tbody>{view.data?.list.map(log => <tr key={log.id}>
                <td data-nowrap>{auditTime(log.createdAt)}</td>
                <td>{log.adminName}<small>#{log.adminId}</small></td>
                <td>{log.actionLabel || log.action}<small>{categoryLabel(log.category)}</small></td>
                <td>{log.targetLabel || log.targetId || '—'}<small>{log.targetType}{log.targetId ? ` · ${log.targetId}` : ''}</small></td>
                <td className={styles.summary} title={log.summary}>{log.summary}</td>
                <td><StatusPill tone={log.result === 'success' ? 'success' : 'danger'}>{log.result === 'success' ? '成功' : '失败'}</StatusPill></td>
                <td className={ui.mono}>{log.ip || '—'}</td>
                <td data-sticky="end"><button type="button" className={`${ui.btn} ${ui.sm}`} aria-label={`查看审计详情 ${log.actionLabel || log.action}`} onClick={() => view.openDetail(log)}>详情</button></td>
              </tr>)}</tbody>
            </table>
          </DataTable>
        </SectionCard>
      </>}
      {view.selected && (
        <Drawer title={view.selected.actionLabel || view.selected.action} titleId="audit-detail-title" eyebrow="审计详情" onDismiss={view.closeDetail} closeLabel="关闭审计详情" size="lg">
          <dl className={styles.facts}>
            <div><dt>时间</dt><dd>{auditTime(view.selected.createdAt)}</dd></div>
            <div><dt>管理员</dt><dd>{view.selected.adminName} · #{view.selected.adminId}</dd></div>
            <div><dt>对象</dt><dd>{view.selected.targetLabel || view.selected.targetId || '—'}（{view.selected.targetType}）</dd></div>
            <div><dt>来源 IP</dt><dd>{view.selected.ip || '—'}</dd></div>
            {view.selected.requestId && <div><dt>请求编号</dt><dd className={ui.mono}>{view.selected.requestId}</dd></div>}
            <div><dt>结果</dt><dd>{view.selected.result === 'success' ? '成功' : '失败'}</dd></div>
          </dl>
          <p className={ui.notice}>{view.selected.summary}</p>
          {view.detailError && <p className={ui.error} role="alert">{view.detailError}</p>}
          {!view.detail && !view.detailError && <p className={ui.muted} role="status">正在读取变更内容…</p>}
          {view.detail && <div className={styles.diff}>
            <section><h3>变更前</h3><pre>{snapshotText(view.detail.before)}</pre></section>
            <section><h3>变更后</h3><pre>{snapshotText(view.detail.after)}</pre></section>
          </div>}
        </Drawer>
      )}
    </section>
  )
}
