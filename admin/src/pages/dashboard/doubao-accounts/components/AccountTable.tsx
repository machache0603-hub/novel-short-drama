import type { useDoubaoAccounts } from '../logic/useDoubaoAccounts'
import AccountRowActions from './AccountRowActions'
import styles from '../styles/doubaoAccounts.module.css'

type Props = Pick<ReturnType<typeof useDoubaoAccounts>, 'list' | 'host' | 'cookies' | 'loading' | 'error' | 'setTableEl'>
export default function AccountTable({ list, host, cookies, loading, error, setTableEl }: Props) {
  return <div ref={setTableEl} className={styles.tableScroll} tabIndex={0} role="region" aria-label="网站号池账号列表（可横向滚动）">
    <table className={styles.table} aria-label="网站号池账号" aria-busy={loading}>
      <thead><tr><th scope="col">账号名称</th><th scope="col">登录状态</th><th scope="col">账号来源</th><th scope="col">启停状态</th><th scope="col">最近检查</th><th scope="col" title="导入时登录 Cookie 的最早到期时间，仅供参考；能否使用以实际登录检查为准。">Cookie 到期参考</th><th scope="col">操作</th></tr></thead>
      <tbody>{list.rows.map(account => <tr key={account.id}>
        <td className={styles.accountName}><strong title={account.name}>{account.name}</strong><small className={styles.accountID} title={account.id}>{account.shortID}</small></td>
        <td><span className={styles.sessionStatus} data-status={account.statusKey}>{account.statusLabel}</span>{account.hostSession?.checkRequested && <small className={styles.queued}>已排队检查</small>}</td>
        <td>{account.sourceLabel}</td>
        <td><span className={account.enabled ? styles.enabled : styles.disabled} title={host.accountStates[account.id] || (account.hostProvisioned ? '等待启动' : '待初始化')}>{account.enabled ? '已启用' : '已停用'}</span></td>
        <td className={styles.timeCell}>{account.checkedLabel}</td>
        <td className={styles.timeCell}>{account.expiresLabel}</td>
        <td><AccountRowActions account={account} host={host} cookies={cookies} /></td>
      </tr>)}</tbody>
    </table>
    {!list.rows.length && <div className={styles.empty} role="status"><strong>{loading ? '正在读取服务器账号…' : error ? '账号列表暂时无法读取' : list.hasFilters ? '没有符合筛选条件的账号' : '尚未添加服务器账号'}</strong><p>{error ? '请重新加载后再试。' : list.hasFilters ? '调整筛选条件或清空搜索后重试。' : '可通过导入 Cookie 或远程登录补充账号。'}</p>{list.hasFilters && <button onClick={list.resetFilters}>清空筛选</button>}</div>}
  </div>
}
