import type { useTextProviders } from '../logic/useTextProviders'
import { EFFORT_OPTIONS, FAMILY_OPTIONS, PROTOCOL_OPTIONS, THINKING_OPTIONS, TOGGLE_OPTIONS, toggleOf } from '../logic/textSettings'
import TextExecutionFields from './TextExecutionFields'
import styles from '../styles/providerSetup.module.css'

interface Props { view: ReturnType<typeof useTextProviders> }
export default function ProviderModels({ view }: Props) {
  return <section className={styles.models} aria-label="选择上游模型">
    <div className={styles.sectionHead}><div><h3>选择要接入的模型</h3><p>已选择 {view.formModels.length} 个。可搜索、批量选择，也可手动补充。</p></div><button type="button" disabled={view.fetching || view.busy} onClick={view.fetchModels}>{view.fetching ? '正在获取…' : '重新获取模型'}</button></div>
    {view.catalogNotice && <p className={styles.notice} role="status">{view.catalogNotice}</p>}
    <label>搜索上游模型<input type="search" value={view.modelSearch} onChange={event => view.setModelSearch(event.target.value)} placeholder="搜索模型 ID 或名称" /></label>
    <div className={styles.selectionActions}><button type="button" onClick={() => view.selectVisible(true)} disabled={!view.modelRows.length}>选择当前结果</button><button type="button" onClick={() => view.selectVisible(false)} disabled={!view.modelRows.length}>取消当前结果</button><span>{view.modelRows.length} 个结果</span></div>
    <div className={styles.catalog} role="group" aria-label="上游模型列表">{view.modelRows.length ? view.modelRows.map(model => <label key={model.id} className={styles.modelOption}><input type="checkbox" checked={view.formModels.includes(model.id)} onChange={() => view.toggleModel(model.id)} /><span><strong>{model.id}</strong>{model.name && model.name !== model.id && <small>{model.name}</small>}</span></label>) : <p className={styles.hint}>暂无模型。点击获取模型，或在下面手动填写模型 ID。</p>}</div>
    <details className={styles.advanced} open={!view.modelRows.length}><summary>手动填写 / 批量粘贴模型 ID</summary><label>模型 ID（逗号或换行分隔）<textarea value={view.modelsText} onChange={event => view.setModelsText(event.target.value)} placeholder="填写上游已开通的精确模型 ID" rows={4} /></label><small>列表接口不可用时仍可手动接入。仅显示上游实际返回的型号，不根据系列编造型号。</small></details>
    {!!view.formModels.length && <details className={styles.advanced}><summary>按型号覆盖协议、能力与思考参数（可选）</summary>{view.formModels.map(model => <details key={model} className={styles.modelAdvanced}><summary>{model}</summary><div className={styles.fields}>
      <label>系列<select value={view.form.modelSettings[model]?.family ?? ''} onChange={event => view.changeModel(model, 'family', event.target.value)}>{FAMILY_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label>协议<select value={view.form.modelSettings[model]?.protocol ?? ''} onChange={event => view.changeModel(model, 'protocol', event.target.value)}>{PROTOCOL_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label>上游工具能力<select value={toggleOf(view.form.modelSettings[model]?.tools)} onChange={event => view.changeModel(model, 'tools', event.target.value)}>{TOGGLE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label>图片<select value={toggleOf(view.form.modelSettings[model]?.vision)} onChange={event => view.changeModel(model, 'vision', event.target.value)}>{TOGGLE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label>思考强度<select value={view.form.modelSettings[model]?.effort ?? ''} onChange={event => view.changeModel(model, 'effort', event.target.value)}>{EFFORT_OPTIONS.map(value => <option key={value} value={value}>{value || '默认'}</option>)}</select></label>
      <label>思考模式<select value={view.form.modelSettings[model]?.thinking ?? ''} onChange={event => view.changeModel(model, 'thinking', event.target.value)}>{THINKING_OPTIONS.map(value => <option key={value} value={value}>{value || '默认'}</option>)}</select></label>
      {view.form.modelSettings[model]?.thinking === 'enabled' && <label>思考预算<input type="number" min={1024} max={200000} step={1024} value={view.form.modelSettings[model]?.thinkingBudget ?? ''} onChange={event => view.changeModel(model, 'thinkingBudget', event.target.value)} /></label>}
    </div><TextExecutionFields model={model} value={view.form.modelExecutionSettings?.[model]} onChange={view.changeExecution} /></details>)}</details>}
  </section>
}
