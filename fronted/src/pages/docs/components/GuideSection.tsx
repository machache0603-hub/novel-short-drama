import type { DocSection } from '../logic/types'
import styles from '../styles/guideSection.module.css'

interface Props { section: DocSection; number: string; active: boolean }

export default function GuideSection({ section, number, active }: Props) {
  return (
    <section className={styles.section} id={`docs-section-${section.id}`} data-active={active} aria-labelledby={`docs-heading-${section.id}`} tabIndex={-1}>
      <h3 id={`docs-heading-${section.id}`}><span className={styles.number} aria-hidden="true">{number}</span>{section.title}</h3>
      <p className={styles.intro}>{section.intro}</p>
      {section.steps && <ol className={styles.steps}>{section.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
      {section.tips && <ul className={styles.tips}>{section.tips.map((tip) => <li key={tip}>{tip}</li>)}</ul>}
      {section.example && <div className={styles.example}><span>{section.example.label}</span><pre tabIndex={0} aria-label={section.example.label}><code>{section.example.code}</code></pre></div>}
      {section.shortcuts && <div className={styles.tableWrap}><table><thead><tr><th scope="col">快捷键</th><th scope="col">操作</th></tr></thead><tbody>{section.shortcuts.map((shortcut) => <tr key={shortcut.keys}><td><kbd>{shortcut.keys}</kbd></td><td>{shortcut.action}</td></tr>)}</tbody></table></div>}
      {section.note && <aside className={styles.note}><span aria-hidden="true">i</span><p>{section.note}</p></aside>}
    </section>
  )
}
