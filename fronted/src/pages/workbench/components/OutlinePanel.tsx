import type { WorkbenchController } from '../logic/useWorkbench'
import styles from '../styles/outline.module.css'

interface OutlinePanelProps {
  wb: WorkbenchController
}

export default function OutlinePanel({ wb }: OutlinePanelProps) {
  return (
    <aside className={styles.panel}>
      <section className={styles.outlineSection}>
        <div className={styles.sectionHead}>
          <h3 className={styles.title}>大纲</h3>
          <span>{wb.outline.length}</span>
        </div>
        <div className={styles.patternAdd}>
          <input
            value={wb.outlinePatternInput}
            maxLength={80}
            placeholder="如：第{x}章"
            aria-label="自定义大纲标题模板"
            onChange={(e) => wb.setOutlinePatternInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && wb.addOutlinePattern()}
          />
          <button title="添加大纲标题模板" onClick={wb.addOutlinePattern}>
            ＋
          </button>
        </div>
        <div className={styles.patternHint}><code>{'{x}'}</code> 代表中文或数字序号</div>
        <div className={styles.patternList}>
          {wb.outlinePatterns.map((pattern) => (
            <span key={pattern} className={styles.patternChip}>
              <b>{pattern}</b>
              <button
                title={`删除标题模板 ${pattern}`}
                aria-label={`删除标题模板 ${pattern}`}
                onClick={() => wb.removeOutlinePattern(pattern)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div className={styles.outlineList}>
          {wb.outline.length === 0 ? (
            <div className={styles.empty}>正文中还没有匹配的标题。</div>
          ) : (
            wb.outline.map((item) => (
              <button
                key={`${item.index}-${item.text}`}
                className={`${styles.item} ${styles[`d${item.level}`]} ${item.kind === 'custom' ? styles.custom : ''}`}
                title={item.text}
                onClick={() => wb.jumpToHeading(item.index)}
              >
                {item.kind === 'custom' && <i>定</i>}
                {item.text}
              </button>
            ))
          )}
        </div>
      </section>

      <section className={styles.highlightSection}>
        <div className={styles.sectionHead}>
          <h3 className={styles.title}>高亮词</h3>
          <span>{wb.hlRules.length}</span>
          <button className={styles.settings} title="打开完整关键词高亮设置" onClick={wb.openHlDialog}>
            设置
          </button>
        </div>
        <div className={styles.quickAdd}>
          <input
            value={wb.hlQuickName}
            maxLength={80}
            placeholder="输入关键词…"
            aria-label="快速添加高亮词"
            onChange={(e) => wb.setHlQuickName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && wb.addQuickHlRule()}
          />
          <button title="添加高亮词" onClick={wb.addQuickHlRule}>
            ＋
          </button>
        </div>
        <div className={styles.highlightList}>
          {wb.hlRules.length === 0 ? (
            <div className={styles.empty}>还没有高亮词,可在上方快速添加。</div>
          ) : (
            wb.hlRules.map((rule) => (
              <div key={rule.id} className={styles.highlightItem} data-disabled={!rule.enabled}>
                <button
                  className={`${styles.color} ${styles[`c${rule.color}`]}`}
                  title={rule.enabled ? '点击停用该高亮词' : '点击启用该高亮词'}
                  aria-label={rule.enabled ? `停用 ${rule.name || '未命名规则'}` : `启用 ${rule.name || '未命名规则'}`}
                  aria-pressed={rule.enabled}
                  onClick={() => wb.patchHlRule(rule.id, { enabled: !rule.enabled })}
                />
                <button className={styles.highlightText} title="在完整面板中编辑" onClick={wb.openHlDialog}>
                  <b>{rule.name || '未命名规则'}</b>
                  <small>{rule.aliasText || '暂无别名'}</small>
                </button>
                <button
                  className={styles.remove}
                  title={`删除高亮词 ${rule.name || '未命名规则'}`}
                  aria-label={`删除高亮词 ${rule.name || '未命名规则'}`}
                  onClick={() => wb.removeHlRule(rule.id)}
                >
                  ✕
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </aside>
  )
}
