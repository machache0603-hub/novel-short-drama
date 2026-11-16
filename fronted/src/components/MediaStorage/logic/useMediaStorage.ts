import { useCallback, useState } from 'react'
import { mediaCacheCommand } from '../../../utils/mediaCache'
import { isAdminView } from '../../../utils/adminView'
interface Stats { bytes: number; count: number; files: number; limit: number }
const mib = (n: number) => n > 0 && n < 1048576 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1048576).toFixed(1)} MiB`
export function useMediaStorage() {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [stats, setStats] = useState<Stats | null>(null)
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { if(el && !el.open) el.showModal() }, [])
  async function refresh() { setStats(await mediaCacheCommand<Stats>('stats')) }
  async function show() { setOpen(true);setBusy(true);setError('');try{await refresh()}catch(e){setError(e instanceof Error ? e.message : '缓存暂不可用')}finally{setBusy(false)} }
  function close() { setOpen(false) }
  async function clear(type: 'clear' | 'forget-files') { setBusy(true);setError('');try{await mediaCacheCommand(type);await refresh()}catch(e){setError(e instanceof Error ? e.message : '操作失败')}finally{setBusy(false)} }
  return {visible:!isAdminView(),open,busy,error,show,close,setDialogEl,clearPreviews:()=>clear('clear'),forgetFiles:()=>clear('forget-files'),usage:stats?mib(stats.bytes):'—',limit:stats?mib(stats.limit):'256 MiB',count:stats?.count??0,files:stats?.files??0}
}
export type MediaStorageController = ReturnType<typeof useMediaStorage>
