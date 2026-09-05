import type { WorkbenchController } from '../logic/useWorkbench'
import { HL_COLOR_IDS } from '../logic/highlight'
import styles from '../styles/highlightDialog.module.css'

interface HighlightDialogProps {
  wb: WorkbenchController
}

export default function HighlightDialog({ wb }: HighlightDialogProps) {
  if (!wb.hlOpen) return null
  return (
    <div className={styles.overlay} onClick={wb.onHlOverlayClick}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="字词高亮设置">
        <header className={styles.head}>
          <div>
            <h4>关键词高亮</h4>
            <p>
              为人物、地点等设定底色:正文里出现主词或任一别名时自动着色,输入即时生效。
              范围留空对所有文件生效;填路径则只在该文件或该目录(含子目录)下生效。
            </p>
          </div>
          <button className={styles.close} aria-label="关闭关键词高亮设置" onClick={wb.closeHlDialog}>
            ✕
          </button>
        </header>
        <div className={styles.list}>
          {wb.hlRules.length === 0 && (
            <div className={styles.empty}>还没有高亮规则,点下方「新增规则」创建第一条。</div>
          )}
          {wb.hlRules.map((r) => (
            <div key={r.id} className={styles.rule} data-disabled={!r.enabled}>
              <div className={styles.row}>
                <input
                  type="checkbox"
                  className={styles.check}
                  title={r.enabled ? '停用该规则' : '启用该规则'}
                  checked={r.enabled}
                  onChange={(e) => wb.patchHlRule(r.id, { enabled: e.target.checked })}
                />
                <input
                  className={styles.name}
                  placeholder="主词,如:苏鹤鸣"
                  value={r.name}
                  onChange={(e) => wb.patchHlRule(r.id, { name: e.target.value })}
                />
                <button
                  className={styles.del}
                  title="删除该规则"
                  aria-label="删除该规则"
                  onClick={() => wb.removeHlRule(r.id)}
                >
                  ✕
                </button>
              </div>
              <input
                className={styles.alias}
                placeholder="别名,逗号或顿号分隔,如:苏家家主、苏父"
                value={r.aliasText}
                onChange={(e) => wb.patchHlRule(r.id, { aliasText: e.target.value })}
              />
              <div className={styles.swatches} role="group" aria-label="高亮颜色">
                {HL_COLOR_IDS.map((c) => (
                  <button
                    key={c}
                    className={`${styles.sw} ${styles[`sw${c}`]}`}
                    aria-pressed={r.color === c}
                    title={`颜色 ${c}`}
                    aria-label={`颜色 ${c}`}
                    onClick={() => wb.patchHlRule(r.id, { color: c })}
                  />
                ))}
              </div>
              <textarea
                className={styles.scope}
                rows={2}
                placeholder={'生效范围:每行一个路径(文件或目录),留空 = 所有文件\n如:小说/第一卷 或 小说/第一章.md'}
                value={r.scopeText}
                onChange={(e) => wb.patchHlRule(r.id, { scopeText: e.target.value })}
              />
              <div className={styles.scopeBtns}>
                <button className={styles.mini} onClick={() => wb.addHlScope(r.id, 'file')}>
                  ＋当前文件
                </button>
                <button className={styles.mini} onClick={() => wb.addHlScope(r.id, 'dir')}>
                  ＋当前目录
                </button>
              </div>
            </div>
          ))}
        </div>
        <div className={styles.foot}>
          <button className={styles.add} onClick={wb.addHlRule}>
            ＋ 新增规则
          </button>
          <button className={styles.done} onClick={wb.closeHlDialog}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
