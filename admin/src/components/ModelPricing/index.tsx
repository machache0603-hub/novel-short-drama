import { useModelPricing } from './logic/useModelPricing'
import styles from './styles/modelPricing.module.css'
interface Props { kind: 'image'|'video'; id: string; name: string }
export default function ModelPricing({kind,id,name}:Props) {
 const ui=useModelPricing(kind,id)
 return <><button type="button" onClick={ui.show}>模型价格</button>{ui.message&&<small role="status">{ui.message}</small>}
 {ui.open&&<div className={styles.backdrop}><section className={styles.dialog} role="dialog" aria-modal="true" aria-label="模型价格设置"><header><h2>模型价格 · {name}</h2></header><p>计费方式跟随上游。本站售价以人民币设置，与上游采购价格独立，支持 6 位小数。</p>
 {ui.loading?<p role="status">正在获取上游计费方式…</p>:ui.rows.map(row=><fieldset key={row.model} disabled={ui.busy||!row.editable}><legend>{row.model}</legend><strong>{row.modeLabel}</strong>{row.upstream?.basePrice&&<p>上游基础价：{row.upstream.basePrice} / 次（原始数值，最终以上游账单为准）</p>}{row.upstream?.modelRatio&&<p>上游模型倍率：{row.upstream.modelRatio} · 输出倍率：{row.upstream.completionRatio??'未提供'}</p>}<p>{row.notice}</p>
 {row.mode==='per_request'&&<label>本站每次价格（元）<input inputMode="decimal" value={row.value.unitPrice??''} placeholder="未设置，保留现有规则" onChange={e=>ui.change(row.model,'unitPrice',e.target.value)}/></label>}
 {row.mode==='per_token'&&<><label>输入价格（元 / 百万 Token）<input inputMode="decimal" value={row.value.inputPrice??''} onChange={e=>ui.change(row.model,'inputPrice',e.target.value)}/></label><label>输出价格（元 / 百万 Token）<input inputMode="decimal" value={row.value.outputPrice??''} onChange={e=>ui.change(row.model,'outputPrice',e.target.value)}/></label><small>费用 = 输入 Token × 输入单价 / 1,000,000 + 输出 Token × 输出单价 / 1,000,000。缺少实际用量时待核对，不估算扣费。</small></>}
 </fieldset>)}{ui.error&&<p role="alert" className={styles.error}>{ui.error}</p>}<footer><button type="button" onClick={ui.close} disabled={ui.busy}>取消</button><button type="button" onClick={ui.save} disabled={ui.loading||ui.busy||!ui.canSave}>{ui.busy?'保存中…':'保存模型价格'}</button></footer></section></div>}</>
}
