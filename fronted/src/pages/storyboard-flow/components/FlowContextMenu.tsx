import type { ApiTemplate } from '../../../api/workflow'
import type { CtxMenuState, NodeRole } from '../logic/types'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/contextMenu.module.css'

interface FlowContextMenuProps {
  menu: CtxMenuState | null
  templates: ApiTemplate[]
  setMenuEl: (el: HTMLDivElement | null) => void
  onAddBlank: (kind: NodeRole) => void
  onResume: () => void
  onAddTemplate: (tpl: ApiTemplate) => void
  onAiCreate: () => void
  onAiPolish: () => void
  onEditNode: () => void
  onRename: () => void
  onSaveTemplate: () => void
  onDuplicate: () => void
  onDelete: () => void
}

export default function FlowContextMenu({
  menu,
  templates,
  setMenuEl,
  onAddBlank,
  onResume,
  onAddTemplate,
  onAiCreate,
  onAiPolish,
  onEditNode,
  onRename,
  onSaveTemplate,
  onDuplicate,
  onDelete,
}: FlowContextMenuProps) {
  if (!menu) return null
  return (
    <div className={styles.menu} ref={setMenuEl} role="menu">
      {menu.kind === 'canvas' ? (
        <>
          <button role="menuitem" className={styles.aiItem} onClick={onAiCreate}>
            <span className={styles.aiMark}>AI</span>
            AI 生成任务节点…
          </button>
          <div className={styles.sep} />
          <div className={styles.groupLabel}>新建块</div>
          <button role="menuitem" onClick={() => onAddBlank('work')}>
            <FlowIcon name="custom" />
            工作块(AI 任务)
          </button>
          <button role="menuitem" onClick={() => onAddBlank('input')}>
            <FlowIcon name="input" />
            输入块(直通起点)
          </button>
          <button role="menuitem" onClick={() => onAddBlank('output')}>
            <FlowIcon name="output" />
            输出块(直通汇聚)
          </button>
          <button role="menuitem" onClick={() => onAddBlank('universal')}>
            <FlowIcon name="custom" />
            万能块(输入 + AI + 输出)
          </button>
          <button role="menuitem" onClick={() => onAddBlank('image')}>
            <FlowIcon name="image" />
            图片块(插入图片,供下游 @ 引用)
          </button>
          <button role="menuitem" onClick={() => onAddBlank('video')}>
            <FlowIcon name="shot" />
            视频生成块(参考图 + 参考音频)
          </button>
          {templates.length > 0 && (
            <>
              <div className={styles.groupLabel}>我的模板</div>
              <div className={styles.tplList}>
                {templates.map((tpl) => (
                  <button key={tpl.id} role="menuitem" onClick={() => onAddTemplate(tpl)}>
                    <FlowIcon name={tpl.icon} />
                    {tpl.title}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <button role="menuitem" className={styles.aiItem} onClick={onAiPolish}>
            <span className={styles.aiMark}>AI</span>
            AI 润色提示词…
          </button>
          <div className={styles.sep} />
          <button role="menuitem" onClick={onEditNode}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m10.8 2.8 2.4 2.4L6 12.4l-3 .6.6-3z" />
            </svg>
            提示词 / 模型设置
          </button>
          <button role="menuitem" onClick={onRename}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.5 12.5h11M4 9.5 9.5 4l2.5 2.5L6.5 12H4z" />
            </svg>
            重命名(双击标题也可)
          </button>
          <button role="menuitem" onClick={onSaveTemplate}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 2.5v7M5 6.5 8 9.5l3-3M3 11.5v2h10v-2" />
            </svg>
            存为模板
          </button>
          <button role="menuitem" onClick={onResume}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 8a5 5 0 1 0 1.5-3.5M3 2.5v3h3" />
            </svg>
            从此节点续跑
          </button>
          <button role="menuitem" onClick={onDuplicate}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="5" y="5" width="8" height="8" rx="1.5" />
              <path d="M11 5V4a1.5 1.5 0 0 0-1.5-1.5h-5A1.5 1.5 0 0 0 3 4v5A1.5 1.5 0 0 0 4.5 10.5H5" />
            </svg>
            复制节点
          </button>
          <div className={styles.sep} />
          <button role="menuitem" className={styles.danger} onClick={onDelete}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 4.5h10M6.5 4.5v-1a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1M5 4.5l.5 8a1 1 0 0 0 1 .9h3a1 1 0 0 0 1-.9l.5-8" />
            </svg>
            删除节点
          </button>
        </>
      )}
    </div>
  )
}
