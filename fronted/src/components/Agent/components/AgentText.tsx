import { agentBlocks, type AgentBlock, type AgentInline, type AgentListItem } from '../logic/text'
import AgentCopyButton from './AgentCopyButton'
import styles from '../styles/agentText.module.css'

function Inline({ parts }: { parts: AgentInline[] }) {
  return <>{parts.map((part, index) => part.href
    ? <a key={index} href={part.href} target="_blank" rel="noreferrer">{part.text}</a>
    : part.code ? <code key={index}>{part.text}</code>
      : part.url ? <span key={index} className={styles.url} title="外部链接不会直接打开，可复制地址">{part.text}</span>
        : <span key={index} data-bold={part.bold || undefined} data-italic={part.italic || undefined} data-strike={part.strike || undefined} data-muted={part.muted || undefined}>{part.text}</span>)}</>
}

function ListItems({ items }: { items: AgentListItem[] }) {
  return <>{items.map((item, index) => item.checked === undefined
    ? <li key={index}><Blocks blocks={item.blocks} /></li>
    : <li key={index} data-task={item.checked ? 'done' : 'todo'}><span className={styles.check} role="img" aria-label={item.checked ? '已完成' : '未完成'} /><div className={styles.taskBody}><Blocks blocks={item.blocks} /></div></li>)}</>
}

function Block({ block }: { block: AgentBlock }) {
  if (block.type === 'p') return <p>{block.lines.map((line, row) => <span key={row} className={styles.line}><Inline parts={line} /></span>)}</p>
  if (block.type === 'h') return <h4 className={styles.heading} data-level={block.level}><Inline parts={block.inline} /></h4>
  if (block.type === 'hr') return <hr />
  if (block.type === 'quote') return <blockquote><Blocks blocks={block.blocks} /></blockquote>
  if (block.type === 'code') return <div className={styles.code}>
    <div className={styles.codeHead}><span>{block.lang || '代码'}</span><AgentCopyButton text={block.text} label="复制代码" className={styles.codeCopy} /></div>
    <pre><code>{block.text}</code></pre>
  </div>
  if (block.type === 'table') return <div className={styles.tableWrap}><table>
    <thead><tr>{block.head.map((cell, column) => <th key={column} data-align={block.align[column] || undefined}><Inline parts={cell} /></th>)}</tr></thead>
    <tbody>{block.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column} data-align={block.align[column] || undefined}><Inline parts={cell} /></td>)}</tr>)}</tbody>
  </table></div>
  return block.ordered ? <ol start={block.start}><ListItems items={block.items} /></ol> : <ul><ListItems items={block.items} /></ul>
}

function Blocks({ blocks }: { blocks: AgentBlock[] }) {
  return <>{blocks.map((block, index) => <Block key={index} block={block} />)}</>
}

// 助手回答的排版：标题、段落、列表（含嵌套与任务）、引用、代码块（可复制）、表格、分隔线与行内样式；只渲染站内使用文档链接。
export default function AgentText({ text }: { text: string }) {
  return <div className={styles.text}><Blocks blocks={agentBlocks(text)} /></div>
}
