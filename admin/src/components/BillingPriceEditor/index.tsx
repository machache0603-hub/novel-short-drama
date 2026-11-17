import ConfirmDialog from '../ConfirmDialog'
import Drawer from '../Drawer'
import ErrorBanner from '../ErrorBanner'
import { usePermissions } from '../../hooks/usePermissions'
import ui from '../../styles/ui.module.css'
import { DURATION_METRICS, MODE_OPTIONS, METRIC_LABELS, SCOPE_LABELS, compatibilityNotice, microsYuan, specLabel } from './logic/priceEditor'
import type { usePriceEditor } from './logic/usePriceEditor'
import styles from './styles/priceEditor.module.css'

interface Props { editor: ReturnType<typeof usePriceEditor> }
export default function BillingPriceEditor({ editor: view }: Props) {
  const { can } = usePermissions()
  return <>
    {view.selected && view.form && <Drawer title={view.selected.offering.title || view.selected.offering.model} titleId="billing-price-title" eyebrow={SCOPE_LABELS[view.selected.offering.scope]} description={view.selected.offering.subject} size="xl" onDismiss={view.close} busy={view.busy} footer={<><button type="button" className={ui.btn} disabled={view.busy} onClick={view.close}>关闭</button><button type="button" className={ui.btn} disabled={view.busy || !can('providers.edit')} onClick={view.save}>保存草稿</button><button type="button" className={`${ui.btn} ${ui.primary}`} disabled={view.busy || view.dirty || !view.selected.draft || view.preview?.status !== 'ready' || !can('providers.edit')} onClick={() => view.setConfirmPublish(true)}>发布价格</button></>}>
      <div className={`${ui.form} ${styles.editor}`}>
        <p className={ui.notice}>保存草稿不改变售价。先保存、试算，再发布。本站售价与候选采购成本的计费单位可以不同，但候选必须能够提供所需计量。</p>
        {compatibilityNotice(view.selected) && <p className={styles.warning}>{compatibilityNotice(view.selected)}</p>}
        <fieldset disabled={view.busy || !can('providers.edit')}>
          <label className={ui.field}>价格模板<select aria-label="价格模板" value={view.form.mode} onChange={e => view.changeMode(e.target.value)}>{MODE_OPTIONS.map(mode => <option key={mode.value} value={mode.value} disabled={!view.modes.some(allowed => allowed.value === mode.value)}>{mode.label}{!view.modes.some(allowed => allowed.value === mode.value) ? '（渠道未提供可靠用量）' : ''}</option>)}</select></label>
          {!view.modes.some(mode => mode.value === 'per_second') && <small>按秒计费需渠道提供可靠的生成时长；文本响应耗时、排队时间不能计价。</small>}
          {!view.modes.length && <p className={styles.warning}>当前候选没有此版本支持的可靠计量，不能发布计费模板。请先调整渠道。</p>}
          {view.form.mode === 'per_second' && <label className={ui.field}>时长事实来源<select aria-label="时长事实来源" value={view.form.durationMetric} onChange={e => view.changeDuration(e.target.value)}>{DURATION_METRICS.filter(metric => view.selected?.offering.metrics.includes(metric.value)).map(metric => <option key={metric.value} value={metric.value}>{metric.label}</option>)}</select><small>只按选定来源计费，接口耗时和排队时间不参与。</small></label>}
          {view.form.groups.map(group => <fieldset key={group.id} className={styles.rateGroup}><legend>{specLabel(group.spec)}</legend><div className={ui.fieldGrid}>
            {view.form?.mode === 'per_token' ? <><label className={ui.field}>输入元/百万 Token<input aria-label={`${specLabel(group.spec)} 输入单价`} inputMode="decimal" value={group.input} onChange={e => view.changeRate(group.id, 'input', e.target.value)} /></label><label className={ui.field}>输出元/百万 Token<input aria-label={`${specLabel(group.spec)} 输出单价`} inputMode="decimal" value={group.output} onChange={e => view.changeRate(group.id, 'output', e.target.value)} /></label></> : <label className={ui.field}>{view.form?.mode === 'per_second' ? '单价（元/秒）' : '单价（元/次）'}<input aria-label={`${specLabel(group.spec)} 单价`} inputMode="decimal" value={group.unit} onChange={e => view.changeRate(group.id, 'unit', e.target.value)} /></label>}
          </div><details className={styles.advanced} open={group.step !== '1' || group.minimum !== '0'}><summary>步长与最低计费量（高级）</summary><div className={ui.fieldGrid}>
            <label className={ui.field}>数量步长（{view.form?.mode === 'per_second' ? '毫秒' : view.form?.mode === 'per_token' ? 'Token' : '次'}）<input inputMode="numeric" value={group.step} onChange={e => view.changeRate(group.id, 'step', e.target.value)} /></label>
            <label className={ui.field}>最小计费量<input inputMode="numeric" value={group.minimum} onChange={e => view.changeRate(group.id, 'minimum', e.target.value)} /></label>
          </div></details></fieldset>)}
          <details className={styles.advanced} open={view.form.base.policy.auxiliary === 'user' || view.form.base.policy.success === 'legacy_terminal'}><summary>收费规则（高级）</summary>
          <label className={ui.field}>成功收费口径<select value={view.form.base.policy.success} onChange={e => view.changePolicy('success', e.target.value)}><option value="logical_success">成功逻辑调用（含有效工具调用）</option><option value="legacy_terminal">保留旧终态收费政策</option></select></label>
          <label className={ui.field}>隐藏辅助调用费用归属<select value={view.form.base.policy.auxiliary} onChange={e => view.changePolicy('auxiliary', e.target.value)}><option value="platform">平台承担（新版默认）</option><option value="user">用户承担（需明确收费说明）</option></select></label>
          <label className={ui.field}>上游成功、结果落盘失败时<select value={view.form.base.policy.storageFailure} onChange={e => view.changePolicy('storageFailure', e.target.value)}><option value="charge">保留收费，核对原结果</option><option value="refund">退款（明确收费政策）</option></select></label>
          </details>
        </fieldset>
        <p className={styles.policy}>{view.policy}</p>
        {!!view.selected.offering.candidates?.length && <details><summary>候选渠道计量能力</summary><ul>{view.selected.offering.candidates.map(candidate => <li key={candidate.id}>{candidate.id} · {candidate.model} · {candidate.active ? '可用' : '未启用'}<p>{candidate.metrics.map(metric => METRIC_LABELS[metric] ?? metric).join('、') || '无可靠计量'}{candidate.reason && ` · ${candidate.reason}`}</p></li>)}</ul></details>}
        <section className={styles.trial} aria-label="费用试算"><h3>费用试算</h3><p>由后端统一计价内核计算，不会预留或扣款。数量用基础整数单位，缺少可靠用量时返回待核对。</p><div className={ui.fieldGrid}>
          {Object.entries(view.selected.offering.domains ?? {}).map(([key, values]) => <label key={key} className={ui.field}>{key}<select value={view.specification[key] ?? ''} onChange={e => view.setSpecification(key, e.target.value)}>{values.map(value => <option key={value} value={value}>{value}</option>)}</select></label>)}
          {view.selected.offering.metrics.map(metric => <label key={metric} className={ui.field}>{METRIC_LABELS[metric] ?? metric}<input inputMode="numeric" value={view.quantities[metric] ?? ''} onChange={e => view.setQuantity(metric, e.target.value)} /></label>)}
        </div><label className={ui.check}><input type="checkbox" checked={view.reserve} onChange={e => view.setReserve(e.target.checked)} />试算预留向上取整（不操作钱包）</label><button type="button" className={ui.btn} disabled={view.busy} onClick={view.trial}>试算当前草稿</button>
          {view.preview && <div role="status"><strong>{view.preview.status === 'ready' ? '试算金额' : '待核对'}：¥{microsYuan(view.preview.totalMicros)}</strong>{view.preview.reasons?.map(reason => <p key={reason}>{reason}</p>)}<div className={styles.tableWrap}><table><thead><tr><th>计量项</th><th>实际数量</th><th>计费数量</th><th>单价 / 基数</th><th>金额</th></tr></thead><tbody>{view.preview.lines.map(line => <tr key={line.itemId}><td>{METRIC_LABELS[line.metric] ?? line.metric}</td><td>{line.actualQuantity}</td><td>{line.billableQuantity}</td><td>¥{microsYuan(line.rateMicros)} / {line.basis}</td><td>¥{microsYuan(line.amountMicros)}</td></tr>)}</tbody></table></div><small>明细行供复算，最终总额在合计后舍入。指纹：{view.preview.fingerprint}</small></div>}
        </section>
        {view.error && <><ErrorBanner message={view.error} /><button type="button" className={ui.btn} disabled={view.busy} onClick={view.rebase}>读取最新版本，保留本地草稿</button></>}
        {view.message && <p className={ui.success} role="status">{view.message}</p>}
        {view.dirty && <p className={ui.hint}>有未保存的草稿。关闭窗口不会保存。</p>}
      </div>
    </Drawer>}
    {view.confirmPublish && <ConfirmDialog title="发布模型价格" body={`${view.selected?.offering.subject}。${view.policy}。发布后仅影响新受理任务；当前版本不可原地修改。零单价表示明确免费。`} confirmText="确认发布" onCancel={() => view.setConfirmPublish(false)} onConfirm={view.publish} busy={view.busy} />}
  </>
}
