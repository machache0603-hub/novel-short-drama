import Drawer from '../../../../components/Drawer'
import StatusPill from '../../../../components/StatusPill'
import ui from '../../../../styles/ui.module.css'
import { avatarChar, formatDate } from '../../../../utils/format'
import { maskAccount } from '../../../../utils/mask'
import { adminMoney } from '../../../../utils/money'
import { recordStatus, recordTime, recordTone } from '../logic/detailView'
import type { UserDetailController } from '../logic/useUserDetail'
import styles from '../styles/userDetail.module.css'

interface Props {
  detail: UserDetailController
  concurrencyLabel?: string
  isSelf: boolean
  permissions: { wallet: boolean; usage: boolean; concurrency: boolean; content: boolean }
  onAction: (action: 'wallet' | 'concurrency' | 'content') => void
}

export default function UserDetailDrawer({ detail, concurrencyLabel, isSelf, permissions, onAction }: Props) {
  const user = detail.user
  if (!user) return null
  return (
    <Drawer
      title={`${user.nickname} 的详情`}
      titleId="user-detail-title"
      eyebrow={`用户 ID ${user.id}`}
      onDismiss={detail.close}
      closeLabel="关闭用户详情"
      size="lg"
      footer={<>
        <button type="button" className={ui.btn} disabled={!permissions.concurrency} onClick={() => onAction('concurrency')}>并发设置</button>
        <button type="button" className={ui.btn} disabled={!permissions.content} onClick={() => onAction('content')}>查看内容</button>
        <button type="button" className={`${ui.btn} ${ui.primary}`} disabled={!permissions.wallet} onClick={() => onAction('wallet')}>余额 / 充值</button>
      </>}
    >
      <div className={styles.profile}>
        <i aria-hidden="true">{avatarChar(user.nickname)}</i>
        <div>
          <b>{user.nickname}{isSelf && <span className={styles.self}>当前账号</span>}</b>
          <span className={styles.pills}>
            <StatusPill tone={user.role === 'admin' ? 'accent' : 'neutral'}>{user.role === 'admin' ? '管理员' : '用户'}</StatusPill>
            <StatusPill tone={user.status === 'active' ? 'success' : 'danger'}>{user.status === 'active' ? '正常' : '已停用'}</StatusPill>
          </span>
        </div>
      </div>

      <dl className={styles.facts}>
        <div><dt>账号</dt><dd>{maskAccount(user, isSelf)}</dd></div>
        <div><dt>注册时间</dt><dd>{formatDate(user.createdAt)}</dd></div>
        <div><dt>个人邀请码</dt><dd className={ui.mono}>{user.inviteCode || '—'}</dd></div>
        <div><dt>邀请人 ID</dt><dd>{user.invitedBy ? `#${user.invitedBy}` : '—'}</dd></div>
        <div><dt>最大并发</dt><dd>{concurrencyLabel ?? '—'}</dd></div>
        <div><dt>列表余额</dt><dd>{adminMoney(user.balance ?? '0')}</dd></div>
      </dl>

      {permissions.wallet && <section className={styles.block} aria-labelledby="user-detail-wallet">
        <h3 id="user-detail-wallet">余额与流水</h3>
        {detail.walletError ? <p className={ui.error} role="alert">{detail.walletError}</p> : !detail.wallet ? <p className={ui.muted}>正在读取余额…</p> : <>
          <div className={styles.balance}>
            <div><span>当前余额</span><strong>{adminMoney(detail.wallet.balance)}</strong></div>
            <div><span>可用余额</span><strong>{adminMoney(detail.wallet.available ?? detail.wallet.balance)}</strong></div>
            <div><span>待核对扣费</span><strong data-tone={detail.pendingCharges ? 'warning' : undefined}>{detail.pendingCharges}</strong></div>
          </div>
          {detail.entries.length === 0 ? <p className={ui.muted}>暂无余额流水</p> : <ul className={styles.list}>
            {detail.entries.map(entry => <li key={entry.id}><div><b>{entry.kind} · {adminMoney(entry.amount)}</b><small>{entry.reason}</small></div><span>{entry.createdAt}</span></li>)}
          </ul>}
        </>}
      </section>}

      {permissions.usage && <section className={styles.block} aria-labelledby="user-detail-usage">
        <div className={styles.blockHead}><h3 id="user-detail-usage">近期使用记录</h3><a href={detail.recordsHref} onClick={detail.close}>查看全部{detail.recordTotal ? ` ${detail.recordTotal} 条` : ''}</a></div>
        {detail.recordError ? <p className={ui.error} role="alert">{detail.recordError}</p> : !detail.records ? <p className={ui.muted}>正在读取使用记录…</p> : detail.records.length === 0 ? <p className={ui.muted}>该用户暂无使用记录</p> : <ul className={styles.list}>
          {detail.records.map(record => <li key={record.id}><div><b>{record.title}</b><small>{record.model || record.kind} · {recordTime(record.createdAt)}</small></div><StatusPill tone={recordTone(record.status)}>{recordStatus(record.status)}</StatusPill></li>)}
        </ul>}
      </section>}
    </Drawer>
  )
}
