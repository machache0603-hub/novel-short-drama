import type { useAccountList } from '../logic/useAccountList'
import styles from '../styles/doubaoAccounts.module.css'

type Props = { list: ReturnType<typeof useAccountList> }
export default function AccountPagination({ list }: Props) {
  return <footer className={styles.pagination}>
    <span aria-live="polite">共 {list.total} 个账号 · 第 {list.start}–{list.end} 项</span>
    <nav aria-label="账号列表分页" className={styles.pages}>
      <label>每页条数<select aria-label="每页条数" value={list.pageSize} onChange={e => list.changePageSize(e.target.value)}>{list.pageSizes.map(size => <option key={size} value={size}>{size} 条 / 页</option>)}</select></label>
      <button aria-label="上一页" disabled={list.page <= 1} onClick={() => list.changePage(list.page - 1)}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m12 5-5 5 5 5" /></svg></button>
      {list.pages.map(page => typeof page === 'number' ? <button key={page} aria-label={`第 ${page} 页`} aria-current={list.page === page ? 'page' : undefined} onClick={() => list.changePage(page)}>{page}</button> : <span key={page} aria-hidden="true">…</span>)}
      <button aria-label="下一页" disabled={list.page >= list.pageCount} onClick={() => list.changePage(list.page + 1)}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m8 5 5 5-5 5" /></svg></button>
    </nav>
  </footer>
}
