import { useMemo, useState } from 'react'
import type { PoolAccount } from '../../../../api/browserPool'
import { accountRow, emptyFilters, filterAccounts, paginateAccounts, pageSizes, statusOptions } from './accountList'
import type { AccountFilters } from './accountList'

export function useAccountList(accounts: PoolAccount[], onNavigate: () => void) {
  const [filters, setFilters] = useState(emptyFilters)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const filtered = useMemo(() => filterAccounts(accounts, filters), [accounts, filters])
  const pagination = paginateAccounts(filtered, page, pageSize)
  function changeFilter(key: keyof AccountFilters, value: string) {
    setFilters(previous => ({ ...previous, [key]: value })); setPage(1); onNavigate()
  }
  function changePageSize(value: string) { setPageSize(Number(value)); setPage(1); onNavigate() }
  function resetFilters() { setFilters(emptyFilters); setPage(1); onNavigate() }
  function changePage(value: number) { setPage(Math.max(1, Math.min(pagination.pageCount, value))); onNavigate() }
  return {
    ...pagination, rows: pagination.items.map(accountRow), filters, statusOptions, pageSizes,
    filteredAccounts: filtered, changeFilter, changePageSize, resetFilters,
    hasFilters: Object.values(filters).some(Boolean),
    changePage,
  }
}
