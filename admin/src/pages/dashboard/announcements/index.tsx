import ConfirmDialog from '../../../components/ConfirmDialog'
import DataTable from '../../../components/DataTable'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import NotIntegrated from '../../../components/NotIntegrated'
import PageHeader from '../../../components/PageHeader'
import Pagination from '../../../components/Pagination'
import SectionCard from '../../../components/SectionCard'
import StatusPill from '../../../components/StatusPill'
import ui from '../../../styles/ui.module.css'
import AnnouncementEditor from './components/AnnouncementEditor'
import { levelLabel, placementLabel, statusLabel, statusOptions, windowLabel } from './logic/announcementForm'
import { levelTone, statusTone } from './logic/announcementView'
import { useAnnouncements } from './logic/useAnnouncements'
import styles from './styles/announcements.module.css'

export default function AnnouncementsPage() {
  const view = useAnnouncements()
  return (
    <section className={styles.page}>
      <PageHeader
        eyebrow="用户与运营"
        title="站内公告"
        description="向用户发布顶部横幅、登录后弹窗与通知中心消息，可按时间段和用户定向投放。新建后为草稿，发布后才会展示。"
        actions={<>
          <button type="button" className={ui.btn} disabled={view.loading} onClick={view.reload}><Icon name="refresh" size={15} />刷新</button>
          <button type="button" className={`${ui.btn} ${ui.primary}`} disabled={view.notIntegrated || !view.can.edit} onClick={() => view.openEditor()}><Icon name="plus" size={15} />新建公告</button>
        </>}
      />
      {view.notIntegrated ? (
        <NotIntegrated feature="站内公告" onRetry={view.reload} endpoints={[
          'GET /api/admin/announcements?status&page&pageSize',
          'POST /api/admin/announcements',
          'PUT /api/admin/announcements/{id}（带 revision，冲突返回 409）',
          'POST /api/admin/announcements/{id}/publish · /offline',
          'DELETE /api/admin/announcements/{id}（仅草稿）',
        ]} />
      ) : <>
        {view.error && <ErrorBanner message={view.error} onRetry={view.reload} retrying={view.loading} />}
        {view.message && <p className={ui.success} role="status">{view.message}</p>}
        <SectionCard flush>
          <div className={styles.filters} role="group" aria-label="按状态筛选">
            {statusOptions.map(option => <button key={option.value} type="button" aria-pressed={view.status === option.value} disabled={view.loading} onClick={() => view.selectStatus(option.value)}>{option.label}</button>)}
          </div>
          <DataTable
            label="公告列表（可横向滚动）"
            busy={view.loading}
            state={!view.data?.list.length && (view.loading ? <EmptyState kind="loading" title="正在读取公告…" />
              : view.error ? <EmptyState kind="error" title="公告暂时无法读取" action={<button type="button" className={ui.btn} onClick={view.reload}>重试</button>} />
                : <EmptyState title={view.status ? '该状态下没有公告' : '还没有公告'} description="点击右上角「新建公告」创建第一条。" />)}
            footer={<Pagination page={view.data?.page ?? 1} totalPages={view.totalPages} onChange={view.goPage} busy={view.loading} label="公告列表分页" summary={`共 ${view.data?.total ?? 0} 条`} />}
          >
            <table>
              <thead><tr><th>标题</th><th>投放位置</th><th>对象</th><th>生效时间</th><th>状态</th><th>阅读</th><th data-sticky="end">操作</th></tr></thead>
              <tbody>{view.data?.list.map(item => <tr key={item.id}>
                <td className={styles.titleCell}><StatusPill tone={levelTone(item.level)}>{levelLabel(item.level)}</StatusPill><strong title={item.title}>{item.title}</strong></td>
                <td><div className={styles.tags}>{item.placements.map(value => <span key={value} className={ui.tag}>{placementLabel(value)}</span>)}</div></td>
                <td>{item.audience === 'all' ? '全部用户' : `${item.userIds.length} 位指定用户`}</td>
                <td data-nowrap>{windowLabel(item)}</td>
                <td><StatusPill tone={statusTone(item.status)}>{statusLabel(item.status)}</StatusPill></td>
                <td className={ui.num}>{item.stats?.reads ?? '—'}{item.stats?.recipients ? ` / ${item.stats.recipients}` : ''}</td>
                <td data-sticky="end"><div className={styles.ops}>
                  <button type="button" className={`${ui.btn} ${ui.sm}`} disabled={!view.can.edit || item.status === 'ended'} onClick={() => view.openEditor(item)} aria-label={`编辑公告 ${item.title}`}>编辑</button>
                  {item.status === 'draft' || item.status === 'offline'
                    ? <button type="button" className={`${ui.btn} ${ui.sm}`} disabled={!view.can.publish} onClick={() => view.ask('publish', item)} aria-label={`发布公告 ${item.title}`}>发布</button>
                    : item.status !== 'ended' && <button type="button" className={`${ui.btn} ${ui.sm}`} disabled={!view.can.publish} onClick={() => view.ask('offline', item)} aria-label={`下线公告 ${item.title}`}>下线</button>}
                  {item.status === 'draft' && <button type="button" className={`${ui.btn} ${ui.sm} ${ui.danger}`} disabled={!view.can.remove} onClick={() => view.ask('delete', item)} aria-label={`删除公告 ${item.title}`}>删除</button>}
                </div></td>
              </tr>)}</tbody>
            </table>
          </DataTable>
        </SectionCard>
      </>}
      {view.draft && <AnnouncementEditor
        draft={view.draft}
        editing={Boolean(view.editing)}
        saving={view.saving}
        error={view.formError}
        onChange={view.change}
        onTogglePlacement={view.togglePlacement}
        onSave={view.save}
        onClose={view.closeEditor}
      />}
      {view.pending && <ConfirmDialog title={view.pendingTitle} body={view.pendingBody} confirmText={view.pendingConfirm} danger={view.pending.kind !== 'publish'} busy={view.busy} onCancel={view.cancelAction} onConfirm={view.confirmAction} />}
    </section>
  )
}
