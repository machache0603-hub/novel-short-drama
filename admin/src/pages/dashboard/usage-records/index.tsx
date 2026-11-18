import DataTable from '../../../components/DataTable'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import PageHeader from '../../../components/PageHeader'
import Pagination from '../../../components/Pagination'
import SectionCard from '../../../components/SectionCard'
import SubTabs from '../../../components/SubTabs'
import { tabPanelProps } from '../../../components/SubTabs/logic/useSubTabs'
import Toolbar from '../../../components/Toolbar'
import ui from '../../../styles/ui.module.css'
import UsageDetail from './components/UsageDetail'
import UsageSummaryCards from './components/UsageSummaryCards'
import UsageTable from './components/UsageTable'
import { categoryTabs, textSources, videoChannels } from './logic/filters'
import { useUsageRecords } from './logic/useUsageRecords'
import { usageStatuses } from './logic/format'
import styles from './styles/usageRecords.module.css'

interface Props {
  // 地址中的初始筛选条件，例如概览页「今日失败请求」链接。
  query?: string
}

export default function UsageRecordsPage({ query = '' }: Props) {
  const view = useUsageRecords(query)
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="用户与运营"
        title="使用记录"
        description="按业务查看请求、模型用量、本站扣费和执行日志。"
        actions={<>
          <label className={ui.check}><input type="checkbox" checked={view.automatic} onChange={view.toggleAutomatic} />自动刷新</label>
          <button type="button" className={ui.btn} onClick={view.refresh} disabled={view.busy}><Icon name="refresh" size={15} />{view.busy ? '读取中…' : '刷新记录'}</button>
        </>}
      />
      <SubTabs label="使用记录分类" idPrefix="usage-category" tabs={categoryTabs} active={view.category} onSelect={view.selectCategory} />
      <div {...tabPanelProps('usage-category', view.category)} className={styles.content}>
      <UsageSummaryCards category={view.category} period={view.period} summary={view.summary} error={view.summaryError} onPeriod={view.selectPeriod} onRetry={view.refreshSummary} />
      <SectionCard>
        <Toolbar onSubmit={view.search} label="筛选使用记录" end={<><button type="submit" className={`${ui.btn} ${ui.primary}`}>查询</button><button type="button" className={ui.btn} onClick={view.reset}>重置</button></>}>
          <label className={styles.search}>搜索记录<input placeholder="用户昵称、模型、请求编号或失败原因" aria-label="搜索使用记录" maxLength={200} value={view.filters.query} onChange={event => view.changeFilter('query', event.target.value)} /></label>
          <label className={styles.short}>用户 ID<input type="number" min="1" step="1" placeholder="全部用户" value={view.filters.userId} onChange={event => view.changeFilter('userId', event.target.value)} /></label>
          {view.category !== 'system' && <label className={styles.modelFilter}>模型<input list="usage-record-models" maxLength={256} placeholder="全部模型" value={view.filters.model ?? ''} onChange={event => view.changeFilter('model', event.target.value)} />
            <datalist id="usage-record-models">{view.summary?.models.map(model => <option key={model} value={model} />)}</datalist>
          </label>}
          {view.category === 'text' && <label>来源<select value={view.filters.kind} onChange={event => view.changeFilter('kind', event.target.value)}>{textSources.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>}
          {view.category === 'video' && <label>执行渠道<select value={view.filters.channel ?? ''} onChange={event => view.changeFilter('channel', event.target.value)}>{videoChannels.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>}
          <label>请求状态<select value={view.filters.status} onChange={event => view.changeFilter('status', event.target.value)}>{usageStatuses.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
          <label>明细时间<select value={view.period} onChange={event => view.selectPeriod(event.target.value)}>
            <option value="">全部时间</option><option value="24h">近 24 小时</option><option value="30d">近 30 天</option><option value="custom">自定义日期</option>
          </select></label>
          {view.period === 'custom' && <>
            <label>开始日期<input type="date" value={view.filters.from} onChange={event => view.changeFilter('from', event.target.value)} /></label>
            <label>结束日期<input type="date" value={view.filters.to} onChange={event => view.changeFilter('to', event.target.value)} /></label>
          </>}
        </Toolbar>
      </SectionCard>
      {view.error && <ErrorBanner message={view.error} onRetry={view.refresh} retrying={view.busy} />}
      <SectionCard
        label="请求记录列表"
        busy={view.busy}
        title={<>请求明细<span className={styles.count}>{view.data?.total ?? '—'}</span></>}
        actions={<small className={styles.updated}>{view.updated ? `更新于 ${view.updated}` : '按提交时间倒序'}{view.automatic && ' · 每 10 秒刷新'}</small>}
        flush
      >
        <DataTable
          label="请求记录（可横向滚动）"
          state={!view.data?.list.length && (
            view.busy ? <EmptyState kind="loading" title="正在加载使用记录…" />
              : view.error ? <EmptyState kind="error" title="记录读取失败，请刷新重试" action={<button type="button" className={ui.btn} onClick={view.refresh}>重试</button>} />
                : <EmptyState kind="search" title="没有符合条件的请求记录" action={view.filtered && <button type="button" className={ui.btn} onClick={view.reset}>重置筛选</button>} />
          )}
          footer={<Pagination compact page={view.data?.page ?? 1} totalPages={view.totalPages} onChange={view.goPage} busy={view.busy || !view.data} label="使用记录分页" summary={`第 ${view.data?.page ?? 1} / ${view.totalPages} 页 · 每页 20 条`} />}
        >
          <UsageTable category={view.category} records={view.data?.list ?? []} checkedAt={view.checkedAt} onOpen={view.openDetail} />
        </DataTable>
      </SectionCard>
      <p className={styles.footnote}>— 表示缺少记录。净扣费采用记录保存的本站钱包回执，后续对账以钱包流水为准。</p>
      </div>
      {view.selected && <UsageDetail record={view.detail} busy={view.detailBusy} error={view.detailError} copied={view.copied} checkedAt={view.checkedAt} setDialogEl={view.setDialogEl} onClose={view.closeDetail} onRefresh={view.refreshDetail} onCopy={view.copyID} actionBusy={view.actionBusy} refundConfirm={view.refundConfirm} onRetryDelivery={view.retryDelivery} onRefundDelivery={view.refundDelivery} onCancelRefund={view.cancelRefund} />}
    </div>
  )
}
