import type { UpstreamCatalogView } from '../logic/useUpstreamCatalogView'
import styles from '../styles/modelPricing.module.css'

interface Props { ui: UpstreamCatalogView; loading: boolean; error: string }
export default function UpstreamCatalog({ui,loading,error}:Props) {
 return <section aria-label="上游全部模型和实时价格">
  <p className={styles.catalogHelp}>直接抓取此服务商价格页公开加载的完整目录，包含本站尚未配置的模型。各分组独立展示；基础价未乘分组倍率。查询不会自动开通模型或修改本站售价。</p>
  {loading ? <div className={styles.emptyState} role="status">正在实时抓取上游全部模型与价格…</div> : error || ui.status==='unavailable' ? <p className={styles.error} role="alert">{error||ui.message||'抓取失败，请重新获取。'}</p> : <>
   <div className={styles.catalogToolbar}><label>搜索模型<input type="search" value={ui.search} onChange={event=>ui.changeSearch(event.target.value)} placeholder="模型名称或型号"/></label><label>计价分组<select value={ui.group} onChange={event=>ui.changeGroup(event.target.value)}><option value="*">全部分组（含基础价）</option>{ui.groups.map(group=><option key={group} value={group}>{group}</option>)}</select></label></div>
   <div className={styles.catalogSummary}><span>上游共 {ui.total} 个模型 · 当前匹配 {ui.matched} 个</span><span>{ui.fetchedLabel}</span>{ui.sourceLink&&<a href={ui.sourceLink} target="_blank" rel="noreferrer">查看上游价格页 ↗</a>}</div>
   <div className={styles.cards}>{ui.rows.map(model=><article key={model.model} className={styles.card} aria-label={`上游模型 ${model.model}`}><header className={styles.cardHeader}><h3>{model.name}</h3><span className={styles.modeBadge}>{model.configured?'本站已配置':'本站未配置'}</span></header><div className={styles.cardBody}>
    <p className={styles.catalogModelId}>模型 ID：<code>{model.model}</code></p>
    <div className={styles.catalogOffers}>{model.offers.map(offer=><section key={offer.key} className={styles.completeQuotes} aria-label={`${model.model} ${offer.label}`}><h4>{offer.label}</h4>{offer.rows.length ? <dl>{offer.rows.map(row=><div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl> : <p>{offer.reference.note||'上游未公开此分组价格'}</p>}{!!offer.rows.length&&<p>{offer.reference.note}</p>}</section>)}</div>
    {!model.offers.length&&<p className={styles.referenceNote}>{model.note||'已获取型号，价格换算元数据暂不可用。'}</p>}
    {model.rule&&<details className={styles.details}><summary>已抓取的原始计费规则</summary><pre className={styles.catalogRule}>{model.rule}</pre></details>}
    <div className={styles.referenceMeta}>{model.sourceLink&&<a href={model.sourceLink} target="_blank" rel="noreferrer">本次抓取数据来源 ↗</a>}</div>
   </div></article>)}</div>
   {!ui.rows.length&&<p className={styles.emptyState}>没有匹配的模型。</p>}
   <nav className={styles.catalogPagination} aria-label="上游模型分页"><button type="button" onClick={ui.previous} disabled={ui.page<=1}>上一页</button><span>第 {ui.page} / {ui.pages} 页</span><button type="button" onClick={ui.next} disabled={ui.page>=ui.pages}>下一页</button></nav>
  </>}
 </section>
}
