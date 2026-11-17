import type { ReferencePriceForm } from '../logic/referencePrice'
import { useReferencePrice } from '../logic/useReferencePrice'
import { microsText, metricLabels } from '../../../utils/billing'
import styles from '../styles/myModels.module.css'

interface Props { value: ReferencePriceForm; onChange: (value: ReferencePriceForm) => void }
export default function AgentReferencePrice({ value, onChange }: Props) {
  const ui = useReferencePrice(value, onChange)
  return <section className={styles.reference} aria-label="个人参考价格">
    <label><input type="checkbox" checked={value.enabled} onChange={e => ui.change('enabled', e.target.checked)} />记录这个型号的个人参考价</label>
    <p className={styles.note}>只用于个人费用估算，不进入本站钱包，也不代表上游已结算金额。未配置时保留未知，不按 0 元推断。</p>
    {value.enabled && <>
      <label className={styles.field}>参考价模板<select value={value.mode} onChange={e => ui.change('mode', e.target.value)}><option value="per_request">按次 · 元/成功逻辑调用</option><option value="per_token">按 Token · 元/百万 Token</option></select></label>
      <div className={styles.grid}>{value.mode === 'per_token' ? <><label className={styles.field}>参考输入单价<input inputMode="decimal" value={value.input} onChange={e => ui.change('input', e.target.value)} /></label><label className={styles.field}>参考输出单价<input inputMode="decimal" value={value.output} onChange={e => ui.change('output', e.target.value)} /></label><label className={styles.field}>试算输入 Token<input inputMode="numeric" value={ui.input} onChange={e => ui.setQuantity('input', e.target.value)} /></label><label className={styles.field}>试算输出 Token<input inputMode="numeric" value={ui.output} onChange={e => ui.setQuantity('output', e.target.value)} /></label></> : <><label className={styles.field}>参考元/次<input inputMode="decimal" value={value.unit} onChange={e => ui.change('unit', e.target.value)} /></label><label className={styles.field}>试算成功调用次数<input inputMode="numeric" value={ui.count} onChange={e => ui.setQuantity('count', e.target.value)} /></label></>}</div>
      <button type="button" className={styles.secondary} onClick={ui.preview} disabled={ui.busy}>{ui.busy ? '试算中…' : '向服务器试算参考费用'}</button>
      {ui.result && <div role="status"><p>参考估算：{microsText(ui.result.totalMicros)}（不扣本站余额）</p>{ui.result.lines.map(line => <small key={line.itemId}>{metricLabels[line.metric] ?? line.metric}：{line.billableQuantity} / {line.basis} × {microsText(line.rateMicros)} = {microsText(line.amountMicros)}<br /></small>)}{ui.result.reasons?.map(reason => <p key={reason}>{reason}</p>)}</div>}
      {ui.error && <p role="alert" className={styles.error}>{ui.error}</p>}
    </>}
  </section>
}
