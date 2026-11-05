import type { UpstreamOfferView } from '../logic/upstreamOfferView'
import styles from '../styles/modelPricing.module.css'

interface Props { model: string; quotes: UpstreamOfferView[]; loading: boolean; message: string; modeMismatch: boolean; rule?: string }
export default function UpstreamPriceTable({model,quotes,loading,message,modeMismatch,rule}:Props) {
 return <aside className={styles.pricingReference} aria-label={`${model}的实时上游价格`}>
  <h4>实时上游价格</h4>
  {loading ? <p className={styles.referenceNote} role="status">正在实时抓取上游价格…</p> : <>
   {modeMismatch&&<p className={styles.warning}>上游与本站计费单位不同，请按下列单位核对，不能直接比较金额。</p>}
   {quotes.length ? <div className={styles.quoteTables}>{quotes.map(quote=><section key={quote.key} className={styles.quoteTable} aria-label={quote.label}>
    <h5>{quote.label}</h5>
    {quote.rows.length ? <dl>{quote.rows.map(item=><div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl> : <p>{quote.reference.note||'上游未公开此项价格。'}</p>}
   </section>)}</div> : <p className={styles.referenceNote}>{message}</p>}
   {rule&&<details className={styles.details}><summary>上游原始计费规则</summary><pre className={styles.catalogRule}>{rule}</pre></details>}
  </>}
 </aside>
}
