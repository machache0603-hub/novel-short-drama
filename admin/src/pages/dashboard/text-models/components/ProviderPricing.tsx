import BillingPriceEditor from '../../../../components/BillingPriceEditor'
import ConfirmDialog from '../../../../components/ConfirmDialog'
import ErrorBanner from '../../../../components/ErrorBanner'
import EmptyState from '../../../../components/EmptyState'
import { usePermissions } from '../../../../hooks/usePermissions'
import type { TextProvider } from '../../../../api/textProviders'
import ui from '../../../../styles/ui.module.css'
import { useProviderPricing } from '../logic/useProviderPricing'
import styles from '../styles/providerSetup.module.css'

interface Props { provider: TextProvider; onChanged: (provider: TextProvider) => void; disabled?: boolean }
export default function ProviderPricing({ provider, onChanged, disabled }: Props) {
  const view = useProviderPricing(provider, onChanged)
  const { can } = usePermissions()
  return <section className={styles.pricing} aria-label="模型接入与计费">
    <div className={styles.sectionHead}><div><h3>逐模型选择计价方式</h3><p>本站售价按模型发布；采购成本可选填，既不覆盖售价，也不当作上游实际账单。</p></div><button type="button" className={ui.btn} disabled={view.busy || disabled} onClick={view.refresh}>刷新状态</button></div>
    {!provider.enabled && <div className={styles.notice}><span>当前连接停用。启用后可配置本站模型和可靠计量。</span><button type="button" className={ui.btn} onClick={view.enableConnection} disabled={view.busy || disabled || !can('providers.toggle')}>启用此连接</button></div>}
    {view.error && <ErrorBanner message={view.error} />}
    {view.message && <p className={ui.success} role="status">{view.message}</p>}
    {view.loading ? <EmptyState kind="loading" title="正在读取模型与价格…" /> : <div className={styles.priceRows}>{view.rows.map(row => <article key={row.model} className={styles.priceRow}>
      <div className={styles.sectionHead}><h4>{row.model}</h4><span>{!row.group ? '尚未接入' : !row.connected ? '已有其他渠道' : row.group.enabled ? '已接入' : '分组停用'}</span></div>
      <p><strong>本站售价：</strong>{row.price?.description.label || '未定价'}{row.price?.draft ? ' · 有未发布草稿' : ''}</p>
      {row.price?.description.detail && <small>{row.price.description.detail}</small>}
      {row.group && !row.connected && <small>此型号已有「{row.group.name}」。加入时沿用该对外模型的售价与能力要求。</small>}
      <div className={styles.rowActions}>
        {!row.group ? <button type="button" className={`${ui.btn} ${ui.primary}`} disabled={disabled || view.busy || !provider.enabled || !can('routes.edit') || !can('routes.toggle')} onClick={() => view.prepare(row.model)}>接入并定价</button> : !row.connected ? <button type="button" className={ui.btn} disabled={disabled || view.busy || !provider.enabled || !can('routes.edit')} onClick={() => view.setJoinTarget(row.group!)}>加入为备用渠道</button> : <>
          <button type="button" className={`${ui.btn} ${ui.primary}`} disabled={disabled || view.busy || !provider.enabled || !can('providers.pricing')} onClick={() => view.retail(row.model)}>选择计价方式 / 设置售价</button>
          {!row.group.enabled && <button type="button" className={ui.btn} disabled={disabled || view.busy || !provider.enabled || !can('routes.toggle')} onClick={() => view.enableModel(row.group!)}>启用模型</button>}
        </>}
        <button type="button" className={ui.btn} disabled={disabled || view.busy || !can('providers.pricing')} onClick={() => view.cost(row.model)}>采购成本（可选）</button>
      </div>
    </article>)}</div>}
    <p className={styles.hint}>文本支持按 Token 或按成功调用次数。按秒仅在渠道提供可靠媒体时长时可用；图片、视频请在对应分类配置。发布价格只影响新请求，原任务继续使用受理时的快照。</p>
    <BillingPriceEditor editor={view.editor} />
    {view.joinTarget && <ConfirmDialog title="加入已有模型分组" body={`将 ${provider.name} 加入「${view.joinTarget.name}」的最后备用位置。原对外模型、售价、其他渠道、启用状态保持；候选计量能力仍由后端校验。`} confirmText="加入为备用渠道" busy={view.busy} onCancel={() => view.setJoinTarget(null)} onConfirm={view.join} />}
  </section>
}
