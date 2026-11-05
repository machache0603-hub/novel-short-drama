import ModelPricing from '../../../components/ModelPricing'
import { protocolLabel, referenceLabel } from './logic/modelCatalog'
import { useVideoProviders } from './logic/useVideoProviders'
import styles from './styles/videoProviders.module.css'

export default function VideoModelsPage() {
  const ui = useVideoProviders()
  return <section className={styles.page}>
    <header><div><p>模型服务</p><h1>视频服务商</h1><span>支持多协议、多上游独立接入</span></div><button onClick={ui.create} disabled={ui.loading || ui.busy}>添加服务商</button></header>
    <p className={styles.notice}>每个服务商单独配置协议、API 地址和 Key，再在“管理分组”中绑定模型与优先级。保存后可在“模型价格”调整本站售价。</p>
    {ui.error && <p className={styles.error} role="alert">{ui.error}</p>}
    {ui.message && <p role="status">{ui.message}</p>}
    {ui.loading ? <p>加载中…</p> : ui.items.length === 0 ? <div className={styles.empty}>尚未添加服务商。配置 URL、Key 与指定型号后，需在模型路由组绑定并启用，用户才能使用。</div> : <div className={styles.list}>
      {ui.items.map(item => <article key={item.id}>
        <div className={styles.row}><h2>{item.name}</h2><span data-enabled={item.enabled}>{item.enabled ? '已启用' : '已停用'}</span></div>
        <p>{protocolLabel(item.protocol)} · {item.base}</p>
        <small>API Key：{item.keyMasked} · 参考素材：{referenceLabel(item)}</small>
        {item.isMiaowu && <div className={styles.syncInfo}>
          <div className={styles.row}><strong>{item.autoSync === false ? '手动同步' : '每 30 分钟自动同步'}</strong><span>上游目录 {item.catalog?.length ?? 0} 个型号</span></div>
          <small>最近成功：{item.syncTimeLabel}</small>
          {item.syncError && <p className={styles.error}>最近同步失败（{item.syncAttemptLabel}）：{item.syncError}</p>}
          <small>同步保留已有本站计费方式和售价。新增型号需在管理分组绑定并启用；分辨率档位变更时需核对价格。</small>
        </div>}
        <div className={styles.tags}>{item.catalogModels.map(model => <span key={model.model} data-unavailable={model.unavailable} title={model.detail}>{model.model}{model.status && <b> · {model.status}</b>}</span>)}</div>
        <div className={styles.actions}>
          {item.isMiaowu && <button disabled={ui.busy} onClick={() => ui.sync(item)}>{ui.syncing === item.id ? '同步中…' : '立即同步'}</button>}
          <ModelPricing kind="video" id={item.id} name={item.name}/>
          <button disabled={ui.busy} onClick={() => ui.edit(item)}>编辑配置</button>
          <button disabled={ui.busy} onClick={() => ui.toggle(item)}>{item.enabled ? '停用' : '启用'}</button>
        </div>
      </article>)}
    </div>}
    {ui.open && <div className={styles.backdrop}><section className={styles.dialog} role="dialog" aria-modal="true" aria-label={ui.editing ? '编辑视频服务商' : '添加视频服务商'}>
      <h2>{ui.editing ? '编辑视频服务商' : '添加视频服务商'}</h2>
      <fieldset disabled={ui.busy}>
        <label>接入协议<select value={ui.form.protocol} onChange={e => ui.change('protocol', e.target.value)}>{ui.protocols.map(protocol => <option key={protocol} value={protocol}>{protocolLabel(protocol)}</option>)}</select></label>
        <label>服务商名称<input value={ui.form.name} maxLength={100} onChange={e => ui.change('name', e.target.value)} placeholder="例如：喵呜 Seedance"/></label>
        <label>API 地址<input type="url" value={ui.form.base} onChange={e => ui.change('base', e.target.value)} placeholder={ui.apiPlaceholder}/></label>
        <label>API Key<input type="password" autoComplete="new-password" value={ui.form.key} onChange={e => ui.change('key', e.target.value)} placeholder={ui.editing ? '留空保留原密钥' : '填写视频服务分组的 API Key'}/></label>
        {ui.isYihong ? <small>填写以 sk- 开头的密钥，仅在服务器端调用。参考素材由后端上传，72 小时后由易红自动清理。新增型号按接入时的文档或公开目录初始化售价：seedance2.5 super 按秒，其余按次；可在“模型价格”修改。mini-super 固定 15 秒 / 720p，最多 3 张参考图、1 段音频，音频必须配图。</small> : <>
          <label>素材公网地址（可选）<input type="url" value={ui.form.publicBase} onChange={e => ui.change('publicBase', e.target.value)} placeholder="本项目部署的 HTTPS 域名"/></label>
          <small>参考素材通过{ui.isMiaowu ? '两小时' : '一小时'}有效的签名链接提供给服务商。本机 localhost 地址不可用；未配置时可文生视频。</small>
        </>}
        {ui.isMiaowu && <div className={styles.syncSettings}>
          <label className={styles.checkbox}><input type="checkbox" checked={ui.form.autoSync !== false} onChange={e => ui.changeAutoSync(e.target.checked)}/>每 30 分钟自动同步上游模型</label>
          <small>自动获取此服务商可用的 Seedance 型号、参数与计费方式。已有本站售价保持不变，新型号需确认售价并在管理分组发布。上游已移除或需适配的型号保留记录，暂停新生成。</small>
        </div>}
        <h3>开放模型</h3>
        {ui.isMiaowu && ui.modelOptions.length === 0 && <p className={styles.catalogEmpty}>请先保存服务商，再点击“立即同步”获取此账号可用的 Seedance 模型目录。</p>}
        <div className={styles.models}>{ui.modelOptions.map(option => <label key={option.model} title={option.detail}>
          <input type="checkbox" checked={ui.form.models.includes(option.model)} disabled={option.unavailable && !ui.form.models.includes(option.model)} onChange={() => ui.select(option.model)}/>
          <span>{option.model}{option.status && <small className={styles.modelStatus}>{option.status}</small>}</span>
        </label>)}</div>
      </fieldset>
      {ui.error && <p className={styles.error} role="alert">{ui.error}</p>}
      <footer><button disabled={ui.busy} onClick={ui.close}>取消</button><button disabled={ui.busy} onClick={ui.save}>{ui.busy ? '保存中…' : '保存配置'}</button></footer>
    </section></div>}
  </section>
}
