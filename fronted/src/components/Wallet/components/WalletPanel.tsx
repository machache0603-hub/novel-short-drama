import { createPortal } from 'react-dom'
import { displayMoney, walletDate, walletChargeStatus, type WalletController } from '../logic/useWallet'
import styles from '../styles/wallet.module.css'
import { fundsText, settlementText } from '../../../utils/billing'

// 余额面板：常驻徽标与画布命令窗口共用，数据与刷新逻辑都在 useWallet。
export default function WalletPanel({ ui }: { ui: WalletController }) {
 const { setPanelEl } = ui
 if (!ui.open) return null
 return createPortal(<div className={styles.backdrop} onKeyDown={ui.onKeyDown}><section ref={setPanelEl} tabIndex={-1} className={styles.panel} role="dialog" aria-modal="true" aria-label="我的余额"><header><h2>我的余额</h2><button disabled={ui.busy} onClick={ui.close} aria-label="关闭余额面板">×</button></header>
 <div className={styles.balance}><div><small>可用余额</small>{ui.account ? displayMoney(ui.account.available) : '加载中…'}</div><button disabled={ui.busy} onClick={ui.load}>刷新</button></div>
 {ui.account && <p>账户余额 {displayMoney(ui.account.balance)}{ui.account.held != null && <> · 已预留 {displayMoney(ui.account.held)}</>}</p>}
 {ui.reviewNotice && <p className={styles.notice}>{ui.reviewNotice}</p>}
 <p>通过管理员充值或兑换码增加余额。图片、视频按所选模型的计费规则结算；生成中及暂停待确认的任务会预留余额，预留不等于扣费。</p>
 <div className={styles.redeem}><input aria-label="兑换码" placeholder="输入兑换码" value={ui.code} disabled={ui.busy} onChange={e => ui.setCode(e.target.value)} autoComplete="off"/><button disabled={ui.busy || !ui.code.trim()} onClick={ui.redeem}>兑换</button></div>
 {ui.message && <p role="status">{ui.message}</p>}
 <h3>资金记录 · 最近 100 条</h3><p>预留只是占用余额。释放未扣预留与退回已扣金额分别记录；费用超过授权上限时待核对，不自动超扣。</p>
 <div className={styles.list}>{ui.account?.funds?.map(item => <article key={item.businessId}><div><b>{item.label}</b><small>{walletDate(item.createdAt)} · {item.businessId}</small><small>{fundsText(item)}</small></div></article>)}</div>
 <h3>统一计价明细</h3>
 <p>共 {ui.billingPagination.total} 条 · 第 {ui.billingPagination.page} 页 <button type="button" disabled={ui.busy || ui.billingPagination.page <= 1} onClick={() => ui.changeBillingPage(ui.billingPagination.page - 1)}>上一页明细</button> <button type="button" disabled={ui.busy || ui.billingPagination.page * ui.billingPagination.pageSize >= ui.billingPagination.total} onClick={() => ui.changeBillingPage(ui.billingPagination.page + 1)}>下一页明细</button></p>
 {ui.billingError && <p role="status">{ui.billingError}</p>}
 <div className={styles.list}>{ui.billingRecords.map(item => <article key={item.id}><div><b>{item.label}</b><small>{walletDate(item.createdAt)} · {item.id}</small><small>{settlementText(item.settlement)}</small>{item.authorization && <div className={styles.authorization}><p>原授权 {item.authorization.original} · 当前已授权 {item.authorization.effective} · 实际计价 {item.authorization.actual} · 待授权差额 {item.authorization.additional}。没有自动超扣。</p>{ui.authorization?.record.id === item.id ? <div role="group" aria-label="确认差额授权"><p>确认额外授权 {item.authorization.additional} 并结算原调用？金额由服务器按原价格快照核算，不会重新生成。确认后可能扣除余额。</p><button type="button" onClick={ui.cancelAuthorization} disabled={ui.busy}>取消授权</button><button type="button" onClick={ui.authorize} disabled={ui.busy}>确认额外授权并结算</button></div> : <button type="button" onClick={() => ui.askAuthorization(item)} disabled={ui.busy}>查看并确认差额授权</button>}</div>}</div></article>)}</div>
 <h3>任务费用 · 兼容记录</h3>
 <div className={styles.list}>{ui.account?.charges.map(item => <article key={item.id}><div><b>{item.label}</b><small>{walletDate(item.createdAt)}</small><small>{settlementText(item.usage.billing)}</small></div><span>{walletChargeStatus(item.usage)}{item.usage.tokens != null && <small>{item.usage.tokens} token</small>}</span></article>)}{ui.account?.charges.length === 0 && <p>暂无生成消费</p>}</div>
 <h3>余额流水 · 最近 100 条</h3><div className={styles.list}>{ui.account?.entries.map(item => <article key={item.id}><div><b>{item.kind}</b><small>{item.reason} · {walletDate(item.createdAt)}</small></div><span>{displayMoney(item.amount)}<small>余额 {displayMoney(item.balance)}</small></span></article>)}{ui.account?.entries.length === 0 && <p>暂无余额流水</p>}</div>
 </section></div>, document.body)
}
