import type { useAccountList } from '../logic/useAccountList'
import styles from '../styles/doubaoAccounts.module.css'

type Props = { list: ReturnType<typeof useAccountList> }
export default function AccountFilters({ list }: Props) {
  return <div className={styles.filters} role="search" aria-label="筛选豆包账号">
    <label className={styles.searchField}><span className={styles.srOnly}>搜索账号</span><span className={styles.searchInput}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg><input type="search" placeholder="搜索账号名称或 ID" value={list.filters.search} onChange={e => list.changeFilter('search', e.target.value)} /></span></label>
    <label><span>登录状态：</span><select aria-label="登录状态" value={list.filters.status} onChange={e => list.changeFilter('status', e.target.value)}>{list.statusOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
    <label><span>启停状态：</span><select aria-label="启停状态" value={list.filters.enabled} onChange={e => list.changeFilter('enabled', e.target.value)}><option value="">全部</option><option value="enabled">已启用</option><option value="disabled">已停用</option></select></label>
    <label><span>账号来源：</span><select aria-label="账号来源" value={list.filters.source} onChange={e => list.changeFilter('source', e.target.value)}><option value="">全部</option><option value="cookie">Cookie 导入</option><option value="browser">远程登录</option></select></label>
    <button disabled={!list.hasFilters} onClick={list.resetFilters}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8A7 7 0 1 1 3 12M3 3v5h5" /></svg>重置</button>
  </div>
}
