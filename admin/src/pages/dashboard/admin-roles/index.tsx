import ConfirmDialog from '../../../components/ConfirmDialog'
import DataTable from '../../../components/DataTable'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import NotIntegrated from '../../../components/NotIntegrated'
import PageHeader from '../../../components/PageHeader'
import SectionCard from '../../../components/SectionCard'
import StatusPill from '../../../components/StatusPill'
import SubTabs from '../../../components/SubTabs'
import { tabPanelProps } from '../../../components/SubTabs/logic/useSubTabs'
import ui from '../../../styles/ui.module.css'
import { roleTabs } from '../../../utils/adminRoutes'
import PermissionMatrix from './components/PermissionMatrix'
import { activeTime } from './logic/roleView'
import { useAdminRoles } from './logic/useAdminRoles'
import styles from './styles/adminRoles.module.css'

interface Props {
  currentUserID: number
  tab: string
  onSelect: (tab: string) => void
}

export default function AdminRolesPage({ currentUserID, tab, onSelect }: Props) {
  const view = useAdminRoles(currentUserID)
  return (
    <section className={styles.page}>
      <PageHeader
        eyebrow="系统"
        title="管理员与权限"
        description="自定义角色并按动作勾选权限点，再为管理员分配角色。前端按权限隐藏入口和禁用写操作，后端负责最终校验。"
        actions={<button type="button" className={ui.btn} disabled={view.loading} onClick={view.reload}><Icon name="refresh" size={15} />刷新</button>}
      />
      {view.notIntegrated ? (
        <NotIntegrated feature="管理员与权限" onRetry={view.reload} endpoints={[
          'GET /api/admin/me/permissions（未接入时按全部权限处理）',
          'GET /api/admin/roles · POST /api/admin/roles',
          'PUT /api/admin/roles/{id}（带 revision，冲突返回 409）· DELETE /api/admin/roles/{id}',
          'GET /api/admin/admins · PUT /api/admin/admins/{userId}/role',
        ]} />
      ) : <>
        <SubTabs label="管理员与权限分类" idPrefix="admin-roles" tabs={roleTabs} active={tab} onSelect={onSelect} />
        {view.error && <ErrorBanner message={view.error} onRetry={view.reload} retrying={view.loading} />}
        {view.message && <p className={ui.success} role="status">{view.message}</p>}
        <div {...tabPanelProps('admin-roles', tab)} className={styles.panel}>
          {tab === 'roles' ? (
            view.loading && !view.roles.length ? <EmptyState kind="loading" title="正在读取角色…" /> : <div className={styles.layout}>
              <SectionCard title="角色" actions={<button type="button" className={`${ui.btn} ${ui.sm}`} disabled={!view.canEdit || view.saving} onClick={view.newRole}><Icon name="plus" size={13} />新建角色</button>}>
                <ul className={styles.roleList}>
                  {view.roles.map(role => (
                    <li key={role.id}>
                      <button type="button" aria-pressed={view.draft?.id === role.id} onClick={() => view.selectRole(role)}>
                        <span className={styles.roleName}>{role.name}{role.superAdmin && <StatusPill tone="accent">全部权限</StatusPill>}{role.builtin && !role.superAdmin && <StatusPill>内置</StatusPill>}</span>
                        <small>{role.description || '未填写说明'} · {role.memberCount} 位管理员</small>
                      </button>
                    </li>
                  ))}
                  {!view.roles.length && <li className={ui.muted}>还没有角色，点击「新建角色」。</li>}
                </ul>
              </SectionCard>
              {view.draft ? <SectionCard
                title={view.draft.id ? `编辑角色：${view.selectedRole?.name ?? ''}` : '新建角色'}
                description={view.locked && view.selectedRole?.superAdmin ? '超级管理员角色拥有全部权限，不可编辑或删除。' : `已勾选 ${view.draft.permissions.length} 个权限点。勾选任一操作会自动包含该页面的查看权限。`}
                footer={<>
                  <span>{view.dirty ? '有未保存的修改' : '已与服务器一致'}</span>
                  <div className={ui.actions}>
                    {view.draft.id && <button type="button" className={`${ui.btn} ${ui.danger}`} disabled={view.saving || view.locked || !!view.selectedRole?.builtin || (view.selectedRole?.memberCount ?? 0) > 0} title={(view.selectedRole?.memberCount ?? 0) > 0 ? '角色下仍有管理员，先为他们换角色' : undefined} onClick={view.askDelete}>删除角色</button>}
                    <button type="button" className={ui.btn} disabled={view.saving || !view.dirty} onClick={view.discard}>放弃修改</button>
                    <button type="button" className={`${ui.btn} ${ui.primary}`} disabled={view.saving || view.locked || !view.dirty} onClick={view.save}>{view.saving ? '保存中…' : '保存角色'}</button>
                  </div>
                </>}
              >
                <fieldset className={ui.form} disabled={view.locked || view.saving}>
                  <div className={ui.fieldGrid}>
                    <label className={ui.field}>角色名称<input value={view.draft.name} maxLength={30} onChange={e => view.changeField('name', e.target.value)} placeholder="例如：运营、客服、只读审计" /></label>
                    <label className={ui.field}>说明<input value={view.draft.description} maxLength={120} onChange={e => view.changeField('description', e.target.value)} placeholder="这个角色负责什么" /></label>
                  </div>
                  {view.formError && <p className={ui.error} role="alert">{view.formError}</p>}
                  <PermissionMatrix granted={view.draft.permissions} groupState={view.groupState} onToggle={view.toggle} onToggleGroup={view.toggleGroup} />
                </fieldset>
              </SectionCard> : <EmptyState title="选择左侧角色查看权限" />}
            </div>
          ) : (
            <SectionCard title="管理员" description="为每位管理员选择一个角色。不能修改自己的角色。用户在「用户管理」中被设为管理员后会出现在这里。" flush>
              <DataTable label="管理员列表（可横向滚动）" fit state={!view.admins.length && (view.loading ? <EmptyState kind="loading" title="正在读取管理员…" compact /> : <EmptyState title="暂无管理员" compact />)}>
                <table>
                  <thead><tr><th>管理员</th><th>当前角色</th><th>最近活动</th><th>分配角色</th><th data-sticky="end"><span className={ui.srOnly}>操作</span></th></tr></thead>
                  <tbody>{view.admins.map(member => {
                    const self = member.userId === view.currentUserID
                    return <tr key={member.userId}>
                      <td><b>{member.nickname}</b>{self && <span className={styles.self}>当前账号</span>}<small>{member.account} · #{member.userId}</small></td>
                      <td><StatusPill tone={member.superAdmin ? 'accent' : 'neutral'}>{member.roleName}</StatusPill></td>
                      <td data-nowrap>{activeTime(member.lastActiveAt)}</td>
                      <td><select aria-label={`为 ${member.nickname} 选择角色`} value={view.assignments[member.userId] ?? member.roleId} disabled={self || !view.canAssign || view.assigning > 0} title={self ? '不能修改自己的角色' : undefined} onChange={e => view.chooseRole(member.userId, e.target.value)}>{view.roles.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}</select></td>
                      <td data-sticky="end"><button type="button" className={`${ui.btn} ${ui.sm} ${ui.primary}`} disabled={self || !view.canAssign || !view.assignments[member.userId] || view.assignments[member.userId] === member.roleId || view.assigning > 0} onClick={() => view.assign(member)}>{view.assigning === member.userId ? '保存中…' : '保存'}</button></td>
                    </tr>
                  })}</tbody>
                </table>
              </DataTable>
            </SectionCard>
          )}
        </div>
      </>}
      {view.deleting && <ConfirmDialog title="删除角色" body={`确定删除角色「${view.deleting.name}」吗？删除后无法恢复。`} confirmText="删除角色" danger busy={view.saving} onCancel={view.cancelDelete} onConfirm={view.confirmDelete} />}
    </section>
  )
}
