import type { MyModels } from '../logic/useMyModels'
import { EFFORT_OPTIONS, FAMILY_OPTIONS, GATEWAY_OPTIONS, PERSONAL_HINT, PROTOCOL_OPTIONS, PROVIDERS, THINKING_OPTIONS, TOGGLE_OPTIONS, effectiveModelSettings, familyLabel, protocolLabel } from '../logic/myModels'
import AgentIcon from './AgentIcons'
import AgentReferencePrice from './AgentReferencePrice'
import styles from '../styles/myModels.module.css'

// 设置页的“我的模型”：管理本人的模型连接（地址、Key、网关预设与多个模型 ID），保存后出现在输入区的模型菜单。
// 每个模型选择系列与中转站实际提供的接口协议，可覆盖工具 / 图片能力与思考参数。
export default function AgentMyModels({ ui }: { ui: MyModels }) {
  const form = ui.form
  if (!form) return <div className={styles.page}>
    <div className={styles.intro}><AgentIcon name="models" /><p>{PERSONAL_HINT} Key 只保存在服务器，保存后只显示打码值。</p></div>
    {ui.message && <p className={styles.error} role="alert">{ui.message}</p>}
    <div className={styles.sectionHead}>
      <h4>模型连接{ui.connections?.length ? <span>{ui.connections.length}</span> : null}</h4>
      <button type="button" className={styles.primary} onClick={ui.startNew} disabled={ui.busy}><AgentIcon name="plus" />新增连接</button>
    </div>
    {ui.connections === null ? <p className={styles.empty}>正在读取…</p>
      : !ui.connections.length ? <div className={styles.emptyCard}><AgentIcon name="models" /><p>还没有自己的模型。新增一个连接，填写地址、Key 和模型 ID 后即可在模型菜单中选择。</p></div>
      : <ul className={styles.list}>{ui.connections.map(c => <li key={c.id} className={styles.connection}>
        <div className={styles.connectionHead}>
          <span className={styles.connectionMark} aria-hidden="true">{Array.from(c.name)[0] ?? '模'}</span>
          <span className={styles.connectionText}><b>{c.name}</b><small>{c.base}</small><small>Key {c.keyMasked || '未配置'}</small></span>
          {ui.confirmDelete === c.id
            ? <span className={styles.actions} role="group" aria-label={`确认删除连接 ${c.name}`}><button type="button" className={styles.danger} onClick={() => void ui.removeConnection(c)} disabled={ui.busy}>删除</button><button type="button" onClick={ui.cancelDelete} autoFocus>取消</button></span>
            : <span className={styles.actions}><button type="button" onClick={() => ui.startEdit(c)} disabled={ui.busy}><AgentIcon name="pencil" />编辑</button><button type="button" className={styles.iconOnly} onClick={() => ui.askDelete(c.id)} disabled={ui.busy} aria-label={`删除连接 ${c.name}`} title="删除连接"><AgentIcon name="trash" /></button></span>}
        </div>
        <div className={styles.chips}>{c.models.map(m => <span key={m.id} className={styles.chip} title={`${familyLabel(effectiveModelSettings(m).family)} · ${protocolLabel(effectiveModelSettings(m).protocol)}`}><b>{m.model}</b><small>{familyLabel(effectiveModelSettings(m).family)} · {protocolLabel(effectiveModelSettings(m).protocol)}</small></span>)}</div>
      </li>)}</ul>}
  </div>
  return <form className={styles.page} onSubmit={ui.submit}>
    <div className={styles.formHead}>
      <button type="button" className={styles.back} onClick={ui.cancelForm} disabled={ui.busy} aria-label="返回连接列表"><AgentIcon name="chevron" />连接列表</button>
      <h4>{form.connectionId ? '编辑连接' : '新增连接'}</h4>
    </div>
    {ui.message && <p className={styles.error} role="alert">{ui.message}</p>}
    <section className={styles.card} aria-label="模型服务商">
      <h5><span className={styles.step}>1</span>选择模型服务商</h5>
      <div className={styles.providers} role="radiogroup" aria-label="模型服务商">
        {PROVIDERS.map(p => <button key={p.id} type="button" role="radio" aria-checked={form.provider === p.id} className={styles.provider} onClick={() => ui.pickProvider(p.id)} title={p.base || p.hint}>
          <span className={styles.providerMark} aria-hidden="true">{p.mark}</span>
          <span className={styles.providerText}><b>{p.label}</b><small>{p.hint}</small></span>
        </button>)}
      </div>
    </section>
    {form.provider && <>
      <section className={styles.card} aria-label="连接信息">
        <h5><span className={styles.step}>2</span>填写地址与 Key</h5>
        <div className={styles.grid}>
          <label className={styles.field}><span>连接名称</span><input value={form.name} onChange={e => ui.setField('name', e.target.value)} maxLength={60} placeholder="例如：我的中转站" required /></label>
          <label className={styles.field}><span>网关兼容</span><select value={form.gateway} onChange={e => ui.setField('gateway', e.target.value)}>{GATEWAY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
        </div>
        <label className={styles.field}><span>API 地址</span><input value={form.base} onChange={e => ui.setField('base', e.target.value)} placeholder="https://api.example.com/v1" inputMode="url" required /></label>
        <label className={styles.field}><span>API Key</span><input type="password" value={form.key} onChange={e => ui.setField('key', e.target.value)} autoComplete="off" placeholder={form.connectionId ? `已配置 ${form.keyMasked || ''}，留空保持不变` : 'sk-…'} /></label>
      </section>
      <section className={styles.card} aria-label="选择模型">
        <div className={styles.cardHead}><h5><span className={styles.step}>3</span>选择模型</h5><span className={styles.count}>已选 {form.rows.length} 个</span></div>
        <div className={styles.fetchRow}>
          <button type="button" className={styles.secondary} onClick={() => void ui.fetchCatalog()} disabled={ui.catalogBusy || ui.busy}><AgentIcon name={ui.catalogBusy ? 'retry' : 'search'} />{ui.catalogBusy ? '正在获取…' : ui.catalogView ? '重新获取模型列表' : '获取模型列表'}</button>
          <small>由服务器用你的 Key 读取上游模型目录，不保存、不回显 Key。不支持目录的服务可手动添加。</small>
        </div>
        {ui.catalogError && <p className={styles.error} role="alert">{ui.catalogError}</p>}
        {ui.catalogView && <div className={styles.catalog} aria-label="上游模型">
          <div className={styles.catalogBar}>
            <label className={styles.catalogSearch}><AgentIcon name="search" /><input type="search" value={ui.catalogQuery} onChange={e => ui.setCatalogQuery(e.target.value)} placeholder={`在 ${ui.catalogView.total} 个模型中搜索`} aria-label="搜索上游模型" /></label>
            <button type="button" className={styles.linkButton} onClick={() => ui.selectModels(ui.catalogView?.matchedIds ?? [], !ui.catalogView?.allMatchedSelected)} disabled={!ui.catalogView.matchedIds.length}>{ui.catalogView.allMatchedSelected ? '取消全选' : ui.catalogQuery ? '全选搜索结果' : '全选'}</button>
          </div>
          {ui.catalogView.notice && <p className={styles.note}>{ui.catalogView.notice}</p>}
          <ul className={styles.catalogList}>
            {ui.catalogView.items.map(item => <li key={item.id}><label className={styles.catalogItem} data-selected={item.selected}>
              <input type="checkbox" checked={item.selected} onChange={() => ui.toggleModel(item.id)} />
              <span><b>{item.id}</b>{item.name && item.name !== item.id && <small>{item.name}</small>}</span>
            </label></li>)}
            {!ui.catalogView.items.length && <li className={styles.empty}>{ui.catalogView.total ? '没有匹配的模型' : '上游没有返回模型，可手动添加模型 ID'}</li>}
          </ul>
          {ui.catalogView.hiddenByLimit > 0 && <p className={styles.note}>还有 {ui.catalogView.hiddenByLimit} 个匹配的模型未显示，请输入关键词缩小范围。</p>}
        </div>}
        <div className={styles.rows} role="group" aria-label="模型">
          {form.rows.map((row, index) => <fieldset key={row.uid} className={styles.row} data-open={ui.expanded === row.uid}>
            <legend className={styles.rowHead}>
              <span className={styles.rowTitle}><b>{row.model.trim() || '未填写 ID'}</b><small>{familyLabel(row.family)} · {protocolLabel(row.protocol)}{row.tools === 'off' ? ' · 仅问答' : ''}</small></span>
              <button type="button" className={styles.rowAction} onClick={() => ui.toggleRow(row.uid)} aria-expanded={ui.expanded === row.uid} aria-label={`设置 ${row.model.trim() || '新模型'}`}><AgentIcon name="settings" />设置</button>
              <button type="button" className={styles.rowRemove} onClick={() => ui.removeRow(index)} aria-label={`移除 ${row.model.trim() || '新模型'}`} title="移除这个模型"><AgentIcon name="close" /></button>
            </legend>
            {ui.expanded === row.uid && <div className={styles.rowBody}>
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
              <AgentReferencePrice value={row.reference} onChange={value => ui.setReference(index, value)} />
            </div>}
          </fieldset>)}
          {!form.rows.length && <p className={styles.emptyRows}>还没有选择模型。获取模型列表后勾选，或手动添加模型 ID。</p>}
          <button type="button" className={styles.addRow} onClick={ui.addRow}><AgentIcon name="plus" />手动添加模型 ID</button>
        </div>
      </section>
      <p className={styles.note}>协议按服务商实际提供的接口选择，不按模型名称推断：例如中转站以 Chat Completions 提供 Claude 时选 Chat Completions。不支持工具的模型在助手中只能问答。保存后，这些模型会出现在输入框下方的模型菜单。</p>
    </>}
    <div className={styles.footer}>
      <button type="button" className={styles.secondary} onClick={ui.cancelForm} disabled={ui.busy}>取消</button>
      <button type="submit" className={styles.primary} disabled={ui.busy || !form.provider}>{ui.busy ? '正在保存…' : `保存并使用${form.rows.length > 1 ? `（${form.rows.length} 个模型）` : ''}`}</button>
    </div>
  </form>
}
