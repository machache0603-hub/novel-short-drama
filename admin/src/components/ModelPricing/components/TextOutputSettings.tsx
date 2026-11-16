import styles from '../styles/textOutputSettings.module.css'

interface Props {
 model: string
 value: { tokenValue: string | number; parameterValue: string; toolsValue: string; placeholder: string; parameters: string[] }
 onTokens: (model: string, value: string) => void
 onParameter: (model: string, value: string) => void
 onTools: (model: string, value: string) => void
}

export default function TextOutputSettings({ model, value, onTokens, onParameter, onTools }: Props) {
 return <div className={styles.settings}>
  <h4>生成与预留上限</h4>
  <label><span>智能助手工具调用能力（可选）</span><select value={value.toolsValue} onChange={e => onTools(model, e.target.value)}><option value="">按接口协议判断</option><option value="true">支持工具调用</option><option value="false">仅问答</option></select></label>
  <label><span>最大输出 Token（可选）</span><input type="number" min="1" max="65536" step="1" inputMode="numeric" value={value.tokenValue} placeholder={value.placeholder} onChange={e => onTokens(model, e.target.value)}/></label>
  <label><span>输出上限参数（可选）</span><select value={value.parameterValue} onChange={e => onParameter(model, e.target.value)}><option value="">默认（max_tokens）</option>{value.parameters.map(parameter => <option key={parameter} value={parameter}>{parameter}</option>)}</select></label>
  <p>上限用于本模型的请求与费用预留，成功后按实际用量结算。请按上游模型能力设置，并为输入内容预留上下文空间。</p>
 </div>
}
