import Drawer from '../../../components/Drawer'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import ModelPricing from '../../../components/ModelPricing'
import StatusPill from '../../../components/StatusPill'
import { usePermissions } from '../../../hooks/usePermissions'
import ui from '../../../styles/ui.module.css'
import { protocolLabel, referenceLabel } from './logic/modelCatalog'
import { useVideoProviders } from './logic/useVideoProviders'
import styles from './styles/videoProviders.module.css'

export default function VideoModelsPage() {
  const view = useVideoProviders()
  const { can } = usePermissions()
  return <section className={styles.page} aria-labelledby="video-providers-title">
    <div className={styles.head}>
      <div><h2 id="video-providers-title">视频服务商</h2><p>支持多协议、多上游独立接入</p></div>
      <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={view.create} disabled={view.loading || view.busy || !can('providers.edit')}><Icon name="plus" size={15} />添加服务商</button>
    </div>
    <p className={ui.notice}>每个服务商单独配置协议、API 地址和 Key，再在“模型分组”中绑定模型与优先级。保存后可在“模型价格”调整本站售价。</p>
    {view.error && <ErrorBanner message={view.error} />}
    {view.message && <p className={ui.success} role="status">{view.message}</p>}
    {view.loading ? <EmptyState kind="loading" title="正在读取视频服务商…" />
      : view.items.length === 0 ? <EmptyState title="尚未添加服务商" description="配置 URL、Key 与指定型号后，需在模型路由组绑定并启用，用户才能使用。" />
        : <div className={styles.list}>
          {view.items.map(item => <article key={item.id}>
            <div className={styles.row}><h3>{item.name}</h3><StatusPill tone={item.enabled ? 'success' : 'neutral'}>{item.enabled ? '已启用' : '已停用'}</StatusPill></div>
            <p>{protocolLabel(item.protocol)} · <span className={styles.base}>{item.base}</span></p>
            <small>API Key：{item.keyMasked} · 参考素材：{referenceLabel(item)}</small>
            {item.isMiaowu && <div className={styles.syncInfo}>
              <div className={styles.row}><strong>{item.autoSync === false ? '手动同步' : '每 30 分钟自动同步'}</strong><span>上游目录 {item.catalog?.length ?? 0} 个型号</span></div>
              <small>最近成功：{item.syncTimeLabel}</small>
              {item.syncError && <p className={styles.error}>最近同步失败（{item.syncAttemptLabel}）：{item.syncError}</p>}
              <small>同步保留已有本站计费方式和售价。新增型号需在模型分组绑定并启用；分辨率档位变更时需核对价格。</small>
            </div>}
            <div className={styles.tags}>{item.catalogModels.map(model => <span key={model.model} data-unavailable={model.unavailable} title={model.detail}>{model.model}{model.status && <b> · {model.status}</b>}</span>)}</div>
            <div className={styles.actions}>
              {item.isMiaowu && <button type="button" disabled={view.busy || !can('providers.sync')} onClick={() => view.sync(item)}>{view.syncing === item.id ? '同步中…' : '立即同步'}</button>}
              <ModelPricing kind="video" id={item.id} name={item.name} />
              <button type="button" disabled={view.busy || !can('providers.edit')} onClick={() => view.edit(item)}>编辑配置</button>
              <button type="button" disabled={view.busy || !can('providers.toggle')} onClick={() => view.toggle(item)}>{item.enabled ? '停用' : '启用'}</button>
            </div>
          </article>)}
        </div>}
    {view.open && <Drawer
      title={view.editing ? '编辑视频服务商' : '添加视频服务商'}
      titleId="video-provider-form-title"
      eyebrow="服务商与价格 · 视频"
      onDismiss={view.close}
      closeLabel="关闭服务商表单"
      busy={view.busy}
      size="lg"
      footer={<><button type="button" className={ui.btn} disabled={view.busy} onClick={view.close}>取消</button><button type="button" className={`${ui.btn} ${ui.primary}`} disabled={view.busy} onClick={view.save}>{view.busy ? '保存中…' : '保存配置'}</button></>}
    >
      <div className={styles.form}>
        <fieldset disabled={view.busy}>
          <label>接入协议<select value={view.form.protocol} onChange={e => view.change('protocol', e.target.value)}>{view.protocols.map(protocol => <option key={protocol} value={protocol}>{protocolLabel(protocol)}</option>)}</select></label>
          <label>服务商名称<input value={view.form.name} maxLength={100} onChange={e => view.change('name', e.target.value)} placeholder="例如：喵呜 Seedance" /></label>
          <label>API 地址<input type="url" value={view.form.base} onChange={e => view.change('base', e.target.value)} placeholder={view.apiPlaceholder} /></label>
          <label>API Key<input type="password" autoComplete="new-password" value={view.form.key} onChange={e => view.change('key', e.target.value)} placeholder={view.editing ? '留空保留原密钥' : '填写视频服务分组的 API Key'} /></label>
          {view.isYihong ? <small>填写以 sk- 开头的密钥，仅在服务器端调用。参考素材由后端上传，72 小时后由易红自动清理。新增型号按接入时的文档或公开目录初始化售价：seedance2.5 super 按秒，其余按次；可在“模型价格”修改。mini-super 固定 15 秒 / 720p，最多 3 张参考图、1 段音频，音频必须配图。</small> : <>
            <label>素材公网地址（可选）<input type="url" value={view.form.publicBase} onChange={e => view.change('publicBase', e.target.value)} placeholder="本项目部署的 HTTPS 域名" /></label>
            <small>参考素材通过{view.isMiaowu ? '两小时' : '一小时'}有效的签名链接提供给服务商。本机 localhost 地址不可用；未配置时可文生视频。</small>
          </>}
          {view.isMiaowu && <div className={styles.syncSettings}>
            <label className={styles.checkbox}><input type="checkbox" checked={view.form.autoSync !== false} onChange={e => view.changeAutoSync(e.target.checked)} />每 30 分钟自动同步上游模型</label>
            <small>自动获取此服务商可用的 Seedance 型号、参数与计费方式。已有本站售价保持不变，新型号需确认售价并在模型分组发布。上游已移除或需适配的型号保留记录，暂停新生成。</small>
          </div>}
          <h3>开放模型</h3>
          {view.isMiaowu && view.modelOptions.length === 0 && <p className={styles.catalogEmpty}>请先保存服务商，再点击“立即同步”获取此账号可用的 Seedance 模型目录。</p>}
          <div className={styles.models}>{view.modelOptions.map(option => <label key={option.model} title={option.detail}>
            <input type="checkbox" checked={view.form.models.includes(option.model)} disabled={option.unavailable && !view.form.models.includes(option.model)} onChange={() => view.select(option.model)} />
            <span>{option.model}{option.status && <small className={styles.modelStatus}>{option.status}</small>}</span>
          </label>)}</div>
        </fieldset>
        {view.error && <p className={styles.error} role="alert">{view.error}</p>}
      </div>
    </Drawer>}
  </section>
}
