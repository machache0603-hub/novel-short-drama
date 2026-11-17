import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import PageHeader from '../../../components/PageHeader'
import ui from '../../../styles/ui.module.css'
import { KIND_LABELS, SCOPE_LABELS, compatibilityNotice } from './logic/priceEditor'
import BillingPriceEditor from '../../../components/BillingPriceEditor'
import { useBillingPrices } from './logic/useBillingPrices'
import styles from './styles/billing.module.css'
import BillingSettlements from './components/BillingSettlements'

interface Props { query: string }
export default function BillingPricesPage({ query }: Props) {
  const view = useBillingPrices(query)
  return <section className={styles.page}>
    <PageHeader eyebrow="模型与渠道" title="计费价格方案" description="本站售价按对外模型独立发布；渠道采购成本单独配置。已发布版本不可改写，改价不影响已受理任务。" actions={<button type="button" className={ui.btn} onClick={view.refresh} disabled={view.busy || view.loading}>刷新列表</button>} />
    <div className={ui.actions} role="group" aria-label="计费管理视图"><button type="button" className={ui.btn} aria-pressed={view.tab === 'prices'} onClick={() => view.setTab('prices')}>价格草稿与发布</button><button type="button" className={ui.btn} aria-pressed={view.tab === 'settlements'} onClick={() => view.setTab('settlements')}>结算与待核对</button></div>
    {view.tab === 'settlements' ? <BillingSettlements /> : <>
    <div className={styles.filters}>
      <label>业务类型<select value={view.kind} onChange={e => view.setKind(e.target.value)}><option value="">全部类型</option>{Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>价格归属<select value={view.scope} onChange={e => view.setScope(e.target.value)}><option value="">全部</option><option value="retail">本站售价</option><option value="cost">渠道采购成本</option></select></label>
      <label className={styles.search}>搜索型号、对外引用或渠道<input type="search" value={view.search} onChange={e => view.setSearch(e.target.value)} /></label>
    </div>
    <p className={ui.notice}>未定价不会当作免费；0 元需明确发布。上游公开参考报价可在服务商的“上游参考”查看，参考报价不代表实际成本或利润。旧组价不一致时保持兼容口径，等待管理员明确发布统一售价。</p>
    {view.error && !view.selected && <ErrorBanner message={view.error} />}
    {view.loading ? <EmptyState kind="loading" title="正在读取价格方案…" /> : !view.rows.length ? <EmptyState title="没有匹配的对外模型或渠道" description="请先配置服务商和模型分组，或调整筛选条件。" /> : <div className={styles.rows}>{view.rows.map(row => <article key={row.offering.subject} className={styles.row}>
      <div><h2>{row.offering.title || row.offering.model}</h2><code>{row.offering.subject}</code><p>{KIND_LABELS[row.offering.kind] ?? row.offering.kind} · {SCOPE_LABELS[row.offering.scope] ?? row.offering.scope}</p></div>
      <div><strong>{row.description.label}</strong>{row.description.detail && <p>{row.description.detail}</p>}{compatibilityNotice(row) && <p className={styles.warning}>{compatibilityNotice(row)}</p>}<small>{row.published ? `已发布 ${row.published.id}` : '尚未发布新价格'}{row.draft ? ' · 有草稿' : ''}</small></div>
      <button type="button" className={ui.btn} onClick={() => view.choose(row)}>查看 / 编辑价格</button>
    </article>)}</div>}
    <BillingPriceEditor editor={view} />
    </>}
  </section>
}
