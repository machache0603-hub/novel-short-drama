import ConfirmDialog from '../../../components/ConfirmDialog'
import DataTable from '../../../components/DataTable'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import PageHeader from '../../../components/PageHeader'
import Pagination from '../../../components/Pagination'
import SearchField from '../../../components/SearchField'
import SectionCard from '../../../components/SectionCard'
import StatusPill from '../../../components/StatusPill'
import Toolbar from '../../../components/Toolbar'
import ui from '../../../styles/ui.module.css'
import { adminMoney, codeStateKey } from '../../../utils/money'
import { codeStatusLabel, codeStatusOptions, shortTime } from './logic/codeView'
import { useWallet } from './logic/useWallet'
import { stateTone } from './logic/walletView'
import styles from './styles/wallet.module.css'

export default function WalletPage() {
  const view = useWallet()
  return (
    <section>
      <PageHeader
        eyebrow="用户与运营"
        title="余额与兑换码"
        description="创建、筛选、导出和停用余额兑换码。单个用户的充值与调整请在「用户管理」每行的「余额 / 充值」中操作。"
        actions={<button type="button" className={ui.btn} disabled={view.busy} onClick={view.reload}><Icon name="refresh" size={15} />刷新</button>}
      />
      {view.error && <ErrorBanner message={view.error} />}
      {view.message && <p className={`${ui.success} ${styles.note}`} role="status">{view.message}</p>}

      <div className={styles.top}>
        <SectionCard title="创建兑换码" description="兑换码仅可使用一次，完整码只在创建成功时显示。请及时下载保存。">
          <div className={ui.fieldGrid}>
            <label className={ui.field}>面额（元）<input aria-label="兑换码面额" inputMode="decimal" value={view.amount} disabled={!view.canCreate} onChange={e => view.setAmount(e.target.value)} /></label>
            <label className={ui.field}>数量（1–100）<input aria-label="兑换码数量" type="number" min="1" max="100" value={view.count} disabled={!view.canCreate} onChange={e => view.setCount(e.target.value)} /></label>
            <label className={ui.field}>批次备注<input value={view.label} disabled={!view.canCreate} onChange={e => view.setLabel(e.target.value)} /></label>
            <label className={ui.field}>有效期（留空永久）<input type="datetime-local" value={view.expiry} disabled={!view.canCreate} onChange={e => view.setExpiry(e.target.value)} /></label>
          </div>
          <div className={ui.actions}>
            <button type="button" className={`${ui.btn} ${ui.primary}`} disabled={view.busy || !view.amount || !view.canCreate} onClick={view.create}><Icon name="plus" size={15} />创建兑换码</button>
          </div>
          {view.created.length > 0 && (
            <div className={styles.created} aria-label="本批新建兑换码">
              <div className={styles.createdHead}>
                <b>本批新建 {view.created.length} 个</b>
                <button type="button" className={`${ui.btn} ${ui.sm}`} onClick={view.download}><Icon name="download" size={14} />下载本批兑换码</button>
              </div>
              <ul>{view.created.map(c => <li key={c.id}><code>{c.code || `****${c.last4}`}</code><span>{adminMoney(c.amount)}</span></li>)}</ul>
            </div>
          )}
        </SectionCard>

        <SectionCard title="概况" description="按当前全部兑换码统计。">
          <dl className={styles.stats}>
            <div><dt>兑换码总数</dt><dd>{view.totals.total}</dd></div>
            <div><dt>未使用</dt><dd>{view.totals.unused}<small>合计 {adminMoney(view.totals.unusedAmount)}</small></dd></div>
            <div><dt>已兑换</dt><dd>{view.totals.redeemed}</dd></div>
            <div><dt>已停用 / 过期</dt><dd>{view.totals.inactive}</dd></div>
          </dl>
          {view.batches.length > 0 && <>
            <h3 className={styles.subhead}>最近批次</h3>
            <ul className={styles.batches}>
              {view.batches.map(batch => (
                <li key={batch.key}>
                  <button type="button" onClick={() => view.filterBatch(batch.label)} title="在列表中筛选此批次">
                    <span className={styles.batchName}>{batch.label || '未填写备注'}<small>{shortTime(batch.createdAt)} · {batch.amounts.map(adminMoney).join(' / ')}</small></span>
                    <span className={styles.batchCounts}><b>{batch.unused}</b>/{batch.total} 未使用</span>
                  </button>
                </li>
              ))}
            </ul>
          </>}
        </SectionCard>
      </div>

      <SectionCard title={<>兑换码列表<span className={styles.count}>{view.filtered.length}</span></>} flush>
        <div className={styles.toolbar}>
          <Toolbar end={<button type="button" className={ui.btn} disabled={!view.filtered.length} onClick={view.exportList}><Icon name="download" size={15} />导出当前列表</button>}>
            <SearchField label="搜索兑换码" value={view.filters.query} onChange={value => view.changeFilter('query', value)} placeholder="批次备注、尾号或兑换用户 ID" />
            <label>状态<select aria-label="兑换码状态" value={view.filters.status} onChange={e => view.changeFilter('status', e.target.value)}>{codeStatusOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          </Toolbar>
        </div>
        <DataTable
          label="兑换码列表（可横向滚动）"
          busy={view.busy}
          state={view.rows.length === 0 && (
            view.loading ? <EmptyState kind="loading" title="正在读取兑换码…" />
              : view.loadError ? <EmptyState kind="error" title="兑换码暂时无法读取" description={view.loadError} action={<button type="button" className={ui.btn} onClick={view.reload}>重试</button>} />
                : view.codes.length ? <EmptyState kind="search" title="没有符合筛选条件的兑换码" action={<button type="button" className={ui.btn} onClick={view.clearFilters}>清除筛选</button>} />
                  : <EmptyState title="还没有兑换码" description="在上方填写面额与数量即可创建第一批兑换码。" />
          )}
          footer={<Pagination page={view.page} totalPages={view.totalPages} onChange={view.setPage} label="兑换码列表分页" summary={`共 ${view.filtered.length} 个 · 每页 ${view.pageSize} 个 · 导出只包含尾号`} />}
        >
          <table>
            <thead><tr><th>尾号</th><th data-align="end">面额</th><th>状态</th><th>批次备注</th><th>创建时间</th><th>有效期</th><th>兑换信息</th><th data-sticky="end">操作</th></tr></thead>
            <tbody>
              {view.rows.map(code => (
                <tr key={code.id}>
                  <td className={ui.mono}>****{code.last4}</td>
                  <td data-align="end" className={ui.num}>{adminMoney(code.amount)}</td>
                  <td><StatusPill tone={stateTone(codeStateKey(code))}>{codeStatusLabel[codeStateKey(code)]}</StatusPill></td>
                  <td>{code.label || '—'}</td>
                  <td data-nowrap>{shortTime(code.createdAt)}</td>
                  <td data-nowrap>{code.expiresAt ? shortTime(code.expiresAt) : '长期有效'}</td>
                  <td>{code.usedBy ? <>用户 #{code.usedBy}<small>{shortTime(code.usedAt)}</small></> : '—'}</td>
                  <td data-sticky="end">
                    <button type="button" className={`${ui.btn} ${ui.sm} ${ui.danger}`} disabled={view.busy || code.disabled || !!code.usedBy || !view.canDisable} aria-label={`停用尾号 ${code.last4} 的兑换码`} onClick={() => view.askDisable(code)}>停用</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTable>
      </SectionCard>

      {view.disableTarget && <ConfirmDialog title="停用兑换码" body={view.disableBody} confirmText="停用" danger busy={view.busy} onCancel={view.cancelDisable} onConfirm={view.confirmDisable} />}
    </section>
  )
}
