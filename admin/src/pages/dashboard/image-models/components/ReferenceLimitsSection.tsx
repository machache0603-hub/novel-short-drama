import { limitFields, parseReferenceLimits, type ReferenceLimitDraft } from '../logic/referenceLimits'
import styles from '../styles/referenceLimits.module.css'

interface Props { protocol: string; draft: ReferenceLimitDraft; onChange: (field: keyof ReferenceLimitDraft, value: string) => void; onReset: () => void }

export default function ReferenceLimitsSection({ protocol, draft, onChange, onReset }: Props) {
  const parsed = parseReferenceLimits(draft, protocol)
  return <section className={styles.section} aria-label="参考图限制">
    <div className={styles.heading}><h3>参考图限制</h3><button type="button" onClick={onReset}>恢复默认</button></div>
    <p>留空使用协议与型号默认值，保存后对新任务立即生效。已受理的提交继续使用原请求，不重新压缩。</p>
    <div className={styles.fields}>{limitFields.filter(field => protocol !== 'xuetianai' || !field.key.startsWith('compression')).map(field => <label key={field.key}>{field.label}（{field.unit}）<input type="number" inputMode={field.unit === 'MB' ? 'decimal' : 'numeric'} min={field.min} max={field.max} step={field.unit === 'MB' ? 'any' : 1} value={draft[field.key]} placeholder={field.key === 'maxRequestBytes' && protocol === 'xuetianai' ? '默认：不额外限制' : `默认：${field.defaultValue}`} onChange={event => onChange(field.key, event.target.value)} /><small>{draft[field.key] ? '自定义' : '使用默认'} · {field.min}～{field.max}{field.unit}</small></label>)}</div>
    {protocol !== 'xuetianai' && <label>自动压缩<select value={draft.autoCompress} onChange={event => onChange('autoCompress', event.target.value)}><option value="">使用默认（开启）</option><option value="on">开启</option><option value="off">关闭</option></select><small>只处理超过触发阈值的静态图片；JPEG 质量保持 92 / 85。关闭时按原图上传。</small></label>}
    <p>MB 按 1024² 字节计算；单张、合计须小于上限。Base64 编码会使体积增至约 1.33 倍，请为提示词和 JSON 留出空间。资产上传接口单张上限为 200MiB，本区最多可设 100MiB；参考图按每批最多 255MiB 上传，为 256MiB 请求体预留表单空间。</p>
    <p>图片解码的安全上限固定为 4000 万像素、单边 32768，并在全进程串行解码。</p>
    {parsed.error && <p className={styles.error} role="alert">{parsed.error}</p>}
    {parsed.warning && <p className={styles.warning} role="status">{parsed.warning}</p>}
  </section>
}
