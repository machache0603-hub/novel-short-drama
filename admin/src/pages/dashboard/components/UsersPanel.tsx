import WalletAdmin from './WalletAdmin'
import { adminMoney, useWalletAdmin } from '../logic/useWalletAdmin'
import type { DashboardController } from '../logic/useDashboard'
import { avatarChar, formatDate } from '../logic/format'
import { buildPager } from '../logic/pager'
import { useUserContent } from '../logic/useUserContent'
import { maskAccount } from '../../../utils/mask'
import styles from '../styles/usersPanel.module.css'
import UserContentDialog from './UserContentDialog'
import UserConcurrencyDialog from './UserConcurrencyDialog'
import { useUserConcurrency } from '../logic/useUserConcurrency'

interface Props {
  dashboard: DashboardController
  currentUserID: number
}

const CHIPS = [
  { key: 'all', label: '全部' },
  { key: 'admin', label: '管理员' },
  { key: 'disabled', label: '已停用' },
] as const

export default function UsersPanel({ dashboard, currentUserID }: Props) {
  const wallet = useWalletAdmin()
  const content = useUserContent()
  const concurrency = useUserConcurrency(dashboard.users)
  return (
    <section>
      <UserConcurrencyDialog view={concurrency} setDialogEl={concurrency.setDialogEl} />
      {concurrency.listError && <p role="alert">并发上限加载失败：{concurrency.listError}。可点击刷新重试。</p>}
      {concurrency.message && <p role="status">{concurrency.message}</p>}
      <UserContentDialog view={content} />
 <WalletAdmin ui={wallet} />
      <div className={styles.head}>
        <div>
          <small>USER GOVERNANCE</small>
          <h1>用户管理</h1>
          <p>查询账号、停用风险用户或授予管理员权限。</p>
        </div>
      </div>
      <div className={styles.toolbar}>
 <button className={styles.btn} onClick={wallet.openCodes}>余额兑换码</button>
        <input
          className={styles.search}
          value={dashboard.query}
          placeholder="搜索昵称、邮箱或手机号,回车查询"
          onChange={(e) => dashboard.setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && dashboard.searchUsers()}
        />
        <div className={styles.chips}>
          {CHIPS.map((c) => (
            <button
              key={c.key}
              className={dashboard.chip === c.key ? styles.chipOn : styles.chip}
              disabled={dashboard.busy}
              onClick={() => dashboard.selectChip(c.key)}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className={styles.grow} />
        <button className={styles.btn} disabled={dashboard.busy} onClick={dashboard.searchUsers}>
          刷新
        </button>
      </div>
      <div className={`${styles.tableWrap} ${dashboard.busy ? styles.dimmed : ''}`}>
        <table>
          <thead>
            <tr>
              <th>用户</th>
              <th>账号</th>
              <th>角色</th>
              <th>状态</th>
              <th>余额</th>
              <th>个人邀请码</th><th>邀请人 ID</th><th>注册时间</th>
              <th>最大并发</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {dashboard.users.map((item) => (
              <tr key={item.id}>
                <td>
                  <div className={styles.user}>
                    <i>{avatarChar(item.nickname)}</i>
                    <b>{item.nickname}</b>
                    {item.id === currentUserID && <span className={styles.self}>当前</span>}
                  </div>
                </td>
                <td>
                  <span className={styles.acc}>{maskAccount(item, item.id === currentUserID)}</span>
                </td>
                <td>
                  <span className={item.role === 'admin' ? styles.pillAdmin : styles.pillUser}>
                    {item.role === 'admin' ? '管理员' : '用户'}
                  </span>
                </td>
                <td>
                  <span className={item.status === 'active' ? styles.dotOn : styles.dotOff} />
                  {item.status === 'active' ? '正常' : '已停用'}
                </td>
                <td className={styles.balance}>{adminMoney(item.balance ?? '0')}</td>
                <td>{item.inviteCode}</td><td>{item.invitedBy ? `#${item.invitedBy}` : '—'}</td>
                <td className={styles.num}>{formatDate(item.createdAt)}</td>
                <td>{concurrency.labels[item.id] ?? (concurrency.listError ? '加载失败' : '加载中…')}</td>
                <td>
                  <div className={styles.ops}>
                    <button className={styles.btn} onClick={() => concurrency.open(item)}>并发设置</button>
                    <button className={styles.btn} onClick={() => content.open(item)}>查看内容</button>
 <button className={styles.btn} onClick={() => wallet.openUser(item.id, item.nickname)}>余额 / 充值</button>
                    <button
                      className={styles.btn}
                      disabled={dashboard.busy || item.id === currentUserID}
                      title={item.id === currentUserID ? '为防止失去管理权限,不能修改当前账号' : undefined}
                      onClick={() => dashboard.askChange(item, 'role')}
                    >
                      {item.role === 'admin' ? '撤销管理' : '设为管理'}
                    </button>
                    <button
                      className={styles.btn}
                      disabled={dashboard.busy || item.id === currentUserID}
                      title={item.id === currentUserID ? '为防止失去管理权限,不能修改当前账号' : undefined}
                      onClick={() => dashboard.askChange(item, 'status')}
                    >
                      {item.status === 'active' ? '停用' : '启用'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!dashboard.loading && dashboard.users.length === 0 && (
          <div className={styles.empty}>
            <svg width="34" height="34" viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="1.6">
              <circle cx="14.5" cy="14.5" r="9" />
              <path d="M21.5 21.5L29 29" />
            </svg>
            <p>{dashboard.emptyText}</p>
            <button className={styles.btn} onClick={dashboard.clearSearch}>
              清除筛选
            </button>
          </div>
        )}
        <div className={styles.foot}>
          <span>
            共 {dashboard.total} 个账号 · 每页 20 条
          </span>
          <div className={styles.pager}>
            <button disabled={dashboard.busy || dashboard.page <= 1} onClick={() => dashboard.gotoPage(dashboard.page - 1)}>
              ‹
            </button>
            {buildPager(dashboard.page, dashboard.totalPages).map((item, i) =>
              item === '…' ? (
                <span key={`gap-${i}`} className={styles.gap}>
                  …
                </span>
              ) : (
                <button
                  key={item}
                  className={item === dashboard.page ? styles.pageOn : undefined}
                  disabled={dashboard.busy}
                  onClick={() => dashboard.gotoPage(item)}
                >
                  {item}
                </button>
              ),
            )}
            <button
              disabled={dashboard.busy || dashboard.page >= dashboard.totalPages}
              onClick={() => dashboard.gotoPage(dashboard.page + 1)}
            >
              ›
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
