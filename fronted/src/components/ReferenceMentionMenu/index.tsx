import styles from './styles/referenceMentionMenu.module.css'

interface Props {
  inline?: boolean
  hint?: string
  items: { assetId: string; name: string; kind: string; thumb: string; source?: string }[]
  active: number
  setMenuEl?: (el: HTMLDivElement | null) => void
  onPick: (index: number) => void
  onHover: (index: number) => void
}

// 编辑器里输入 @ 弹出的引用菜单(即梦式提及):候选为本节点附件与上游节点图片,
// 跟随光标定位,↑↓ 选择,Enter/点击插入引用;上游图片带来源标注
export default function ReferenceMentionMenu({ items, active, setMenuEl, onPick, onHover, inline, hint }: Props) {
  return (
    <div className={`${styles.menu} ${inline ? styles.inline : ''}`} ref={setMenuEl} role="listbox" aria-label="选择要引用的附件、上游任务或图片">
      <div className={styles.tip}>{hint ?? '@ 引用附件 / 上游任务 / 图片 · ↑↓ 选择 · Enter 确认 · Esc 关闭'}</div>
      {items.map((m, i) => (
        <button
          key={`${m.assetId}-${m.source ?? ''}`}
          role="option"
          aria-selected={i === active}
          title={m.name}
          className={`${styles.item} ${i === active ? styles.active : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => onHover(i)}
          onClick={() => onPick(i)}
        >
          {m.thumb ? (
            <img className={styles.thumb} src={m.thumb} alt="" loading="lazy" />
          ) : (
            <span className={styles.kind}>{m.kind}</span>
          )}
          <span className={styles.name}>{m.name}</span>
          {m.source && <span className={styles.source}>{m.source}</span>}
        </button>
      ))}
    </div>
  )
}
