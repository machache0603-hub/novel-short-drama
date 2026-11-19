import type { FlowController } from '../logic/useStoryboardFlow'
import TaskCardFeedbackPortal from './TaskCardFeedbackPortal'
import TaskCardNotice from './TaskCardNotice'
import ReferenceMatchItem from './ReferenceMatchItem'
import ReferenceMatchDetail from './ReferenceMatchDetail'
import ReferenceAiPanel from './ReferenceAiPanel'
import { useReferenceMatch } from '../logic/useReferenceMatch'
import styles from '../styles/referenceMatch.module.css'

interface Props { flow: FlowController; nodeId: string; disabled?: boolean }

export default function ReferenceMatchButton({ flow, nodeId, disabled }: Props) {
  const ui = useReferenceMatch(flow, nodeId)
  const { setDialogEl } = ui
  return <>
    <button type="button" className={styles.trigger} aria-label="匹配参考图" title="查找相近名称，人工核对后确认替换" disabled={disabled || !flow.canDisconnectReferences} onClick={ui.open}><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="13" rx="2" /><path d="m4.5 13 3-3 2 2 2-2M16 2v6m-3-3h6" /></svg><span className={styles.fullLabel}>匹配参考图</span><span className={styles.shortLabel} aria-hidden="true">匹配</span></button>
    {!ui.plan && ui.error && <TaskCardFeedbackPortal nodeId={nodeId}><TaskCardNotice label="参考图匹配失败" message={ui.error} tone="error" priority={2} /></TaskCardFeedbackPortal>}
    {ui.plan && !ui.assetPicking && <dialog ref={setDialogEl} className={styles.dialog} aria-label="核对参考图" onKeyDown={ui.onKeyDown} onCancel={ui.onCancel} onClick={ui.stopPropagation} onMouseDown={ui.stopPropagation}>
      <header className={styles.header}>
        <div className={styles.heading}><h2>核对参考图</h2><span className={styles.progress} data-done={ui.mainTotal > 0 && !ui.pendingCount}>{ui.readyCount}/{ui.mainTotal} 已就绪{ui.pendingCount > 0 && ` · ${ui.pendingCount} 项待处理`}</span></div>
        <div className={styles.search}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="m13.5 13.5 3 3" /></svg>
          <input type="search" aria-label="搜索参考图" placeholder="搜索名称、图片或形象" value={ui.query} onChange={event => ui.setQuery(event.target.value)} />
          {ui.query && <button type="button" onClick={ui.clearSearch}>清空搜索</button>}
        </div>
        <button type="button" className={styles.aiToggle} aria-expanded={ui.ai.open} disabled={ui.busy || !ui.total} onClick={ui.ai.toggle}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.5 11.6 8.4 17.5 10l-5.9 1.6L10 17.5l-1.6-5.9L2.5 10l5.9-1.6z" /></svg>AI 智能匹配</button>
        <button type="button" className={styles.close} aria-label="关闭参考图匹配" onClick={ui.close}>×</button>
      </header>
      <ReferenceAiPanel ai={ui.ai} />
      <div className={styles.body} inert={ui.busy}>
        <nav className={styles.list} aria-label="参考条目" data-scroll="true">
          {!ui.total && <p className={styles.listEmpty}>暂无可用图片。请先上传参考图，或在画布添加并命名人物、场景、道具图片。</p>}
          {ui.total > 0 && !ui.shown && <p className={styles.listEmpty}>没有找到匹配项。已勾选的项目仍会保留。</p>}
          {ui.groups.map(group => <section key={group.kind} className={styles.group} aria-label={group.label}>
            <h3>{group.label}<span>{group.rows.length}</span></h3>
            {group.rows.map(row => <ReferenceMatchItem key={row.index} row={row} active={ui.activeRow?.index === row.index} onSelect={ui.select} />)}
          </section>)}
          {ui.others.length > 0 && <details className={styles.others} open={!!ui.query || undefined}>
            <summary>其他画布图片<span>{ui.others.length}</span></summary>
            <p>正文没有提到，需要时点开勾选“使用”。</p>
            {ui.others.map(row => <ReferenceMatchItem key={row.index} row={row} active={ui.activeRow?.index === row.index} onSelect={ui.select} />)}
          </details>}
        </nav>
        <ReferenceMatchDetail ui={ui} />
      </div>
      <footer className={styles.footer}>
        {ui.error && <p role="alert" className={styles.error}>{ui.error}</p>}
        {ui.lengthError && <p role="alert" className={styles.error}>{ui.lengthError}</p>}
        {ui.conflict && <p role="alert" className={styles.error}>“{ui.conflict}”对应多张参考图，请只勾选其中一项。</p>}
        {ui.count > 0 && <details className={styles.preview}><summary>查看替换后的正文（{ui.changeCount} 处）</summary><pre>{ui.previewSegments.map((segment, index) => segment.kind ? <mark key={index} data-kind={segment.kind} title={segment.title}>{segment.text}</mark> : segment.text)}</pre></details>}
        <div className={styles.actions}>
          <span className={styles.summary}>已勾选 {ui.count} 项{ui.hiddenSelectedCount > 0 && <small>（含搜索隐藏的 {ui.hiddenSelectedCount} 项）</small>}{ui.subjectEditCount > 0 && <small> · 同时保存 {ui.subjectEditCount} 张图片的主体/形象</small>}</span>
          {ui.pendingCount > 0 && <span role="status" className={styles.pending} data-armed={ui.skipArmed}>{ui.skipArmed ? `再次点击将跳过 ${ui.pendingCount} 项未指定的条目` : `还有 ${ui.pendingCount} 项待指定（含搜索隐藏项），可直接确认跳过`}</span>}
          <button type="button" className={styles.secondary} onClick={ui.close}>取消</button>
          <button type="button" className={styles.primary} data-armed={ui.skipArmed} disabled={ui.busy || !ui.total || !!ui.conflict || !!ui.lengthError || disabled || !flow.canDisconnectReferences} onClick={ui.confirm}>{ui.confirmLabel}</button>
        </div>
      </footer>
    </dialog>}
  </>
}
