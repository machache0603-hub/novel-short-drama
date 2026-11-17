import type { ApiAccessController } from '../logic/useApiAccess'
import styles from '../styles/apiAccess.module.css'
import { descriptionText } from '../../../utils/billing'

interface Props { ui: ApiAccessController }

export default function ApiIntegrationGuide({ ui }: Props) {
  return <section className={styles.guide} aria-labelledby="api-guide-title">
    <header className={styles.sectionHeader}><div><span className={styles.eyebrow}>INTEGRATION GUIDE</span><h2 id="api-guide-title">接入你的应用</h2><p>模型 ID 与素材格式由本站统一维护，更换上游时保持调用方式稳定。</p></div><a href="#/docs?topic=public-api">完整接入指南 ↗</a></header>
    <div className={styles.guideIntro}>
      <h3>先配置调用端环境变量</h3>
      <p>将创建的密钥保存为 <code>VIDEO_API_KEY</code>。下面示例通过 <code>Authorization: Bearer $VIDEO_API_KEY</code> 鉴权，不包含你的真实密钥。</p>
      <label>示例使用的公开模型
        <select value={ui.selectedModel?.id ?? ''} onChange={event => ui.selectModel(event.target.value)} disabled={ui.loading || !ui.models.length}>
          {!ui.models.length && <option value="">暂无可用模型</option>}
          {ui.models.map(model => <option key={model.id} value={model.id}>{model.name} · {model.id}{model.priceDescription && ` · ${model.priceDescription.label}`}</option>)}
        </select>
      </label>
      {ui.selectedModel && <p className={styles.note}>计费：{descriptionText(ui.selectedModel.priceDescription)}</p>}
      {ui.modelError && <p role="alert" className={styles.error}>模型读取失败：{ui.modelError}</p>}
      {!ui.loading && !ui.models.length && !ui.modelError && <p className={styles.note}>管理员尚未发布可用模型，请联系管理员开通 Seedance 模型映射。</p>}
      {ui.selectedModel && <details className={styles.capabilities}>
        <summary>查看 {ui.selectedModel.name} 的当前参数能力</summary>
        {ui.capabilities.length ? <><p>每项为一组完整参数范围。同一模式有多项时，请选择其中一组，不要混用不同组的上限。</p>{ui.capabilities.map(mode => <article key={mode.id}><strong>{mode.name}</strong><p>{mode.duration} · {mode.resolutions}</p>{mode.ratios && <p>画幅：{mode.ratios}</p>}<p>{mode.references} · {mode.prompt}</p></article>)}</> : <p>请通过 GET /v1/models 查看此模型返回的 capabilities 参数。</p>}
      </details>}
    </div>
    {ui.copyError && <p role="alert" className={styles.error}>{ui.copyError}</p>}
    <div className={styles.exampleGrid}>
      {ui.examples.map(example => <article key={example.id} className={styles.example}>
        <header><h3>{example.title}</h3><button type="button" aria-label={`复制${example.title}`} onClick={() => ui.copyExample(example.id, example.code)}>{ui.copiedExample === example.id ? '已复制' : '复制'}</button></header>
        <div className={styles.endpoint}><b>{example.method}</b><code>{example.path}</code></div>
        <p>{example.help}</p>
        <pre tabIndex={0} aria-label={example.title}><code>{example.code}</code></pre>
      </article>)}
    </div>
    <article className={styles.media}>
      <header><h3>统一的图片、视频和音频参考</h3><button type="button" onClick={() => ui.copyExample('media', ui.mediaExample)}>{ui.copiedExample === 'media' ? '已复制' : '复制素材示例'}</button></header>
      <p>将 <code>media</code> 数组放在创建视频的 JSON 中。每项用 <code>file_id</code> 或公网 HTTPS <code>url</code> 二选一，所选模型需要支持对应素材类型。</p>
      <pre tabIndex={0} aria-label="统一素材示例"><code>{ui.mediaExample}</code></pre>
      <p>首尾帧分别使用 <code>first_frame</code>、<code>last_frame</code>，尾帧必须搭配首帧，且不能混用 reference_*。图片、音频、视频的数量与大小限制详见模型能力和接入指南。</p>
    </article>
    <footer className={styles.guideFooter}><p>请求按本站售价计费，并使用当前账号余额。不要因为等待较久而重新创建任务；请保留原任务 ID 查询或排查。</p><a href="/v1/openapi.json" target="_blank" rel="noreferrer">下载 OpenAPI 规范 ↗</a></footer>
  </section>
}
