import { useContext, useSyncExternalStore } from 'react'
import { DownloadHistoryContext, type DownloadRecord } from './downloadHistory'

const subscribeEmpty = () => () => undefined
const emptySnapshot = () => null
const labels: Record<DownloadRecord['status'], string> = { saved: '已下载', browser: '已发起下载', none: '未下载', loading: '读取中', unknown: '状态未知' }
export function useDownloadBadge(assetId?: string) {
  const history = useContext(DownloadHistoryContext)
  const state = useSyncExternalStore(history?.subscribe ?? subscribeEmpty, history && assetId ? () => history.get(assetId) : emptySnapshot, emptySnapshot)
  if (!state) return null
  const detail = state.status === 'saved' ? '此图片版本已完成文件保存' : state.status === 'browser' ? '已交给浏览器下载，请在浏览器下载列表确认是否完成' : state.status === 'none' ? '此图片版本尚无下载记录；功能上线前的下载无法追溯' : state.status === 'unknown' ? '暂时无法读取账号下载记录，重新聚焦页面后重试' : '正在读取账号下载记录'
  return { status: state.status, label: labels[state.status], title: `${detail}${state.at ? ` · ${new Date(state.at).toLocaleString()}` : ''}${state.unsynced ? ' · 标记尚未同步到账号，将自动重试' : ''}`, unsynced: state.unsynced }
}
