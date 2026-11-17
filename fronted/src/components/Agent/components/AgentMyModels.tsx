import type { MyModels } from '../logic/useMyModels'
import { EFFORT_OPTIONS, FAMILY_OPTIONS, GATEWAY_OPTIONS, PERSONAL_HINT, PROTOCOL_OPTIONS, THINKING_OPTIONS, TOGGLE_OPTIONS, effectiveModelSettings, familyLabel, protocolLabel } from '../logic/myModels'
import AgentIcon from './AgentIcons'
import styles from '../styles/myModels.module.css'

// “我的模型”：在助手面板内管理本人的模型连接（地址、Key、网关预设与多个模型 ID）。
// 每个模型选择系列与中转站实际提供的接口协议，可覆盖工具 / 图片能力与思考参数。
export default function AgentMyModels({ ui }: { ui: MyModels }) {
  if (!ui.open) return null
  const form = ui.form
  return <div className={styles.overlay} role="dialog" aria-label="我的模型" aria-modal="true">
    <header className={styles.head}>
      <strong>{form ? form.connectionId ? '编辑连接' : '新增连接' : '我的模型'}</strong>
      <button type="button" className={styles.close} onClick={form ? ui.cancelForm : ui.hide} disabled={ui.busy} aria-label={form ? '返回连接列表' : '关闭我的模型'}><AgentIcon name="close" /></button>
    </header>
    <p className={styles.hint}>{PERSONAL_HINT} Key 只保存在服务器，保存后只显示打码值。</p>
    {ui.message && <p className={styles.error} role="alert">{ui.message}</p>}
    {!form ? <div className={styles.body}>
      {ui.connections === null ? <p className={styles.empty}>正在读取…</p>
        : !ui.connections.length ? <p className={styles.empty}>还没有自己的模型。新增一个连接，填写地址、Key 和模型 ID 后即可在模型菜单中选择。</p>
        : <ul className={styles.list}>{ui.connections.map(c => <li key={c.id} className={styles.connection}>
          <div className={styles.connectionHead}>
            <span><b>{c.name}</b><small>{c.base} · Key {c.keyMasked || '未配置'}</small></span>
            {ui.confirmDelete === c.id
              ? <span className={styles.actions} role="group" aria-label={`确认删除连接 ${c.name}`}><button type="button" className={styles.danger} onClick={() => void ui.removeConnection(c)} disabled={ui.busy}>删除</button><button type="button" onClick={ui.cancelDelete} autoFocus>取消</button></span>
              : <span className={styles.actions}><button type="button" onClick={() => ui.startEdit(c)} disabled={ui.busy}>编辑</button><button type="button" onClick={() => ui.askDelete(c.id)} disabled={ui.busy} aria-label={`删除连接 ${c.name}`}>删除</button></span>}
          </div>
          <div className={styles.chips}>{c.models.map(m => <span key={m.id} className={styles.chip} title={`${familyLabel(effectiveModelSettings(m).family)} · ${protocolLabel(effectiveModelSettings(m).protocol)}`}>{m.model}<small>{familyLabel(effectiveModelSettings(m).family)} · {protocolLabel(effectiveModelSettings(m).protocol)}</small></span>)}</div>
        </li>)}</ul>}
      <button type="button" className={styles.primary} onClick={ui.startNew} disabled={ui.busy}><AgentIcon name="plus" />新增连接</button>
    </div>
      : <form className={styles.body} onSubmit={ui.submit}>
        <label className={styles.field}><span>连接名称</span><input value={form.name} onChange={e => ui.setField('name', e.target.value)} maxLength={60} placeholder="例如：我的中转站" required /></label>
        <label className={styles.field}><span>API 地址</span><input value={form.base} onChange={e => ui.setField('base', e.target.value)} placeholder="https://api.example.com/v1" inputMode="url" required /></label>
        <label className={styles.field}><span>API Key</span><input type="password" value={form.key} onChange={e => ui.setField('key', e.target.value)} autoComplete="off" placeholder={form.connectionId ? `已配置 ${form.keyMasked || ''}，留空保持不变` : 'sk-…'} /></label>
        <label className={styles.field}><span>网关兼容</span><select value={form.gateway} onChange={e => ui.setField('gateway', e.target.value)}>{GATEWAY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
        <div className={styles.rows} role="group" aria-label="模型">
          {form.rows.map((row, index) => <fieldset key={row.id ?? `new-${index}`} className={styles.row}>
            <legend>模型 {index + 1}</legend>
            <label className={styles.field}><span>模型 ID</span><input value={row.model} onChange={e => ui.setRow(index, 'model', e.target.value)} placeholder="例如 deepseek-v4-pro、gpt-6-astra、claude-opus-5-5" required /></label>
            <div className={styles.grid}>
              <label className={styles.field}><span>模型系列</span><select value={row.family} onChange={e => ui.setRow(index, 'family', e.target.value)}>{FAMILY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
              <label className={styles.field}><span>实际协议</span><select value={row.protocol} onChange={e => ui.setRow(index, 'protocol', e.target.value)}>{PROTOCOL_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
              <label className={styles.field}><span>工具调用</span><select value={row.tools} onChange={e => ui.setRow(index, 'tools', e.target.value)}>{TOGGLE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
              <label className={styles.field}><span>图片输入</span><select value={row.vision} onChange={e => ui.setRow(index, 'vision', e.target.value)}>{TOGGLE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
              <label className={styles.field}><span>思考强度</span><select value={row.effort} onChange={e => ui.setRow(index, 'effort', e.target.value)}>{EFFORT_OPTIONS.map(o => <option key={o} value={o}>{o || '默认'}</option>)}</select></label>
              <label className={styles.field}><span>思考模式</span><select value={row.thinking} onChange={e => ui.setRow(index, 'thinking', e.target.value)}>{THINKING_OPTIONS.map(o => <option key={o} value={o}>{o || '默认'}</option>)}</select></label>
              {row.thinking === 'enabled' && <label className={styles.field}><span>思考预算</span><input type="number" inputMode="numeric" min={1024} max={200000} step={1024} value={row.thinkingBudget} placeholder="1024 以上" onChange={e => ui.setRow(index, 'thinkingBudget', e.target.value)} /></label>}
            </div>
            {form.rows.length > 1 && <button type="button" className={styles.remove} onClick={() => ui.removeRow(index)}>移除这个模型</button>}
          </fieldset>)}
          <button type="button" className={styles.secondary} onClick={ui.addRow}><AgentIcon name="plus" />再添加一个模型 ID</button>
        </div>
        <p className={styles.note}>协议按中转站实际提供的接口选择，不按模型名称推断：例如中转站以 Chat Completions 提供 Claude 时选 Chat Completions。不支持工具的模型在助手中只能问答。</p>
        <div className={styles.footer}>
          <button type="button" onClick={ui.cancelForm} disabled={ui.busy}>取消</button>
          <button type="submit" className={styles.primary} disabled={ui.busy}>{ui.busy ? '正在保存…' : '保存并使用'}</button>
        </div>
      </form>}
  </div>
}
