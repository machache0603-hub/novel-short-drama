import Icon from '../../../../components/Icon'
import SectionCard from '../../../../components/SectionCard'
import StatusPill from '../../../../components/StatusPill'
import { usePermissions } from '../../../../hooks/usePermissions'
import ui from '../../../../styles/ui.module.css'
import { useExampleCanvas } from '../logic/useExampleCanvas'

export default function ExampleCanvas() {
  const view = useExampleCanvas()
  const { can } = usePermissions()
  const locked = !can('settings.example')
  return (
    <SectionCard
      label="示例画布配置"
      title="示例画布"
      description="用户每次进入画布默认查看此示例，只能浏览；点击“新建画布”后开始创作。"
      actions={<StatusPill tone={view.settings?.enabled ? 'success' : 'neutral'}>{view.settings?.enabled ? '已发布' : '未启用'}</StatusPill>}
    >
      {view.settings?.enabled && <p className={ui.notice}>当前示例：{view.settings.name} · {view.settings.nodeCount} 个任务</p>}
      <fieldset disabled={view.loading || view.busy || locked} className={ui.form}>
        <div className={ui.fieldGrid}>
          <label className={`${ui.field} ${ui.span2}`}>搜索来源用户<input type="search" placeholder="昵称、邮箱或手机号" onChange={e => void view.searchUsers(e.target.value)} /></label>
          <label className={ui.field}>来源用户<select aria-label="来源用户" value={view.userId || ''} onChange={e => void view.selectUser(e.target.value)}><option value="">请选择用户</option>{view.missingSourceUser && <option value={view.userId}>用户 ID {view.userId}</option>}{view.users.map(user => <option key={user.id} value={user.id}>{user.nickname || user.email || user.phone || '用户'}（ID {user.id}）</option>)}</select></label>
          <label className={ui.field}>来源画布<select aria-label="来源画布" value={view.workflowId} disabled={!view.userId || view.sourceLoading} onChange={e => view.setWorkflowId(e.target.value)}><option value="">{view.sourceLoading ? '正在读取画布…' : '请选择画布'}</option>{view.sources.map(source => <option key={source.id} value={source.id}>{source.name}（{source.nodeCount} 个任务）</option>)}</select></label>
        </div>
        <p className={ui.hint}>请先在来源账号的画布中编辑并保存，再在这里发布。发布会向所有登录用户展示任务正文、指令、当前结果和引用素材，请确认内容适合公开。源画布后续变更需重新发布才会生效。</p>
        <div className={ui.actions}>
          <button type="button" className={`${ui.btn} ${ui.primary}`} disabled={!view.workflowId || view.sourceLoading} onClick={() => void view.save(true)}>{view.busy ? '正在保存…' : '发布示例快照'}</button>
          <button type="button" className={ui.btn} disabled={!view.settings?.enabled} onClick={() => void view.save(false)}>停用示例</button>
          {view.userId > 0 && <a className={ui.linkButton} href={`/?adminView=${view.userId}#/storyboard-flow`} target="_blank" rel="noreferrer">查看来源用户画布<Icon name="external" size={13} /></a>}
        </div>
      </fieldset>
      {view.loading && <p className={ui.muted} role="status">正在加载配置…</p>}
      {view.error && <p role="alert" className={ui.error}>{view.error}</p>}
      {view.message && <p role="status" className={ui.success}>{view.message}</p>}
    </SectionCard>
  )
}
