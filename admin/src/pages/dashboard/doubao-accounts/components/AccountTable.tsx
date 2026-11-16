import type { useDoubaoAccounts } from '../logic/useDoubaoAccounts'
import AccountRowActions from './AccountRowActions'
import { usePermissions } from '../../../../hooks/usePermissions'
import styles from '../styles/doubaoAccounts.module.css'

type Props = Pick<ReturnType<typeof useDoubaoAccounts>, 'list' | 'host' | 'cookies' | 'loading' | 'error' | 'setTableEl' | 'deletion' | 'configuration'>
export default function AccountTable({ list, host, cookies, loading, error, setTableEl, deletion, configuration }: Props) {
  const { can } = usePermissions()
  return <div ref={setTableEl} className={styles.tableScroll} tabIndex={0} role="region" aria-label="网站号池账号列表（可横向滚动）">
    <table className={styles.table} aria-label="网站号池账号" aria-busy={loading}>
      <thead><tr><th scope="col">账号名称</th><th scope="col">登录状态</th><th scope="col">账号来源</th><th scope="col">启停状态</th><th scope="col" title="仅以豆包明确的额度用完报错判断；今日提交数只作统计，不估算剩余额度">豆包额度 / 今日提交</th><th scope="col" title="近 30 个北京时间自然日（含今日），仅统计本站成功保存的视频">近 30 天成功</th><th scope="col">最近检查</th><th scope="col" title="导入时登录 Cookie 的最早到期时间，仅供参考；能否使用以实际登录检查为准。">Cookie 到期参考</th><th scope="col">操作</th></tr></thead>
      <tbody>{list.rows.map(account => <tr key={account.id}>
        <td className={styles.accountName}><strong title={account.name}>{account.name}</strong><small className={styles.accountID} title={account.id}>{account.shortID}</small><small title={account.modelLabel}>Seedance {account.modelLabel} · 优先级 {account.priority}</small></td>
        <td><span className={styles.sessionStatus} data-status={account.statusKey}>{account.statusLabel}</span>{account.hostSession?.checkRequested && <small className={styles.queued}>已排队检查</small>}{account.blockedLabel && <small title={account.blockedLabel}>{account.blockedLabel}</small>}</td>
        <td>{account.sourceLabel}</td>
        <td><button type="button" role="switch" aria-label={`启用账号：${account.name}`} aria-checked={account.enabled} className={styles.accountSwitch} title={account.enabled ? '点击停用，已有任务保留' : account.enableIssue || '点击启用该账号'} disabled={account.removalPending || configuration.busy || host.busy || cookies.busy || deletion.busy || (!account.enabled && !!account.enableIssue) || !can('doubao.accounts')} onClick={() => configuration.toggleAccount(account)}><span aria-hidden="true" />{account.enabled ? '已启用' : '已停用'}</button></td>
        <td className={styles.metric}><strong data-empty={account.quotaStatus === 'exhausted'}>{account.quotaLabel}</strong><small>{account.quotaDetail}</small></td>
        <td className={styles.metric} title={account.lastSuccessLabel}><strong>{account.successLabel}</strong><small>{account.todaySuccessLabel}</small></td>
        <td className={styles.timeCell}>{account.checkedLabel}</td>
        <td className={styles.timeCell}>{account.expiresLabel}</td>
        <td><AccountRowActions account={account} host={host} cookies={cookies} deletion={deletion} configuration={configuration} /></td>
      </tr>)}</tbody>
    </table>
    {!list.rows.length && <div className={styles.empty} role="status"><strong>{loading ? '正在读取服务器账号…' : error ? '账号列表暂时无法读取' : list.hasFilters ? '没有符合筛选条件的账号' : '尚未添加服务器账号'}</strong><p>{error ? '请重新加载后再试。' : list.hasFilters ? '调整筛选条件或清空搜索后重试。' : '可通过导入 Cookie 或远程登录补充账号。'}</p>{list.hasFilters && <button onClick={list.resetFilters}>清空筛选</button>}</div>}
  </div>
}
