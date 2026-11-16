import { createPortal } from 'react-dom'
import { useModelPricing } from './logic/useModelPricing'
import styles from './styles/modelPricing.module.css'
import UpstreamCatalog from './components/UpstreamCatalog'
import UpstreamPriceTable from './components/UpstreamPriceTable'
import TextOutputSettings from './components/TextOutputSettings'

interface Props { kind: 'text' | 'image' | 'video'; id: string; name: string; onConfigureModels?: () => void }

export default function ModelPricing({ kind, id, name, onConfigureModels }: Props) {
 const { setDialogEl, ...ui } = useModelPricing(kind, id, onConfigureModels)
 return <>
  <button type="button" onClick={ui.show}>模型价格</button>
  {ui.message && <small role="status">{ui.message}</small>}
  {ui.open && createPortal(<div className={styles.backdrop}>
   <section ref={setDialogEl} tabIndex={-1} className={styles.dialog} role="dialog" aria-modal="true" aria-label="模型价格设置">
    <header className={styles.header}>
     <span className={styles.headerIcon} aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6M9 12h1m4 0h1m-6 4h1m4 0h1"/></svg></span>
     <div className={styles.heading}><span className={styles.eyebrow}>服务商定价</span><h2>模型价格</h2><p>{name}</p></div>
     <button type="button" data-dialog-close className={styles.closeButton} onClick={ui.close} disabled={ui.busy} aria-label="关闭模型价格设置" title="关闭（Esc）"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button>
    </header>
    <div className={styles.body}>
     <div className={styles.intro}>
      <div><strong>本站售价与上游参考</strong><span className={styles.currencyBadge}>人民币 CNY</span></div>
      <p>左侧填写本站售价，右侧实时抓取并展示同一模型的上游价格，方便对照定价。上游参考价暂不可用时，仍可设置本站售价。</p>
     </div>
     {onConfigureModels && <div className={styles.configureModels}><div><p>本站售价仅列出此服务商已配置的型号。获取上游价格不会自动添加模型；新增型号请先获取、勾选并保存配置。</p>{ui.modifiedCount > 0 && <small>有未保存的售价，请先保存或取消后再管理模型。</small>}</div><button type="button" className={styles.refreshButton} onClick={ui.configureModels} disabled={ui.loading || ui.busy || ui.modifiedCount > 0}>添加 / 管理图片模型</button></div>}
     {ui.loading ? <div className={styles.emptyState} role="status"><strong>正在读取模型价格…</strong><p>正在核对计费方式与参考信息</p></div> : <>
      <div className={styles.listHeading}><div className={styles.catalogTabs} role="tablist" aria-label="模型价格视图"><button type="button" role="tab" aria-selected={ui.tab==='site'} onClick={()=>ui.setTab('site')}>本站售价（{ui.rows.length}）</button><button type="button" role="tab" aria-selected={ui.tab==='upstream'} onClick={()=>ui.setTab('upstream')}>上游全部模型{!ui.referencesLoading&&`（${ui.catalogView.total}）`}</button></div><button type="button" className={styles.refreshButton} onClick={ui.refreshReferences} disabled={ui.busy || ui.referencesLoading} aria-label="实时抓取上游模型与价格">{ui.referencesLoading ? '正在抓取…' : '实时抓取上游模型与价格'}</button></div>
      {ui.tab==='upstream'? <UpstreamCatalog ui={ui.catalogView} loading={ui.referencesLoading} error={ui.catalogError}/>:<>
      {!ui.rows.length && <div className={styles.emptyState}>暂无可配置的模型</div>}
      <div className={styles.cards}>{ui.rows.map(row => <fieldset key={row.model} className={styles.card} disabled={ui.busy || !row.editable} aria-label={row.model}>
       <legend className={styles.srOnly}>{row.model}</legend>
       <div className={styles.cardHeader}><h3>{row.model}</h3><div className={styles.cardBadges}><span className={styles.modeBadge}>{row.modeLabel}</span>{row.modified && <span className={styles.modifiedBadge}>已修改</span>}</div></div>
       <div className={styles.cardBody}>
        <dl className={styles.upstreamIdentity}><div><dt>配置型号</dt><dd>{row.model}</dd></div><div><dt>本次获取上游型号</dt><dd>{row.upstreamIdentity.model}</dd></div><div><dt>本次获取上游名称</dt><dd>{row.upstreamIdentity.name}</dd></div></dl>
        <div className={styles.pricingComparison}>
        <section className={styles.sitePricing} aria-label={`${row.model}的本站定价`}><h4>本站定价</h4>
        {row.billingModes.length > 1 && <label className={styles.billingMode}><span>本站计费方式</span><select aria-label="本站计费方式" value={row.billingModeValue} onChange={e => ui.changeMode(row.model, e.target.value)}><option value="" disabled>请选择计费方式</option>{row.billingModes.map(mode => <option key={mode.value} value={mode.value}>{mode.label}</option>)}</select><small>手动设置本站计费规则，上游价格仅供参考。</small></label>}
        <div className={styles.fields}>{row.fields.map(field => <div className={styles.priceField} key={field.key}>
         <label><span>{field.label}</span><input inputMode="decimal" value={field.value} placeholder={field.property === 'resolutionPrice' ? '请填写此分辨率的本站售价' : '未设置，保留现有规则'} onChange={e => ui.changeField(row.model, field, e.target.value)}/></label>
        </div>)}</div>
        {!row.fields.length&&<p className={styles.referenceNote}>{row.modeLabel}</p>}
        {row.textOutputView && <TextOutputSettings model={row.model} value={row.textOutputView} onTokens={ui.changeOutputTokens} onParameter={ui.changeOutputParameter} onTools={ui.changeTools}/>}
        </section>
        <UpstreamPriceTable model={row.model} quotes={row.quotes} loading={ui.referencesLoading} message={row.upstreamMessage} modeMismatch={row.modeMismatch} rule={row.upstreamRule}/>
        </div>
        {row.removed && <p className={styles.warning}>该模型已不在上游当前目录中。</p>}
        {row.currencyNote && <p className={styles.referenceNote}>{row.currencyNote}</p>}
        <div className={styles.referenceMeta}><span>来源：{row.sourceUrl ? <a href={row.sourceUrl} target="_blank" rel="noreferrer">{row.sourceLabel}</a> : row.sourceLabel}</span><span>{row.updatedLabel}</span>{row.groupLabel && <span>{row.groupLabel}</span>}</div>
        <details className={styles.details}><summary>计费说明<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></summary><div>
         {row.notice && <p>{row.notice}</p>}{row.referenceNote && <p>{row.referenceNote}</p>}
         {row.mode === 'per_second' && <p>费用 = 对应分辨率的每秒价格 × 请求时长；未选择参数时使用该模型默认值。</p>}
         {row.mode === 'per_token' && <p>费用 = 输入 Token × 输入单价 / 1,000,000 + 输出 Token × 输出单价 / 1,000,000。缺少实际用量时待核对，不估算扣费。</p>}
         {row.mode === 'per_request' && <p>按生成请求次数计费；有分辨率档位时采用对应档位的本站售价。</p>}
        </div></details>
       </div>
      </fieldset>)}</div>
      </>}
     </>}
    </div>
    <footer className={styles.footer}>
     {ui.error && <p role="alert" className={styles.error}>{ui.error}</p>}
     <div className={styles.footerRow}><p className={styles.saveHint}>{ui.modifiedCount > 0 ? <><strong>{ui.modifiedCount} 个模型待保存</strong><span>关闭不会保存未提交的修改</span></> : <span>保存后用于后续生成任务</span>}</p><div className={styles.actions}><button type="button" className={styles.cancelButton} onClick={ui.close} disabled={ui.busy}>取消</button><button type="button" className={styles.saveButton} onClick={ui.save} disabled={ui.loading || ui.busy || !ui.canSave}>{ui.busy ? '保存中…' : '保存模型价格'}</button></div></div>
    </footer>
   </section>
  </div>, document.body)}
 </>
}
