import type { TextExecutionSettings } from '../../../../api/textProviders'
import { TOGGLE_OPTIONS, toggleOf } from '../logic/textSettings'
import styles from '../styles/textProviders.module.css'

interface Props { model: string; value?: TextExecutionSettings; onChange: (model: string, field: keyof TextExecutionSettings, value: string) => void }
export default function TextExecutionFields({ model, value, onChange }: Props) {
  return <div className={styles.settings} role="group" aria-label={`${model || '服务商默认'}执行设置`}>
    <label>输出上限（Token）<input type="number" min={1} max={65536} step={1} value={value?.maxOutputTokens ?? ''} placeholder="沿用协议默认" onChange={e => onChange(model, 'maxOutputTokens', e.target.value)} /></label>
    <label>输出参数<select value={value?.outputTokenParameter ?? ''} onChange={e => onChange(model, 'outputTokenParameter', e.target.value)}><option value="">协议默认</option><option value="max_tokens">max_tokens</option><option value="max_completion_tokens">max_completion_tokens</option></select></label>
    <label>本站允许工具<select value={toggleOf(value?.supportsTools)} onChange={e => onChange(model, 'supportsTools', e.target.value)}>{TOGGLE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
  </div>
}
