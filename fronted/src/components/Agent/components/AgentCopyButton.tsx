import { useCopyText } from '../logic/useCopyText'
import AgentIcon from './AgentIcons'

interface Props { text: string; label: string; className: string }

// 复制按钮：代码块右上角与助手回答下方共用。
export default function AgentCopyButton({ text, label, className }: Props) {
  const { copied, copy } = useCopyText()
  return <button type="button" className={className} onClick={() => void copy(text)} aria-label={copied ? '已复制' : label} title={label} data-copied={copied}><AgentIcon name={copied ? 'check' : 'copy'} /><span>{copied ? '已复制' : '复制'}</span></button>
}
