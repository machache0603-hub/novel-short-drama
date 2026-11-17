import Drawer from '../../../components/Drawer'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import ModelPricing from '../../../components/ModelPricing'
import StatusPill from '../../../components/StatusPill'
import { usePermissions } from '../../../hooks/usePermissions'
import ui from '../../../styles/ui.module.css'
import { useTextProviders } from './logic/useTextProviders'
import { protocolLabel } from './logic/textSettings'
import ProviderConnection from './components/ProviderConnection'
import ProviderModels from './components/ProviderModels'
import ProviderPricing from './components/ProviderPricing'
import styles from './styles/textProviders.module.css'
import setup from './styles/providerSetup.module.css'

export default function TextModelsPage() {
  const view = useTextProviders()
  const { can } = usePermissions()
  return <section className={styles.page} aria-labelledby="text-providers-title">
    <div className={styles.head}>
      <div><h2 id="text-providers-title">文本服务商</h2><p>选择系列与协议，填写 URL 和 Key，获取模型并逐个设置计价方式。</p></div>
      <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={view.create} disabled={view.loading || view.busy || !can('providers.edit')}><Icon name="plus" size={15} />添加服务商</button>
    </div>
    <p className={ui.notice}>接入与计费可在同一处完成。新型号自动建立单渠道分组，未定价不会外呼；已有型号的分组、售价和渠道不会被自动覆盖。</p>
    {view.error && !view.open && <ErrorBanner message={view.error} />}
    {view.message && !view.open && <p className={ui.success} role="status">{view.message}</p>}
    {view.loading ? <EmptyState kind="loading" title="正在读取文本服务商…" /> : view.items.length === 0 ? <EmptyState title="尚未添加文本服务商" description="支持 OpenAI、Anthropic、DeepSeek 和兼容接口。填写 URL 和 Key 后可读取模型目录。" /> : <div className={styles.list}>{view.items.map(item => <article key={item.id}>
      <div className={styles.row}><h3>{item.name}</h3><StatusPill tone={item.enabled ? 'success' : 'neutral'}>{item.enabled ? '已启用' : '已停用'}</StatusPill></div>
      <p className={styles.base}>{item.base}</p><small>API Key：{item.keyMasked || '未配置'}</small>
      <div className={styles.tags}>{item.models.map(model => <span key={model} title={item.effective?.[model]?.error || ''} data-error={!!item.effective?.[model]?.error}>{model}{item.effective?.[model] && <small>{protocolLabel(item.effective[model].protocol)}{item.effective[model].tools ? ' · 工具' : ' · 仅问答'}{item.effective[model].vision ? ' · 图片' : ''}{item.effective[model].error ? ' · 配置无效' : ''}</small>}</span>)}</div>
      <div className={styles.actions}>
        <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={() => view.manage(item)}>模型与计费</button>
        <button type="button" disabled={view.busy || !can('providers.edit')} onClick={() => view.edit(item)}>编辑配置</button>
        <button type="button" disabled={view.busy || !can('providers.toggle')} onClick={() => view.toggle(item)}>{item.enabled ? '停用' : '启用'}</button>
        <details className={setup.more}><summary>更多</summary><ModelPricing kind="text" id={item.id} name={item.name} /></details>
      </div>
    </article>)}</div>}
    {view.open && <Drawer title={view.editing ? '编辑文本服务商' : '添加文本服务商'} titleId="text-provider-form-title" eyebrow="服务商与价格 · 文本" size="xl" onDismiss={view.close} closeLabel="关闭服务商表单" busy={view.busy} footer={view.step === 'pricing' ? <button type="button" className={ui.btn} disabled={view.busy} onClick={view.close}>完成</button> : <>
      <button type="button" className={ui.btn} disabled={view.busy} onClick={view.close}>取消</button>
      {view.step === 'connection' ? <><button type="button" className={ui.btn} disabled={view.busy || view.fetching} onClick={() => view.setStep('models')}>手动填写模型</button><button type="button" className={`${ui.btn} ${ui.primary}`} disabled={view.busy || view.fetching || !can('providers.sync')} onClick={view.fetchModels}>{view.fetching ? '正在获取…' : '获取模型并继续'}</button></> : <>
        <button type="button" className={ui.btn} disabled={view.busy || !can('providers.edit')} onClick={view.saveOnly}>仅保存连接</button>
        <button type="button" className={`${ui.btn} ${ui.primary}`} disabled={view.busy || view.fetching || !view.formModels.length || !can('providers.edit') || !can('providers.toggle') || !can('routes.edit') || !can('routes.toggle')} onClick={view.saveAndSetup}>{view.busy ? '正在接入…' : '保存并接入所选模型'}</button>
      </>}
    </>}>
      <div className={`${styles.form} ${setup.form}`}>
        <nav className={setup.steps} aria-label="服务商配置步骤"><button type="button" aria-current={view.step === 'connection' ? 'step' : undefined} disabled={view.busy} onClick={() => view.setStep('connection')}>1 连接配置</button><button type="button" aria-current={view.step === 'models' ? 'step' : undefined} disabled={view.busy} onClick={() => view.setStep('models')}>2 选择模型</button><button type="button" aria-current={view.step === 'pricing' ? 'step' : undefined} disabled={view.busy || !view.setupProvider} onClick={() => view.setStep('pricing')}>3 计价设置</button></nav>
        {view.error && <ErrorBanner message={view.error} />}
        {view.catalogError && <ErrorBanner message={view.catalogError} />}
        {view.message && <p className={ui.success} role="status">{view.message}</p>}
        {view.step === 'pricing' && view.setupProvider ? <ProviderPricing provider={view.setupProvider} onChanged={view.providerChanged} disabled={view.busy} /> : <fieldset disabled={view.busy}>
          {view.step === 'connection' ? <ProviderConnection view={view} /> : <ProviderModels view={view} />}
        </fieldset>}
      </div>
    </Drawer>}
  </section>
}
