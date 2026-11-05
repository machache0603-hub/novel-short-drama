import { useModelRoutes } from './logic/useModelRoutes'
import RouteModelSelect from './components/RouteModelSelect'
import ConfirmDialog from '../../../components/ConfirmDialog'
import styles from './styles/modelRoutes.module.css'

export default function ModelRoutesPage() {
  const ui = useModelRoutes()
  return <>
    <section className={styles.page}>
      <header>
        <h1>管理分组</h1>
        <button onClick={ui.refresh} disabled={ui.busy}>刷新状态</button>
        <button onClick={() => ui.create('text')} disabled={ui.loading || ui.busy}>添加文本路由组</button>
        <button onClick={() => ui.create('image')} disabled={ui.loading || ui.busy}>添加图片路由组</button>
        <button onClick={() => ui.create('video')} disabled={ui.loading || ui.busy}>添加视频路由组</button>
      </header>
      <p>仅启用的路由组会发布到用户端，分组名称和图标用于任务块的模型选择。同一型号只能绑定一个分组。优先级数字越小越优先，相同时按添加顺序。连续故障默认 5 次后停用，人工恢复前不再调用。</p>
      <p>更换型号前请先停用分组，已有请求（含排队）继续处理，占用归零后可编辑型号。参数错误不计故障，已受理或提交状态不明的任务不自动重复提交。</p>
      {ui.awaitingRequests && <p className={styles.priceHelp}>等待已有请求完成期间，每 5 秒自动刷新占用状态。</p>}
      {ui.error && <p role="alert" className={styles.error}>{ui.error}</p>}
      {ui.loading ? <p>加载中…</p> : ui.groups.length === 0 ? <p>尚未配置路由组。先在“账号设置”的文本、图片或视频服务商中配置 URL、Key 和型号，再创建对应路由组。</p> : ui.groups.map(group => <article key={group.id}>
        <h2>{group.icon || '✦'} {group.name}</h2>
        <p>{group.kind === 'text' ? '文本' : group.kind === 'image' ? '图片' : '视频'} · {group.model} · {group.enabled ? '已启用' : '已停用'} · 连续 {group.threshold} 次故障停用</p>
        <p>{group.members.length} 个服务商 · {group.members.filter(member => member.blocked).length} 个故障停用</p>
        <p className={styles.activity} role="status">{group.activity}</p>
        <div className={styles.groupActions}>
          <button onClick={() => ui.edit(group)} disabled={ui.busy} aria-label={`编辑分组 ${group.name}`}>编辑分组</button>
          <button onClick={() => ui.toggleEnabled(group)} disabled={ui.busy} aria-label={`${group.enabled ? '停用' : '启用'}分组 ${group.name}`}>{group.enabled ? '停用分组' : '启用分组'}</button>
          <button className={styles.deleteButton} onClick={() => ui.requestDelete(group)} disabled={ui.busy || group.deleteBlocked} title={group.deleteBlocked ? '已有请求完成后才可删除分组' : undefined} aria-label={`删除分组 ${group.name}`}>删除分组</button>
        </div>
      </article>)}
      {ui.form && <div className={styles.backdrop}>
        <section className={styles.dialog} role="dialog" aria-modal="true" aria-label="配置模型路由组">
          <h2>配置模型路由组</h2>
          {ui.form.id && <div className={styles.changeStatus}>
            <p role="status">{ui.formActivity}</p>
            {ui.changeBlockedReason && <p>{ui.changeBlockedReason}</p>}
            {ui.canChangeModel && <p>可选择同类型服务商及新型号。仅切换服务商查看同型号价格时保留原通道；选择新型号后，通道重置为所选服务商，可在下方添加备用通道。</p>}
            <button type="button" onClick={ui.refresh} disabled={ui.busy}>刷新分组占用状态</button>
          </div>}
          <fieldset disabled={ui.busy}>
            <label>模型展示名称（分组名称）<input value={ui.form.name} onChange={event => ui.change('name', event.target.value)} /></label>
            <label>模型图标<select value={ui.form.icon || '✦'} onChange={event => ui.change('icon', event.target.value)}>{ui.icons.map(icon => <option key={icon} value={icon}>{icon}</option>)}</select></label>
            <label>类型<select disabled={!!ui.form.id} value={ui.form.kind} onChange={event => ui.change('kind', event.target.value)}><option value="text">文本</option><option value="image">图片</option><option value="video">视频</option></select></label>
            <label>选择服务商<select value={ui.providerId} onChange={event => ui.chooseProvider(event.target.value)} disabled={!ui.sourceProviders.length}><option value="" disabled>请选择服务商</option>{ui.sourceProviders.map(provider => <option key={provider.id} value={provider.id}>{provider.name}{!provider.enabled && '（已停用）'}</option>)}</select></label>
            {!ui.sourceProviders.length && <p>暂无可选服务商，请先在“账号设置”配置对应类型的服务商和型号。</p>}
            <div className={styles.modelField}>
              <span>指定模型</span>
              <RouteModelSelect key={`${ui.form.kind}:${ui.providerId}`} value={ui.form.model} options={ui.models} disabled={ui.busy || !ui.canChangeModel || !ui.models.length} placeholder={ui.modelPlaceholder} onChange={ui.chooseModel} />
            </div>
            {ui.providerId && <p className={styles.priceHelp}>右侧为所选服务商的本站售价；M = 100 万 Token。价格可在“账号设置 → 模型价格”修改。</p>}
            {ui.form.id && (ui.canChangeModel || ui.modelChanged) && <p className={styles.changeNotice}>{ui.modelChangeNotice}</p>}
            {ui.priceError && <p role="alert" className={styles.error}>价格读取失败：{ui.priceError} <button type="button" onClick={ui.retryPrices} disabled={ui.priceLoading}>重试价格</button></p>}
            <label>连续故障阈值<input type="number" min="1" max="100" value={ui.form.threshold} onChange={event => ui.threshold(event.target.value)} /></label>
            <label><input type="checkbox" checked={ui.form.enabled} disabled={ui.modelChanged} onChange={event => ui.enabled(event.target.checked)} />启用分组</label>
            {ui.modelChanged && <p className={styles.priceHelp}>此次保存保持停用，保存成功后可在分组卡片启用。</p>}
            <h3>参与路由的服务商</h3>
            {ui.providers.length === 0 && <p>选择服务商和模型后，可添加支持同型号的服务商参与路由。</p>}
            {ui.providers.map(provider => <label key={provider.id}><input type="checkbox" checked={ui.form?.members.some(member => member.provider === provider.id)} onChange={() => ui.select(provider.id)} />{provider.name}{!provider.enabled && '（服务商已停用）'}</label>)}
            <h3>优先级与健康状态</h3>
            {ui.members.map(member => <article key={member.provider}>
              <strong>{member.name}</strong>
              <label>优先级<input type="number" min="1" max="9999" value={member.priority} onChange={event => ui.priority(member.provider, event.target.value)} /></label>
              <p>{member.blocked ? '故障停用' : '参与路由'} · 连续故障 {member.failures} 次</p>
              {member.lastError && <p>{member.lastError}</p>}
              {ui.form?.id && !ui.modelChanged && (member.blocked || member.failures > 0) && <button onClick={() => ui.restore(member)}>恢复并使用此优先级</button>}
            </article>)}
          </fieldset>
          {ui.error && <p role="alert" className={styles.error}>{ui.error}</p>}
          <footer><button onClick={ui.close} disabled={ui.busy}>取消</button><button onClick={ui.save} disabled={ui.busy || !ui.form.model || !ui.form.members.length || (ui.modelChanged && !ui.canChangeModel)}>{ui.busy ? '保存中…' : ui.modelChanged ? '保存并保持停用' : '保存分组'}</button></footer>
        </section>
      </div>}
    </section>
    {ui.deleteTarget && <ConfirmDialog title="删除分组" body={ui.deleteBody} confirmText="删除分组" danger busy={ui.busy} onCancel={ui.cancelDelete} onConfirm={ui.confirmDelete} />}
  </>
}
