import Drawer from '../../../../components/Drawer'
import ui from '../../../../styles/ui.module.css'
import { adminChargeStatus, adminMoney, type WalletAdminController } from '../logic/useWalletAdmin'
import styles from '../styles/walletAdmin.module.css'
import { fundsText } from '../../../../utils/billing'

interface Props {
  ui: WalletAdminController
  canAdjust: boolean
  canReconcile: boolean
}

export default function WalletAdmin({ ui: wallet, canAdjust, canReconcile }: Props) {
  if (!wallet.target) return null
  return (
    <Drawer
      title={`${wallet.target.name} · 余额`}
      titleId="wallet-admin-title"
      eyebrow="余额与流水"
      label="用户余额管理"
      onDismiss={wallet.close}
      closeLabel="关闭余额管理"
      busy={wallet.busy}
      size="lg"
    >
      <div className={styles.balance}>
        <span>当前余额</span>
        <strong>{wallet.account ? adminMoney(wallet.account.balance) : '加载中…'}</strong>
        {wallet.account && <small>可用余额 {adminMoney(wallet.account.available ?? wallet.account.balance)}</small>}
      </div>
      <section className={styles.adjust} aria-label={wallet.settlement ? '核对结算' : '充值或调整余额'}>
        <p className={ui.hint}>充值填正数，调整扣减填负数。每笔操作记录管理员、金额与原因。</p>
        <div className={ui.fieldGrid}>
          <label className={ui.field}>{wallet.settlement ? '最终消费金额（元，未扣费填 0）' : '充值 / 调整金额（元）'}<input aria-label="调整金额" value={wallet.amount} inputMode="decimal" disabled={!canAdjust} onChange={e => wallet.setAmount(e.target.value)} /></label>
          <label className={ui.field}>操作原因<input aria-label="调整原因" value={wallet.reason} disabled={!canAdjust} onChange={e => wallet.setReason(e.target.value)} /></label>
        </div>
        <div className={ui.actions}>
          <button type="button" className={`${ui.btn} ${ui.primary}`} disabled={wallet.busy || !canAdjust || !wallet.amount.trim() || !wallet.reason.trim()} onClick={wallet.submit}>{wallet.settlement ? '确认结算' : '确认调整余额'}</button>
          {wallet.settlement && <button type="button" className={ui.btn} onClick={wallet.cancelSettlement}>取消结算</button>}
        </div>
        {wallet.error && <p className={styles.message} role="status">{wallet.error}</p>}
      </section>
      <section className={styles.block}>
        <h3>资金记录 · 最近 100 条</h3>
        <p className={ui.hint}>预留、扣款、释放和退款独立记账。释放预留不代表退款；超授权费用须核对，不能自动超扣。</p>
        <div className={styles.list}>{wallet.account?.funds?.map(item => <article key={item.businessId}><div><b>{item.label}</b><small>{item.businessId} · {item.createdAt}</small><small>{fundsText(item)}</small></div></article>)}</div>
      </section>
      <section className={styles.block}>
        <h3>生成消费 · 最近 100 条</h3>
        <p className={ui.hint}>生成失败自动退款，退款记录不再扣费。成功任务缺少费用或旧版待核对记录，请核对账单后补录。</p>
        <div className={styles.list}>
          {wallet.account?.charges.map(c => (
            <article key={c.id}>
              <div><b>{c.label}</b><small>{c.usage.taskId || c.id}</small><small>{adminChargeStatus(c.usage)}</small></div>
              {!c.usage.settled && <button type="button" className={`${ui.btn} ${ui.sm}`} disabled={wallet.busy || !canReconcile || c.usage.status !== '待核对'} onClick={() => wallet.startSettlement(c.id)}>核对结算</button>}
            </article>
          ))}
          {wallet.account && wallet.account.charges.length === 0 && <p className={styles.empty}>暂无生成消费记录</p>}
        </div>
      </section>
      <section className={styles.block}>
        <h3>余额流水 · 最近 100 条</h3>
        <div className={styles.list}>
          {wallet.account?.entries.map(e => (
            <article key={e.id}>
              <div><b>{e.kind} · {adminMoney(e.amount)}</b><small>{e.reason}</small><small>{e.createdAt}</small></div>
              <span>余额 {adminMoney(e.balance)}</span>
            </article>
          ))}
          {wallet.account && wallet.account.entries.length === 0 && <p className={styles.empty}>暂无余额流水</p>}
        </div>
      </section>
    </Drawer>
  )
}
