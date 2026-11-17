import type { useTextProviders } from '../logic/useTextProviders'
import { CONNECTION_PRESETS } from '../logic/providerSetup'
import { GATEWAY_OPTIONS, PROTOCOL_OPTIONS } from '../logic/textSettings'
import TextExecutionFields from './TextExecutionFields'
import styles from '../styles/providerSetup.module.css'

interface Props { view: ReturnType<typeof useTextProviders> }
export default function ProviderConnection({ view }: Props) {
  return <section aria-label="连接配置" className={styles.connection}>
    <div className={styles.sectionHead}><div><h3>选择模型系列</h3><p>官方与中转站均可接入，URL 和 Key 由你提供。</p></div></div>
    <div className={styles.presets} role="group" aria-label="模型系列预设">{CONNECTION_PRESETS.map(preset => <button key={preset.id} type="button" className={styles.preset} aria-pressed={view.form.settings.family === preset.family} onClick={() => view.choosePreset(preset.id)}><strong>{preset.label}</strong><small>{preset.detail}</small></button>)}</div>
    <div className={styles.fields}>
      <label>服务商名称<input value={view.form.name} maxLength={100} onChange={event => view.change('name', event.target.value)} placeholder="如：我的 OpenAI 线路" /></label>
      <label>接口协议<select value={view.form.settings.protocol ?? ''} onChange={event => view.changeDefault('protocol', event.target.value)}>{PROTOCOL_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
    </div>
    <label>API 地址<input type="url" autoComplete="off" value={view.form.base} onChange={event => view.change('base', event.target.value)} placeholder="https://api.example.com/v1" /><small>填写 API 根地址，支持官方地址或中转站地址。根域名会补全 /v1。</small></label>
    <label>API Key<input type="password" autoComplete="new-password" value={view.form.key} onChange={event => view.change('key', event.target.value)} placeholder={view.editing ? '留空使用原密钥；修改地址后需重新填写' : '填写上游 API Key'} /><small>保存后只返回打码值，不写入浏览器存储。</small></label>
    <label>接入来源<select value={view.form.settings.gateway ?? ''} onChange={event => view.changeDefault('gateway', event.target.value)}>{GATEWAY_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select><small>中转站按实际开放的协议选择。Sub2API 的 Messages 使用 Bearer 鉴权；标准 Messages 使用 x-api-key。</small></label>
    <details className={styles.advanced}><summary>高级执行设置（可选）</summary><TextExecutionFields model="" value={view.form.executionSettings} onChange={view.changeExecution} /><p>输出上限、工具能力独立于价格，切换计价方式不会清除。</p></details>
  </section>
}
