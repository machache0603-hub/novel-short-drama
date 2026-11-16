import { useWallet, displayMoney } from './logic/useWallet'
import WalletPanel from './components/WalletPanel'
import styles from './styles/wallet.module.css'
export default function Wallet() {
 const ui = useWallet()
 return <><button className={styles.badge} onClick={ui.show} aria-label="我的余额" title={ui.syncError ? '余额同步失败，显示上次余额，点击重试' : `余额自动更新 · 可用 ${ui.account ? displayMoney(ui.account.available ?? ui.account.balance) : '加载中'}`}>
 <span className={styles.badgeIcon}><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6V4.5A1.5 1.5 0 0 1 4.5 3H14v3M15 17H5a2 2 0 0 1-2-2V6h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2Z"/><path d="M17 9h-4a2.5 2.5 0 0 0 0 5h4"/><path d="m12.5 10.3 2 1.2-2 1.2Z" fill="currentColor" stroke="none"/></svg></span>
 <span className={styles.balanceText}><span className={styles.balanceLabel}>可用余额</span><span className={styles.amount}>{ui.account ? displayMoney(ui.account.available) : '—'}</span></span>
 <span className={styles.badgeAction}>{ui.syncError ? '重试' : '充值'}</span>
 </button>
 <WalletPanel ui={ui} /></>
}
