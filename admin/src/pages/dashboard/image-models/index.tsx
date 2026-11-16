import Drawer from '../../../components/Drawer'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import ModelPricing from '../../../components/ModelPricing'
import StatusPill from '../../../components/StatusPill'
import { usePermissions } from '../../../hooks/usePermissions'
import ui from '../../../styles/ui.module.css'
import { useImageProviders } from './logic/useImageProviders'
import { imageModelCapabilitiesLabel } from './logic/imageModelCapabilities'
import { referenceLimitSummary } from './logic/referenceLimits'
import ReferenceLimitsSection from './components/ReferenceLimitsSection'
import styles from './styles/imageProviders.module.css'

export default function ImageModelsPage() {
  const view = useImageProviders()
  const { can } = usePermissions()
  return <section className={styles.page} aria-labelledby="image-providers-title">
    <div className={styles.head}>
      <div><h2 id="image-providers-title">图片服务商</h2><p>GPT Image / Gemini · 异步任务与同步图片接口</p></div>
      <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={view.create} disabled={view.loading || view.busy || !can('providers.edit')}><Icon name="plus" size={15} />添加服务商</button>
    </div>
    <p className={ui.notice}>统一异步图片任务支持 gpt-image-2、b/gpt-image-2、gpt-image-2.5-flare、gpt-image-2.5-sunburst 和 Gemini Preview / Plus / Lite 共 9 个型号，均可文生图和参考图编辑。Lite 固定 1K，其余支持 1K / 2K / 4K；本站每次生成一张，参考图默认最多 14 张，可按服务商调整。按服务分组配置地址与 Key，再获取并选择已获授权的型号。xuetianai 同步接口仍使用 gpt-image-2。</p>
    {view.error && <ErrorBanner message={view.error} />}
    {view.message && <p className={ui.success} role="status">{view.message}</p>}
    {view.loading ? <EmptyState kind="loading" title="正在读取图片服务商…" />
      : view.items.length === 0 ? <EmptyState title="尚未添加服务商" description="配置 URL、Key 与指定型号后，需在模型路由组绑定并启用，用户才能使用。" />
        : <div className={styles.list}>{view.items.map(item => <article key={item.id}>
          <div className={styles.row}><h3>{item.name}</h3><StatusPill tone={item.enabled ? 'success' : 'neutral'}>{item.enabled ? '已启用' : '已停用'}</StatusPill></div>
          <p className={styles.base}>{item.base}</p>
          <small>{item.protocol === 'xuetianai' ? 'xuetianai · 按型号设置本站售价' : '异步图片任务 API'} · API Key：{item.keyMasked}</small>
          <p className={styles.limitSummary}>{referenceLimitSummary(item)}</p>
          <div className={styles.tags}>{item.models.map(model => <span key={model}>{model}</span>)}</div>
          <div className={styles.actions}>
            <ModelPricing kind="image" id={item.id} name={item.name} onConfigureModels={() => view.edit(item)} />
            <button type="button" disabled={view.busy || !can('providers.edit')} onClick={() => view.edit(item)}>编辑配置</button>
            <button type="button" disabled={view.busy || !can('providers.toggle')} onClick={() => view.toggle(item)}>{item.enabled ? '停用' : '启用'}</button>
          </div>
        </article>)}</div>}
    {view.open && <Drawer
      title={view.editing ? '编辑图片服务商' : '添加图片服务商'}
      titleId="image-provider-form-title"
      eyebrow="服务商与价格 · 图片"
      onDismiss={view.close}
      closeLabel="关闭服务商表单"
      busy={view.busy}
      size="lg"
      footer={<>
        {view.saveIssue && <p id="image-provider-save-issue" className={`${styles.protocolHint} ${styles.footHint}`} role="status">{view.saveIssue}</p>}
        <button type="button" className={ui.btn} disabled={view.busy} onClick={view.close}>取消</button>
        <button type="button" className={`${ui.btn} ${ui.primary}`} disabled={view.busy || Boolean(view.saveIssue)} aria-describedby={view.saveIssue ? 'image-provider-save-issue' : undefined} onClick={view.save}>{view.busy ? '保存中…' : '保存配置'}</button>
      </>}
    >
      <div className={styles.form}>
        <fieldset disabled={view.busy}>
          <label>接入协议<select value={view.form.protocol} onChange={e => view.protocol(e.target.value)}><option value="image-tasks">统一异步图片任务 API</option><option value="xuetianai">xuetianai · 同步图片生成</option></select></label>
          <label>服务商名称<input value={view.form.name} maxLength={100} onChange={e => view.change('name', e.target.value)} placeholder="例如：图片生成服务" /></label>
          <label>API 地址<input type="url" value={view.form.base} onChange={e => view.change('base', e.target.value)} placeholder="https://你的服务商域名" /></label>
          <label>API Key<input type="password" autoComplete="new-password" value={view.form.key} onChange={e => view.change('key', e.target.value)} placeholder={view.editing ? '留空保留原密钥' : '填写图片服务分组的 API Key'} /></label>
          <div className={styles.billingSections}>
            <section className={styles.billingCard} aria-label="上游价格与计费方式">
              <div className={styles.billingHeading}><h3>上游价格与计费方式</h3><span>服务商收取</span></div>
              {view.discovered !== null ? <p>{view.pricingNotice} 每个型号的计费方式见下方查询结果。</p> : <><strong className={styles.price}>以上游结算为准</strong><p>按模型、尺寸档位及服务分组计费</p><small>保存账号后，在“模型价格”中实时获取上游报价。未获取时不显示参考金额。</small></>}
              {view.error && <button type="button" disabled={view.busy} onClick={view.refresh}>刷新服务商列表</button>}
            </section>
            <section className={styles.billingCard} aria-label="本站收费设置">
              <div className={styles.billingHeading}><h3>本站收费设置</h3><span>用户余额扣费</span></div>
              <p>保存账号后，点击服务商卡片上的“模型价格”，按指定型号设置本站售价。</p>
              <small>Gemini 按成功生成次数设置售价；异步 GPT Image 可选按次或实际输入、输出 Token 定价。无法获取上游参考价时仍能设置本站售价。</small>
            </section>
          </div>
          {view.form.protocol === 'xuetianai' && <p className={styles.protocolHint}>API 地址支持 https://xuetianai.com 或 /v1。接口不返回单次账单和 token；超时 / 504 不自动重发，费用需核对。4K 方图实际为 2880×2880。</p>}
          <ReferenceLimitsSection protocol={view.form.protocol} draft={view.limits} onChange={view.changeLimit} onReset={view.resetLimits} />
          <small>参考图由后端用 Base64 上传，无需配置公网素材地址。每次生成一张图片，保留块内历史。</small>
          <div className={styles.billingHeading}><h3>上游模型与计费</h3><button type="button" onClick={view.discover} disabled={view.busy || !view.form.base}>{view.busy ? '处理中…' : '获取模型与计费'}</button></div>
          <small>使用当前 URL 和 Key 查询 /v1/models；编辑时 Key 留空使用已保存密钥。获取不会生成图片或自动开放型号。</small>
          {view.discovered !== null && <section className={styles.discovery} aria-label="上游返回的全部模型">
            <p>上游返回 {view.discovered.length} 个型号 · {view.fetchedAt}</p>
            <p>{view.pricingNotice}</p>
            {view.discovered.length === 0 ? <p>上游返回空列表</p> : view.discovered.map(model => <label key={model.id}>
              <input type="checkbox" disabled={!model.supported} checked={model.supported && view.form.models.includes(model.id)} onChange={() => view.select(model.id)} />
              <span>{model.id}</span>
              <small>{model.supported ? '当前协议可执行' : '上游已返回 · 当前图片协议暂未接入'}</small>
              {model.capabilities && <small>{imageModelCapabilitiesLabel(model)}</small>}
              {model.pricing ? <><small>{model.pricing.mode === 'per_request' ? `按次计费 · 基础价 ${model.pricing.basePrice ?? '未提供'} / 次（上游原值）` : model.pricing.mode === 'usage_ratio' ? `按用量倍率计费 · 模型倍率 ${model.pricing.modelRatio ?? '未提供'} · 输出倍率 ${model.pricing.completionRatio ?? '未提供'}` : '上游计费方式暂未识别'}</small>{!!model.pricing.groups?.length && <small>可用分组：{model.pricing.groups.join('、')}</small>}</> : <small>上游未提供此型号的计费信息</small>}
            </label>)}
          </section>}
          {view.missingConfiguredModels.length > 0 && <section className={styles.discovery} aria-label="本次未返回的已配置型号">
            <p>以下型号已配置，但本次上游未返回。默认保留，不代表当前 Key 可调用；请核对上游权限，确认不再使用后可取消勾选。</p>
            {view.missingConfiguredModels.map(model => <label key={model}><input type="checkbox" checked={view.form.models.includes(model)} onChange={() => view.select(model)} /><span>{model}</span><small>已配置 · 本次上游未返回</small></label>)}
          </section>}
          {view.discovered === null && view.editing && view.form.models.length > 0 && <section className={styles.discovery} aria-label="保留的已配置型号">
            <p>保留以下已配置型号。仅修改名称、参考图限制等配置时可直接保存；更改接入协议、API 地址或密钥后需重新获取模型。</p>
            <div className={styles.tags}>{view.form.models.map(model => <span key={model}>{model}</span>)}</div>
          </section>}
          {view.discovered === null && !view.editing && <p className={styles.protocolHint}>填写 URL 和 Key 后点击“获取模型与计费”，再手动勾选需要开放的型号。不会默认添加任何模型。</p>}
        </fieldset>
        {view.error && <p className={styles.error} role="alert">{view.error}</p>}
      </div>
    </Drawer>}
  </section>
}
