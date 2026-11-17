import { createPortal } from 'react-dom'
import UpstreamCatalog from './components/UpstreamCatalog'
import UpstreamPriceTable from './components/UpstreamPriceTable'
import { useModelPricing } from './logic/useModelPricing'
import { billingHref } from '../../utils/billingLinks'
import styles from './styles/modelPricing.module.css'
import skin from '../../styles/ui.module.css'

interface Props { kind: 'text' | 'image' | 'video'; id: string; name: string; onConfigureModels?: () => void }

export default function ModelPricing({ kind, id, name, onConfigureModels }: Props) {
  const { setDialogEl, ...ui } = useModelPricing(kind, id, onConfigureModels)
  return <>
    <a className={skin.btn} href={billingHref({ kind, provider: id, scope: 'retail' })}>模型价格</a>
    <a className={skin.btn} href={billingHref({ kind, provider: id, scope: 'cost' })}>渠道成本</a>
    <button type="button" onClick={ui.show}>上游参考</button>
    {ui.open && createPortal(<div className={styles.backdrop}>
      <section ref={setDialogEl} tabIndex={-1} className={styles.dialog} role="dialog" aria-modal="true" aria-label="上游参考与兼容价格">
        <header className={styles.header}><div className={styles.heading}><span className={styles.eyebrow}>服务商参考信息</span><h2>上游参考与兼容价格</h2><p>{name}</p></div><button type="button" data-dialog-close className={styles.closeButton} onClick={ui.close} aria-label="关闭上游参考">×</button></header>
        <div className={styles.body}>
          <div className={styles.intro}><strong>上游公开参考报价</strong><p>与本站售价和采购成本规则独立。参考报价不能当作可靠回执支持的实际成本。旧服务商售价仅用于历史及未切换模型的兼容解释，新价格请在“计费价格方案”发布。</p></div>
          {onConfigureModels && <button type="button" className={styles.refreshButton} onClick={ui.configureModels}>添加 / 管理图片模型</button>}
          <div className={styles.listHeading}><div className={styles.catalogTabs} role="tablist" aria-label="参考价格视图"><button type="button" role="tab" aria-selected={ui.tab === 'site'} onClick={() => ui.setTab('site')}>兼容旧价</button><button type="button" role="tab" aria-selected={ui.tab === 'upstream'} onClick={() => ui.setTab('upstream')}>上游全部模型</button></div><button type="button" className={styles.refreshButton} onClick={ui.refreshReferences} disabled={ui.referencesLoading}>{ui.referencesLoading ? '正在抓取…' : '实时抓取上游模型与价格'}</button></div>
          {ui.loading ? <p role="status">正在读取…</p> : ui.tab === 'upstream' ? <UpstreamCatalog ui={ui.catalogView} loading={ui.referencesLoading} error={ui.catalogError} /> : <div className={styles.cards}>{ui.rows.map(row => <article key={row.model} className={styles.card}><div className={styles.cardHeader}><h3>{row.model}</h3><span className={styles.modeBadge}>{row.modeLabel} · 兼容只读</span></div><div className={styles.cardBody}><dl>{row.fields.map(field => <div key={field.key}><dt>{field.label}</dt><dd>{field.value || '未定价'}</dd></div>)}</dl><UpstreamPriceTable model={row.model} quotes={row.quotes} loading={ui.referencesLoading} message={row.upstreamMessage} modeMismatch={row.modeMismatch} rule={row.upstreamRule} /></div></article>)}</div>}
          {ui.error && <p role="alert" className={styles.error}>{ui.error}</p>}
        </div>
        <footer className={styles.footer}><div className={styles.actions}><a className={styles.cancelButton} href={billingHref({ kind, provider: id, scope: 'retail' })}>前往计费价格方案</a><button type="button" className={styles.cancelButton} onClick={ui.close}>关闭</button></div></footer>
      </section>
    </div>, document.body)}
  </>
}
