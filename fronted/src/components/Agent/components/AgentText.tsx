import { agentBlocks, type AgentInline } from '../logic/text'
import styles from '../styles/agentText.module.css'

function Inline({ parts }: { parts: AgentInline[] }) {
  return <>{parts.map((part, index) => part.href ? <a key={index} href={part.href} target="_blank" rel="noreferrer">{part.text}</a> : part.code ? <code key={index}>{part.text}</code> : part.bold ? <strong key={index}>{part.text}</strong> : <span key={index}>{part.text}</span>)}</>
}

// 助手回答的排版：段落、列表、标题、代码块；只渲染站内使用文档链接。
export default function AgentText({ text }: { text: string }) {
  return <div className={styles.text}>{agentBlocks(text).map((block, index) => block.type === 'p'
    ? <p key={index}>{block.lines.map((line, row) => <span key={row} className={styles.line}><Inline parts={line} /></span>)}</p>
    : block.type === 'h' ? <h4 key={index}><Inline parts={block.inline} /></h4>
      : block.type === 'code' ? <pre key={index}><code>{block.text}</code></pre>
        : block.type === 'ul' ? <ul key={index}>{block.items.map((item, row) => <li key={row}><Inline parts={item} /></li>)}</ul>
          : <ol key={index}>{block.items.map((item, row) => <li key={row}><Inline parts={item} /></li>)}</ol>)}</div>
}
