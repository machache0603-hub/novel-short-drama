import Drawer from '../../../components/Drawer'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import ModelPricing from '../../../components/ModelPricing'
import StatusPill from '../../../components/StatusPill'
import { usePermissions } from '../../../hooks/usePermissions'
import ui from '../../../styles/ui.module.css'
import { useTextProviders } from './logic/useTextProviders'
import styles from './styles/textProviders.module.css'

export default function TextModelsPage() {
  const view = useTextProviders()
  const { can } = usePermissions()
  return <section className={styles.page} aria-labelledby="text-providers-title">
    <div className={styles.head}>
      <div><h2 id="text-providers-title">文本服务商</h2><p>管理员配置 OpenAI 兼容文本接口，默认提供 DeepSeek 模型</p></div>
      <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={view.create} disabled={view.loading || view.busy || !can('providers.edit')}><Icon name="plus" size={15} />添加服务商</button>
    </div>
    <p className={ui.notice}>API 地址和 Key 只保存在后端。服务商保存后默认停用；启用后还需到“模型分组”创建并启用文本路由组，用户端才会看到分组名称。已有工作流仍使用它保存的模型引用。</p>
    {view.error && <ErrorBanner message={view.error} />}
    {view.message && <p className={ui.success} role="status">{view.message}</p>}
    {view.loading ? <EmptyState kind="loading" title="正在读取文本服务商…" />
      : view.items.length === 0 ? <EmptyState title="尚未添加文本服务商" description="点击“添加服务商”配置 DeepSeek 的 API 地址、Key 和模型 ID。" />
        : <div className={styles.list}>{view.items.map(item => <article key={item.id}>
          <div className={styles.row}><h3>{item.name}</h3><StatusPill tone={item.enabled ? 'success' : 'neutral'}>{item.enabled ? '已启用' : '已停用'}</StatusPill></div>
          <p className={styles.base}>{item.base}</p>
          <small>API Key：{item.keyMasked || '未配置'}</small>
          <div className={styles.tags}>{item.models.map(model => <span key={model}>{model}</span>)}</div>
          <div className={styles.actions}>
            <ModelPricing kind="text" id={item.id} name={item.name} />
            <button type="button" disabled={view.busy || !can('providers.edit')} onClick={() => view.edit(item)}>编辑配置</button>
            <button type="button" disabled={view.busy || !can('providers.toggle')} onClick={() => view.toggle(item)}>{item.enabled ? '停用' : '启用'}</button>
          </div>
        </article>)}</div>}
    {view.open && <Drawer
      title={view.editing ? '编辑文本服务商' : '添加文本服务商'}
      titleId="text-provider-form-title"
      eyebrow="服务商与价格 · 文本"
      onDismiss={view.close}
      closeLabel="关闭服务商表单"
      busy={view.busy}
      footer={<><button type="button" className={ui.btn} disabled={view.busy} onClick={view.close}>取消</button><button type="button" className={`${ui.btn} ${ui.primary}`} disabled={view.busy} onClick={view.save}>{view.busy ? '保存中…' : '保存配置'}</button></>}
    >
      <div className={styles.form}>
        <fieldset disabled={view.busy}>
          <label>服务商名称<input value={view.form.name} maxLength={100} onChange={(event) => view.change('name', event.target.value)} placeholder="DeepSeek" /></label>
          <label>API 地址<input type="url" value={view.form.base} onChange={(event) => view.change('base', event.target.value)} placeholder="https://api.deepseek.com/v1" /></label>
          <label>API Key<input type="password" autoComplete="new-password" value={view.form.key} onChange={(event) => view.change('key', event.target.value)} placeholder={view.editing ? '留空保留原密钥' : '填写 DeepSeek API Key'} /></label>
          <label>模型 ID（逗号分隔）<input value={view.modelsText} onChange={(event) => view.setModelsText(event.target.value)} placeholder="deepseek-chat" /></label>
          <small>只填写你已开通的模型 ID。当前常用 DeepSeek 型号：</small>
          <div className={styles.suggestions}>{view.availableModels.map((model) => <button key={model} type="button" onClick={() => view.addModel(model)}>{model}</button>)}</div>
        </fieldset>
        {view.error && <p className={styles.error} role="alert">{view.error}</p>}
      </div>
    </Drawer>}
  </section>
}
