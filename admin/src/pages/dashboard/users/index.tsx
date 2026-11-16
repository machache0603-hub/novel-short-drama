import ConfirmDialog from '../../../components/ConfirmDialog'
import DataTable from '../../../components/DataTable'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import PageHeader from '../../../components/PageHeader'
import Pagination from '../../../components/Pagination'
import RowMenu from '../../../components/RowMenu'
import SearchField from '../../../components/SearchField'
import SectionCard from '../../../components/SectionCard'
import StatusPill from '../../../components/StatusPill'
import Toast from '../../../components/Toast'
import Toolbar from '../../../components/Toolbar'
import ui from '../../../styles/ui.module.css'
import { avatarChar, formatDate } from '../../../utils/format'
import { maskAccount } from '../../../utils/mask'
import { adminMoney } from '../../../utils/money'
import UserConcurrencyDialog from './components/UserConcurrencyDialog'
import UserContentDialog from './components/UserContentDialog'
import UserDetailDrawer from './components/UserDetailDrawer'
import WalletAdmin from './components/WalletAdmin'
import { PAGE_SIZE, userChips, useUsers } from './logic/useUsers'
import styles from './styles/users.module.css'

interface Props {
  currentUserID: number
}

const SELF_LOCK = '为防止失去管理权限,不能修改当前账号'

export default function UsersPage({ currentUserID }: Props) {
  const view = useUsers(currentUserID)
  const { setDialogEl: setConcurrencyDialogEl, ...concurrency } = view.concurrency
  return (
    <section>
      <UserConcurrencyDialog view={concurrency} setDialogEl={setConcurrencyDialogEl} />
      <UserContentDialog view={view.content} />
      <WalletAdmin ui={view.wallet} canAdjust={view.permissions.adjust} canReconcile={view.permissions.reconcile} />
      <UserDetailDrawer detail={view.detail} concurrencyLabel={view.detail.user ? concurrency.labels[view.detail.user.id] : undefined} isSelf={view.detail.user?.id === currentUserID} permissions={view.permissions} onAction={view.fromDetail} />
      <PageHeader
        eyebrow="用户与运营"
        title="用户管理"
        description="查询账号、调整并发与余额、停用风险用户或授予管理员权限。点击用户名查看详情。"
        actions={view.permissions.codes && <a className={ui.btn} href="#/wallet"><Icon name="wallet" size={15} />余额兑换码</a>}
      />
      {concurrency.listError && <ErrorBanner tone="warning" message={`并发上限加载失败：${concurrency.listError}。可点击刷新重试。`} onRetry={view.refresh} retrying={view.busy} retryLabel="刷新" />}
      {concurrency.message && <p className={`${ui.success} ${styles.note}`} role="status">{concurrency.message}</p>}
      <SectionCard flush>
        <div className={styles.toolbar}>
          <Toolbar end={<button type="button" className={ui.btn} disabled={view.busy} onClick={view.refresh}><Icon name="refresh" size={15} />刷新</button>}>
            <SearchField label="搜索用户" value={view.query} onChange={view.setQuery} onEnter={view.searchUsers} placeholder="搜索昵称、邮箱或手机号,回车查询" wide />
            <div className={styles.chips} role="group" aria-label="用户筛选">
              {userChips.map(c => (
                <button key={c.key} type="button" aria-pressed={view.chip === c.key} disabled={view.busy} onClick={() => view.selectChip(c.key)}>{c.label}</button>
              ))}
            </div>
          </Toolbar>
        </div>
        <DataTable
          label="用户列表（可横向滚动）"
          busy={view.busy}
          state={view.users.length === 0 && (
            view.loading ? <EmptyState kind="loading" title="正在读取用户…" />
              : view.listError ? <EmptyState kind="error" title="用户列表暂时无法读取" description={view.listError} action={<button type="button" className={ui.btn} onClick={view.refresh}>重试</button>} />
                : <EmptyState kind="search" title={view.emptyText} action={view.filtered && <button type="button" className={ui.btn} onClick={view.clearSearch}>清除筛选</button>} />
          )}
          footer={<Pagination page={view.page} totalPages={view.totalPages} onChange={view.gotoPage} busy={view.busy} label="用户列表分页" summary={`共 ${view.total} 个账号 · 每页 ${PAGE_SIZE} 条`} />}
        >
          <table>
            <thead>
              <tr>
                <th>用户</th><th>账号</th><th>角色</th><th>状态</th><th data-align="end">余额</th>
                <th>个人邀请码</th><th>邀请人 ID</th><th>注册时间</th><th>最大并发</th>
                <th data-sticky="end">操作</th>
              </tr>
            </thead>
            <tbody>
              {view.users.map(item => {
                const self = item.id === currentUserID
                return (
                  <tr key={item.id}>
                    <td>
                      <div className={styles.user}>
                        <i aria-hidden="true">{avatarChar(item.nickname)}</i>
                        <button type="button" className={styles.name} title="查看用户详情" onClick={() => view.openDetail(item)}>{item.nickname}</button>
                        {self && <span className={styles.self}>当前</span>}
                      </div>
                    </td>
                    <td><span className={styles.acc}>{maskAccount(item, self)}</span></td>
                    <td><StatusPill tone={item.role === 'admin' ? 'accent' : 'neutral'}>{item.role === 'admin' ? '管理员' : '用户'}</StatusPill></td>
                    <td><StatusPill tone={item.status === 'active' ? 'success' : 'danger'}>{item.status === 'active' ? '正常' : '已停用'}</StatusPill></td>
                    <td data-align="end" className={ui.num}>{adminMoney(item.balance ?? '0')}</td>
                    <td className={ui.mono}>{item.inviteCode}</td>
                    <td>{item.invitedBy ? `#${item.invitedBy}` : '—'}</td>
                    <td className={ui.num} data-nowrap>{formatDate(item.createdAt)}</td>
                    <td data-nowrap>{concurrency.labels[item.id] ?? (concurrency.listError ? '加载失败' : '加载中…')}</td>
                    <td data-sticky="end">
                      <div className={styles.ops}>
                        <button type="button" className={`${ui.btn} ${ui.sm}`} disabled={!view.permissions.wallet} onClick={() => view.wallet.openUser(item.id, item.nickname)}>余额 / 充值</button>
                        <button type="button" className={`${ui.btn} ${ui.sm}`} disabled={!view.permissions.content} onClick={() => view.content.open(item)}>查看内容</button>
                        <RowMenu
                          label={`更多操作：${item.nickname}`}
                          items={[
                            { label: '并发设置', disabled: !view.permissions.concurrency, onSelect: () => concurrency.open(item) },
                            { label: item.role === 'admin' ? '撤销管理' : '设为管理', disabled: view.busy || self || !view.permissions.role, title: self ? SELF_LOCK : undefined, onSelect: () => view.askChange(item, 'role') },
                            { label: item.status === 'active' ? '停用' : '启用', danger: item.status === 'active', disabled: view.busy || self || !view.permissions.status, title: self ? SELF_LOCK : undefined, onSelect: () => view.askChange(item, 'status') },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </DataTable>
      </SectionCard>
      {view.confirm && (
        <ConfirmDialog
          title={view.confirm.title}
          body={view.confirm.body}
          confirmText={view.confirm.confirmText}
          danger={view.confirm.danger}
          busy={view.busy}
          onCancel={view.cancelConfirm}
          onConfirm={view.confirmChange}
        />
      )}
      <Toast message={view.toast} />
    </section>
  )
}
