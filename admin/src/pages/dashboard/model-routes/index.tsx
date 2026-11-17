import ConfirmDialog from '../../../components/ConfirmDialog'
import Drawer from '../../../components/Drawer'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import PageHeader from '../../../components/PageHeader'
import StatusPill from '../../../components/StatusPill'
import { usePermissions } from '../../../hooks/usePermissions'
import ui from '../../../styles/ui.module.css'
import RouteCapabilities from './components/RouteCapabilities'
import RouteModelSelect from './components/RouteModelSelect'
import { blockedCount, kindLabel } from './logic/routeView'
import { useModelRoutes } from './logic/useModelRoutes'
import styles from './styles/modelRoutes.module.css'
import { billingHref } from '../../../utils/billingLinks'

export default function ModelRoutesPage() {
  const view = useModelRoutes()
  const { can } = usePermissions()
  const canEdit = can('routes.edit')
  return <>
    <section className={styles.page}>
      <PageHeader
        eyebrow="模型与渠道"
        title="模型分组"
        description="仅启用的路由组会发布到用户端，分组名称和图标用于任务块的模型选择。同一型号只能绑定一个分组；优先级数字越小越优先，相同时按添加顺序。"
        actions={<>
          <button type="button" className={ui.btn} onClick={view.refresh} disabled={view.busy}><Icon name="refresh" size={15} />刷新状态</button>
          <button type="button" className={`${ui.btn} ${styles.add}`} onClick={() => view.create('text')} disabled={view.loading || view.busy || !canEdit}><Icon name="plus" size={14} />添加文本路由组</button>
          <button type="button" className={`${ui.btn} ${styles.add}`} onClick={() => view.create('image')} disabled={view.loading || view.busy || !canEdit}><Icon name="plus" size={14} />添加图片路由组</button>
          <button type="button" className={`${ui.btn} ${styles.add}`} onClick={() => view.create('video')} disabled={view.loading || view.busy || !canEdit}><Icon name="plus" size={14} />添加视频路由组</button>
        </>}
      />
      <div className={styles.rules}>
        <p>连续故障默认 5 次后停用，人工恢复前不再调用。参数错误不计故障，已受理或提交状态不明的任务不自动重复提交。</p>
        <p>更换型号前请先停用分组，已有请求（含排队）继续处理，占用归零后可编辑型号。</p>
      </div>
      {view.awaitingRequests && <p className={ui.notice} role="status">等待已有请求完成期间，每 5 秒自动刷新占用状态。</p>}
      {view.error && !view.form && <ErrorBanner message={view.error} onRetry={view.refresh} retrying={view.busy} />}
      {view.loading ? <EmptyState kind="loading" title="正在读取模型分组…" />
        : view.groups.length === 0 ? <EmptyState title="尚未配置路由组" description="先在「服务商与价格」的文本、图片或视频服务商中配置 URL、Key 和型号，再创建对应路由组。" action={<a className={ui.btn} href="#/providers">前往服务商与价格</a>} />
          : <div className={styles.grid}>{view.groups.map(group => {
            const blocked = blockedCount(group)
            return <article key={group.id} className={styles.card} data-enabled={group.enabled}>
              <header>
                <h2><span className={styles.icon} aria-hidden="true">{group.icon || '✦'}</span>{group.name}</h2>
                <StatusPill tone={group.enabled ? 'success' : 'neutral'}>{group.enabled ? '已启用' : '已停用'}</StatusPill>
              </header>
              <p className={styles.meta}>{kindLabel(group.kind)} · <code>{group.model}</code> · 连续 {group.threshold} 次故障停用</p>
              <div className={styles.health}>
                <span>{group.members.length} 个服务商</span>
                <span data-tone={blocked ? 'warning' : 'normal'}>{blocked} 个故障停用</span>
              </div>
              {group.capabilities && <RouteCapabilities view={group.capabilities} heading="有效能力" />}
              <p className={styles.activity} role="status">{group.activity}</p>
              <div className={styles.groupActions}>
                <a className={`${ui.btn} ${ui.sm}`} href={billingHref({ subject: `route-${group.kind}:${group.model}`, scope: 'retail' })}>统一售价</a>
                <button type="button" className={`${ui.btn} ${ui.sm}`} onClick={() => view.edit(group)} disabled={view.busy || !canEdit} aria-label={`编辑分组 ${group.name}`}>编辑分组</button>
                <button type="button" className={`${ui.btn} ${ui.sm}`} onClick={() => view.toggleEnabled(group)} disabled={view.busy || !can('routes.toggle')} aria-label={`${group.enabled ? '停用' : '启用'}分组 ${group.name}`}>{group.enabled ? '停用分组' : '启用分组'}</button>
                <button type="button" className={`${ui.btn} ${ui.sm} ${ui.danger} ${styles.delete}`} onClick={() => view.requestDelete(group)} disabled={view.busy || group.deleteBlocked || !can('routes.delete')} title={group.deleteBlocked ? '已有请求完成后才可删除分组' : undefined} aria-label={`删除分组 ${group.name}`}>删除分组</button>
              </div>
            </article>
          })}</div>}
      {view.form && <Drawer
        title="配置模型路由组"
        titleId="route-form-title"
        eyebrow="模型分组"
        description={view.form.id ? '修改分组的展示名称、服务商与优先级。' : '选择服务商与型号，组成新的路由组。'}
        onDismiss={view.close}
        closeLabel="关闭分组配置"
        busy={view.busy}
        size="lg"
        footer={<><button type="button" className={ui.btn} onClick={view.close} disabled={view.busy}>取消</button><button type="button" className={`${ui.btn} ${ui.primary}`} onClick={view.save} disabled={view.busy || !view.form.model || !view.form.members.length || (view.modelChanged && !view.canChangeModel)}>{view.busy ? '保存中…' : view.modelChanged ? '保存并保持停用' : '保存分组'}</button></>}
      >
        <div className={styles.form}>
          {view.form.id && <div className={styles.changeStatus}>
            <p role="status">{view.formActivity}</p>
            {view.changeBlockedReason && <p>{view.changeBlockedReason}</p>}
            {view.canChangeModel && <p>可选择同类型服务商及新型号。仅切换服务商查看同型号价格时保留原通道；选择新型号后，通道重置为所选服务商，可在下方添加备用通道。</p>}
            <button type="button" className={`${ui.btn} ${ui.sm}`} onClick={view.refresh} disabled={view.busy}>刷新分组占用状态</button>
          </div>}
          <fieldset disabled={view.busy}>
            <div className={ui.fieldGrid}>
              <label className={ui.field}>模型展示名称（分组名称）<input value={view.form.name} onChange={event => view.change('name', event.target.value)} /></label>
              <label className={ui.field}>模型图标<select value={view.form.icon || '✦'} onChange={event => view.change('icon', event.target.value)}>{view.icons.map(icon => <option key={icon} value={icon}>{icon}</option>)}</select></label>
              <label className={ui.field}>类型<select disabled={!!view.form.id} value={view.form.kind} onChange={event => view.change('kind', event.target.value)}><option value="text">文本</option><option value="image">图片</option><option value="video">视频</option></select></label>
              <label className={ui.field}>选择服务商<select value={view.providerId} onChange={event => view.chooseProvider(event.target.value)} disabled={!view.sourceProviders.length}><option value="" disabled>请选择服务商</option>{view.sourceProviders.map(provider => <option key={provider.id} value={provider.id}>{provider.name}{!provider.enabled && '（已停用）'}</option>)}</select></label>
            </div>
            {!view.sourceProviders.length && <p className={ui.hint}>暂无可选服务商，请先在“服务商与价格”配置对应类型的服务商和型号。</p>}
            <div className={styles.modelField}>
              <span>指定模型</span>
              <RouteModelSelect key={`${view.form.kind}:${view.providerId}`} value={view.form.model} options={view.models} disabled={view.busy || !view.canChangeModel || !view.models.length} placeholder={view.modelPlaceholder} onChange={view.chooseModel} />
            </div>
            {view.providerId && <p className={ui.hint}>右侧为所选服务商的兼容旧价；M = 100 万 Token。分组统一售价在“计费价格方案”发布，候选切换不改变已接受的售价。</p>}
            {view.form.id && (view.canChangeModel || view.modelChanged) && <p className={styles.changeNotice}>{view.modelChangeNotice}</p>}
            {view.priceError && <p role="alert" className={ui.error}>价格读取失败：{view.priceError} <button type="button" className={`${ui.btn} ${ui.sm}`} onClick={view.retryPrices} disabled={view.priceLoading}>重试价格</button></p>}
            <div className={ui.fieldGrid}>
              <label className={ui.field}>连续故障阈值<input type="number" min="1" max="100" value={view.form.threshold} onChange={event => view.threshold(event.target.value)} /></label>
            </div>
            <label className={ui.check}><input type="checkbox" checked={view.form.enabled} disabled={view.modelChanged} onChange={event => view.enabled(event.target.checked)} />启用分组</label>
            {view.modelChanged && <p className={ui.hint}>此次保存保持停用，保存成功后可在分组卡片启用。</p>}
            <h3>参与路由的服务商</h3>
            {view.providers.length === 0 && <p className={ui.hint}>选择服务商和模型后，可添加支持同型号的服务商参与路由。</p>}
            <div className={styles.providerChecks}>{view.providers.map(provider => <label key={provider.id} className={ui.check}><input type="checkbox" checked={view.form?.members.some(member => member.provider === provider.id)} onChange={() => view.select(provider.id)} />{provider.name}{!provider.enabled && '（服务商已停用）'}</label>)}</div>
            {view.showDraftCapabilities && <>
              <h3>有效能力（按当前编辑内容预览）</h3>
              {view.draftCapabilitiesLoading ? <p className={ui.hint} role="status">正在计算有效能力…</p>
                : view.draftCapabilitiesError ? <p role="alert" className={ui.error}>能力预览失败：{view.draftCapabilitiesError}</p>
                  : view.draftCapabilities && <RouteCapabilities view={view.draftCapabilities} heading="预览" />}
            </>}
            <h3>优先级与健康状态</h3>
            {view.members.map(member => <article key={member.provider} className={styles.member}>
              <div className={styles.memberHead}><strong>{member.name}</strong><StatusPill tone={member.blocked ? 'danger' : member.failures > 0 ? 'warning' : 'success'}>{member.blocked ? '故障停用' : '参与路由'}</StatusPill></div>
              <label className={styles.priority}>优先级<input type="number" min="1" max="9999" value={member.priority} onChange={event => view.priority(member.provider, event.target.value)} /></label>
              <p>{member.blocked ? '故障停用' : '参与路由'} · 连续故障 {member.failures} 次</p>
              {member.lastError && <p className={styles.lastError}>{member.lastError}</p>}
              {view.form?.id && !view.modelChanged && (member.blocked || member.failures > 0) && <button type="button" className={`${ui.btn} ${ui.sm}`} disabled={!can('routes.restore')} onClick={() => view.restore(member)}>恢复并使用此优先级</button>}
            </article>)}
          </fieldset>
          {view.error && <p role="alert" className={ui.error}>{view.error}</p>}
        </div>
      </Drawer>}
    </section>
    {view.deleteTarget && <ConfirmDialog title="删除分组" body={view.deleteBody} confirmText="删除分组" danger busy={view.busy} onCancel={view.cancelDelete} onConfirm={view.confirmDelete} />}
  </>
}
