import Drawer from '../../../components/Drawer'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import ModelPricing from '../../../components/ModelPricing'
import StatusPill from '../../../components/StatusPill'
import { usePermissions } from '../../../hooks/usePermissions'
import ui from '../../../styles/ui.module.css'
import { useTextProviders } from './logic/useTextProviders'
import { EFFORT_OPTIONS, FAMILY_OPTIONS, GATEWAY_OPTIONS, PROTOCOL_OPTIONS, THINKING_OPTIONS, TOGGLE_OPTIONS, protocolLabel, toggleOf } from './logic/textSettings'
import styles from './styles/textProviders.module.css'

export default function TextModelsPage() {
  const view = useTextProviders()
  const { can } = usePermissions()
  return <section className={styles.page} aria-labelledby="text-providers-title">
    <div className={styles.head}>
      <div><h2 id="text-providers-title">文本服务商</h2><p>配置文本接口地址、Key 与模型；按上游实际提供的接口选择模型系列与协议（Chat Completions、Responses、Anthropic Messages）</p></div>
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
          <div className={styles.tags}>{item.models.map(model => { const e = item.effective?.[model]; return <span key={model} title={e?.error || ''} data-error={!!e?.error}>{model}{e && <small>{protocolLabel(e.protocol)}{e.tools ? ' · 工具' : ' · 仅问答'}{e.vision ? ' · 图片' : ''}{e.error ? ' · 配置无效' : ''}</small>}</span> })}</div>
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
          <div className={styles.settings} role="group" aria-label="服务商默认">
            <label>默认模型系列<select value={view.form.settings.family ?? ''} onChange={(event) => view.changeDefault('family', event.target.value)}>{FAMILY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
            <label>默认接口协议<select value={view.form.settings.protocol ?? ''} onChange={(event) => view.changeDefault('protocol', event.target.value)}>{PROTOCOL_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
            <label>网关兼容<select value={view.form.settings.gateway ?? ''} onChange={(event) => view.changeDefault('gateway', event.target.value)}>{GATEWAY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
          </div>
          <small>协议按上游实际接口选择，不按域名或型号名称推断；未选择时保持原有规则（Anthropic 官方地址走 Messages，其余走 Chat Completions）。同一地址和 Key 可为不同型号选择不同系列与协议。</small>
          {view.formModels.map(model => { const m = view.form.modelSettings[model] ?? {}; return <fieldset key={model} className={styles.modelSettings}>
            <legend>{model}</legend>
            <label>系列<select value={m.family ?? ''} onChange={(event) => view.changeModel(model, 'family', event.target.value)}>{FAMILY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
            <label>协议<select value={m.protocol ?? ''} onChange={(event) => view.changeModel(model, 'protocol', event.target.value)}>{PROTOCOL_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
            <label>工具<select value={toggleOf(m.tools)} onChange={(event) => view.changeModel(model, 'tools', event.target.value)}>{TOGGLE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
            <label>图片<select value={toggleOf(m.vision)} onChange={(event) => view.changeModel(model, 'vision', event.target.value)}>{TOGGLE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
            <label>思考强度<select value={m.effort ?? ''} onChange={(event) => view.changeModel(model, 'effort', event.target.value)}>{EFFORT_OPTIONS.map(o => <option key={o} value={o}>{o || '默认'}</option>)}</select></label>
            <label>思考模式<select value={m.thinking ?? ''} onChange={(event) => view.changeModel(model, 'thinking', event.target.value)}>{THINKING_OPTIONS.map(o => <option key={o} value={o}>{o || '默认'}</option>)}</select></label>
            {m.thinking === 'enabled' && <label>思考预算<input type="number" inputMode="numeric" min={1024} max={200000} step={1024} value={m.thinkingBudget ?? ''} placeholder="1024 以上" onChange={(event) => view.changeModel(model, 'thinkingBudget', event.target.value)} /></label>}
          </fieldset> })}
        </fieldset>
        {view.error && <p className={styles.error} role="alert">{view.error}</p>}
      </div>
    </Drawer>}
  </section>
}
