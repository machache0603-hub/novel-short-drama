import type { FlowController } from '../logic/useStoryboardFlow'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/library.module.css'

interface LibraryPanelProps {
  flow: FlowController
  setPanelEl: (el: HTMLElement | null) => void
}

export default function LibraryPanel({ flow, setPanelEl }: LibraryPanelProps) {
  return (
    <aside className={styles.panel} ref={setPanelEl}>
      <div className={styles.head}>
        <span>任务节点库(点击添加)</span>
        <button
          className={styles.hideBtn}
          title="隐藏节点库(顶栏按钮可重新打开)"
          aria-label="隐藏节点库"
          onClick={flow.toggleSidebar}
        >
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 3.5 5.5 8 10 12.5" />
          </svg>
        </button>
      </div>
      <div className={styles.list}>
        <button className={styles.item} onClick={flow.addBlankNode}>
          <span className={styles.icon}>
            <FlowIcon name="custom" />
          </span>
          <span className={styles.text}>
            <b>添加空白任务</b>
            <small>从零编写提示词与模型</small>
          </span>
        </button>

        <div className={styles.groupLabel}>画布上的任务</div>
        {flow.nodeViews.filter((nv) => !nv.io).length === 0 ? (
          <div className={styles.empty}>画布还没有任务,右键画布或点上方按钮创建。</div>
        ) : (
          flow.nodeViews
            .filter((nv) => !nv.io)
            .map((nv) => (
              <button
                key={nv.id}
                className={styles.item}
                title="点击定位到画布中的该任务"
                onClick={() => flow.focusTask(nv.id)}
              >
                <span className={styles.icon}>
                  <FlowIcon name={nv.icon} />
                </span>
                <span className={styles.text}>
                  <b>{nv.title}</b>
                  <small>{nv.model || '未选模型'}</small>
                </span>
                <span
                  className={styles.saveBtn}
                  role="button"
                  tabIndex={0}
                  title="存为模板,沉淀到下方「我的模板」"
                  aria-label={`把 ${nv.title} 存为模板`}
                  onClick={(e) => {
                    e.stopPropagation()
                    flow.saveNodeAsTemplate(nv.id)
                  }}
                >
                  存模板
                </span>
              </button>
            ))
        )}

        <div className={styles.groupLabel}>我的模板</div>
        {flow.templates.length === 0 ? (
          <div className={styles.empty}>
            还没有模板。
            <br />
            在画布任务上右键「存为模板」,即可沉淀到这里复用。
          </div>
        ) : (
          flow.templates.map((tpl) => (
            <button key={tpl.id} className={styles.item} onClick={() => flow.addNode(tpl)}>
              <span className={styles.icon}>
                <FlowIcon name={tpl.icon} />
              </span>
              <span className={styles.text}>
                <b>{tpl.title}</b>
                <small>{tpl.instr}</small>
              </span>
              <span
                className={styles.delBtn}
                role="button"
                tabIndex={0}
                title="删除模板"
                aria-label={`删除模板 ${tpl.title}`}
                onClick={(e) => {
                  e.stopPropagation()
                  flow.deleteTemplateById(tpl.id)
                }}
              >
                ✕
              </span>
            </button>
          ))
        )}
      </div>
      <div className={styles.mcpCard}>
        <b>
          <span className={styles.mcpDot} />
          MCP 共享记忆池
        </b>
        <code>mcp://memory-pool/{flow.wfId || '…'}</code> · 随运行自动读写
        <br />
        仅在<b>当前工作流</b>的任务节点间共享设定与中间结论,
        与其他工作流完全隔离,每次运行开始时清空重建。
      </div>
      <div className={styles.hint}>
        连线:从节点<b>右侧圆点按住左键</b>,拖到目标节点上松开。
        <br />
        选中连线按 Delete 删除;Esc 取消。
      </div>
    </aside>
  )
}
