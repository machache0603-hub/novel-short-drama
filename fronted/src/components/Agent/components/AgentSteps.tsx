import type { StepView } from '../logic/steps'
import AgentIcon from './AgentIcons'
import styles from '../styles/agent.module.css'

interface Props { steps: StepView[]; openStep: string | null; onToggle: (key: string) => void }

const STATE_TEXT: Partial<Record<StepView['state'], string>> = { expired: ' · 已作废', failed: ' · 未完成' }

// 读取类工具的步骤标签：点击展开参数与结果摘要，再点收起；未执行的步骤标出并在详情里给出原因。
export default function AgentSteps({ steps, openStep, onToggle }: Props) {
  const open = steps.find(step => step.key === openStep)
  return <div className={styles.stepsBlock}>
    <div className={styles.steps}>{steps.map(step => <button type="button" className={styles.step} data-state={step.state} key={step.key} aria-expanded={step.key === openStep} onClick={() => onToggle(step.key)} title="查看这一步读取了什么">
      {step.state === 'running' ? <i className={styles.spinner} aria-hidden="true" /> : <AgentIcon name={step.state === 'expired' ? 'close' : step.state === 'failed' ? 'alert' : 'check'} />}
      {step.label}{STATE_TEXT[step.state]}
      <AgentIcon name="chevron" className={styles.stepChevron} />
    </button>)}</div>
    {open && <dl className={styles.stepDetail} aria-label={`${open.label}详情`}>
      {open.lines.map(line => <div key={line.label}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}
      <div><dt>结果</dt><dd>{open.result || (open.state === 'running' ? '读取中…' : open.state === 'expired' ? '已作废，未执行' : '已返回给助手')}</dd></div>
    </dl>}
  </div>
}
