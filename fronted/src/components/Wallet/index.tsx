import { createPortal } from 'react-dom'
import { useWallet, displayMoney, walletDate, walletChargeStatus } from './logic/useWallet'
import styles from './styles/wallet.module.css'
export default function Wallet() {
 const ui = useWallet()
 const { setPanelEl } = ui
 return <><button className={styles.badge} onClick={ui.show} aria-label="我的余额" title={ui.syncError ? '余额同步失败，显示上次余额，点击重试' : `余额自动更新 · 可用 ${ui.account ? displayMoney(ui.account.available ?? ui.account.balance) : '加载中'}`}>
 <span className={styles.badgeIcon}><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6V4.5A1.5 1.5 0 0 1 4.5 3H14v3M15 17H5a2 2 0 0 1-2-2V6h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2Z"/><path d="M17 9h-4a2.5 2.5 0 0 0 0 5h4"/><path d="m12.5 10.3 2 1.2-2 1.2Z" fill="currentColor" stroke="none"/></svg></span>
 <span className={styles.balanceText}><span className={styles.balanceLabel}>可用余额</span><span className={styles.amount}>{ui.account ? displayMoney(ui.account.available) : '—'}</span></span>
 <span className={styles.badgeAction}>{ui.syncError ? '重试' : '充值'}</span>
 </button>
 {ui.open && createPortal(<div className={styles.backdrop} onKeyDown={ui.onKeyDown}><section ref={setPanelEl} className={styles.panel} role="dialog" aria-modal="true" aria-label="我的余额"><header><h2>我的余额</h2><button disabled={ui.busy} onClick={ui.close} aria-label="关闭余额面板">×</button></header>
 <div className={styles.balance}><div><small>可用余额</small>{ui.account ? displayMoney(ui.account.available) : '加载中…'}</div><button disabled={ui.busy} onClick={ui.load}>刷新</button></div>
 {ui.account && <p>账户余额 {displayMoney(ui.account.balance)}{ui.account.held != null && <> · 已预留 {displayMoney(ui.account.held)}</>}</p>}
 {ui.reviewNotice && <p className={styles.notice}>{ui.reviewNotice}</p>}
 <p>通过管理员充值或兑换码增加余额。图片、视频按所选模型的计费规则结算；生成中及暂停待确认的任务会预留余额，预留不等于扣费。</p>
 <div className={styles.redeem}><input aria-label="兑换码" placeholder="输入兑换码" value={ui.code} disabled={ui.busy} onChange={e => ui.setCode(e.target.value)} autoComplete="off"/><button disabled={ui.busy || !ui.code.trim()} onClick={ui.redeem}>兑换</button></div>
 {ui.message && <p role="status">{ui.message}</p>}
 <h3>最近消费</h3><p>生成失败自动退还已扣金额并释放余额占用。成功任务未返回费用时显示待核对；实际费用超过余额的差额需要补充充值。</p>
 <div className={styles.list}>{ui.account?.charges.map(item => <article key={item.id}><div><b>{item.label}</b><small>{walletDate(item.createdAt)}</small></div><span>{walletChargeStatus(item.usage)}{item.usage.tokens != null && <small>{item.usage.tokens} token</small>}</span></article>)}{ui.account?.charges.length === 0 && <p>暂无生成消费</p>}</div>
 <h3>余额流水 · 最近 100 条</h3><div className={styles.list}>{ui.account?.entries.map(item => <article key={item.id}><div><b>{item.kind}</b><small>{item.reason} · {walletDate(item.createdAt)}</small></div><span>{displayMoney(item.amount)}<small>余额 {displayMoney(item.balance)}</small></span></article>)}{ui.account?.entries.length === 0 && <p>暂无余额流水</p>}</div>
 </section></div>, document.body)}</>
}
