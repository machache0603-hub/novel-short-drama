import type { FlowController } from '../logic/useStoryboardFlow'
import TaskCardFeedbackPortal from './TaskCardFeedbackPortal'
import TaskCardNotice from './TaskCardNotice'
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
      <header><h2>核对参考图</h2><button type="button" aria-label="关闭参考图匹配" onClick={ui.close}>×</button></header>
      {ui.selecting !== null && ui.selectedRow ? <>
        <div className={styles.manualHead}><button type="button" onClick={ui.back}>返回核对</button><strong>为「{ui.selectedRow.name}」选择图片</strong><button type="button" onClick={ui.openAssets}>从资产库选择</button></div>
        <p>可选择任意画布图片或本任务已有参考图，不限相似名称。选图后返回核对，确认前不会修改正文。</p>
        <div className={styles.searchBar}><input autoFocus type="search" aria-label="搜索可选图片" placeholder="搜索画布图片或文件名称…" value={ui.pickerQuery} onChange={event => ui.searchPicker(event.target.value)} /><span>找到 {ui.pickerTotal} 张</span></div>
        <div className={styles.manualGrid} data-scroll="true">
          {!ui.pickerTotal && <p>没有找到图片，可以更换搜索词或从资产库选择。</p>}
          {ui.pickerItems.map(candidate => <button type="button" key={candidate.key} disabled={!!candidate.blocked} aria-label={`选用 ${candidate.label}`} title={candidate.label} onClick={() => ui.choose(ui.selecting!, candidate)}><img src={candidate.thumb} alt="" loading="lazy" /><strong>{candidate.title}</strong><small>{candidate.fileName}</small><small>{candidate.blocked || (candidate.sourceId ? candidate.connected ? '已连线' : '画布图片 · 确认后连线' : '本任务参考图')}</small></button>)}
          {ui.pickerItems.length < ui.pickerTotal && <button type="button" className={styles.loadMore} onClick={ui.morePicker}>显示更多图片</button>}
        </div>
        {ui.error && <p role="alert" className={styles.error}>{ui.error}</p>}
      </> : <>
      <p>{ui.plan.structured ? '根据角色、场景、道具介绍查找参考图；没有文件名时，保留介绍中的名称并在后面插入引用。' : '根据明确文件名查找相近图片，文件名后可直接接中文说明。正文中的完整名称也可匹配。'}模糊匹配和同名图片需手动点选，点击底部确认后才应用。</p>
      <div className={styles.searchBar}>
        <input type="search" aria-label="搜索参考图" placeholder="搜索对应名称或图片名称…" value={ui.query} onChange={event => ui.setQuery(event.target.value)} />
        <button type="button" disabled={!ui.query} onClick={ui.clearSearch}>清空搜索</button>
        <span role="status" aria-live="polite">显示 {ui.rows.length} / {ui.total} 项</span>
      </div>
      <div className={styles.filterBar}><span>未找到图片的条目也需核对，可点“选择图片”手动指定。</span><button type="button" aria-pressed={ui.showAll} onClick={ui.toggleShowAll}>{ui.showAll ? '只看匹配项' : '显示全部图片'}</button></div>
      <div className={styles.rows} data-scroll="true" inert={ui.busy}>
        {!ui.total && <p>暂无可用图片。请先上传参考图，或在画布添加并命名人物、场景、道具图片。</p>}
        {ui.total > 0 && !ui.rows.length && <p>没有找到匹配项，可搜索图片名称或点击“显示全部图片”手动选择。已勾选的项目仍会保留。</p>}
        {ui.rows.map(row => <section className={styles.row} key={row.index}>
          <label className={styles.check}><input type="checkbox" checked={row.enabled} onChange={event => ui.update(row.index, { enabled: event.target.checked })} aria-label={`使用 ${row.name}`} /></label>
          <div className={styles.preview}>{row.chosen ? <a href={row.chosen.url} target="_blank" rel="noreferrer" title="查看原图"><img src={row.chosen.thumb} alt={row.chosen.title} loading="lazy" /></a> : <span>待选图</span>}</div>
          <div className={styles.fields}>
            <span className={styles.matchStatus} data-pending={row.pending}>{row.status}</span>
            {row.originalName && <small className={styles.originalName}>原文：{row.originalName}</small>}
            {row.basis && <small className={styles.originalName}>造型依据：{row.basis}</small>}
            <label>对应名称<input aria-label={`对应名称 ${row.index + 1}`} value={row.name} maxLength={80} onChange={event => ui.update(row.index, { name: event.target.value })} /></label>
            <label>参考类型<select className={styles.kindSelect} aria-label={`参考类型 ${row.index + 1}`} value={row.kind} onChange={event => ui.changeKind(row.index, event.target.value)}>{ui.kindOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label>参考图片<select aria-label={`参考图片 ${row.index + 1}`} value={row.selected} onChange={event => ui.update(row.index, { selected: event.target.value })}><option value="">{row.fuzzy ? '核对下方候选后选择' : '请选择参考图'}</option>{row.candidates.map(candidate => <option key={candidate.key} value={candidate.key} disabled={!!candidate.blocked}>{candidate.label}</option>)}</select></label>
            {(row.fuzzy || row.candidates.length > 1) && <div className={styles.choices}>{row.candidates.map(candidate => <button type="button" key={candidate.key} aria-label={`选择 ${candidate.label}`} aria-pressed={candidate.key === row.selected} title={`${candidate.label}\n${candidate.fileName}\n${candidate.matchReason ?? ''}`} disabled={!!candidate.blocked} onClick={() => ui.update(row.index, { selected: candidate.key })}><img src={candidate.thumb} alt="" loading="lazy" /><span>{candidate.title}</span><small>{candidate.matchReason || '核对后选择'}</small></button>)}</div>}
            <div className={styles.rowActions}><button type="button" aria-label={`为 ${row.name} 选择图片`} disabled={!!row.stableKeys?.length} title={row.stableKeys?.length ? '已有稳定引用不改绑，请在正文中修正失效引用' : '搜索全部画布图片，或从资产库选择'} onClick={() => ui.openManual(row.index)}>选择图片…</button><button type="button" aria-label={`本条不引用图片 ${row.name}`} aria-pressed={!!row.skipped} onClick={() => ui.update(row.index, { enabled: false })}>本条不引用图片</button></div>
            <small>{row.retained ? '已保留对应关系' : row.manualSelection ? '已手动指定图片，请核对预览后确认' : row.reason || (row.matched ? '正文中找到该名称' : '正文未匹配，可修改名称并手动勾选')}{row.chosen?.sourceId && !row.chosen.connected ? ' · 确认后自动连线' : ''}</small>
            {row.chosen && row.chosen.fileName !== row.chosen.title && <small className={styles.fileName}>图片文件：{row.chosen.fileName}</small>}
            {row.replacementCount > 0 && <small>将替换正文中 {row.replacementCount} 处文件名</small>}
            {row.insertionCount > 0 && <small>将在 {row.insertionCount} 处介绍名称后插入引用，原名保留</small>}
          </div>
        </section>)}
      </div>
      {ui.error && <p role="alert" className={styles.error}>{ui.error}</p>}
      {ui.lengthError && <p role="alert" className={styles.error}>{ui.lengthError}</p>}
      {ui.conflict && <p role="alert" className={styles.error}>“{ui.conflict}”对应多张参考图，请只勾选其中一项。</p>}
      {ui.pendingCount > 0 && <p role="status" className={styles.pending}>还有 {ui.pendingCount} 项待指定图片（含搜索隐藏项）。请选择图片，或明确选择“本条不引用图片”。</p>}
      {ui.count > 0 && <details className={styles.replacementPreview}><summary>查看替换后的正文（{ui.changeCount} 处）</summary><pre>{ui.previewSegments.map((segment, index) => segment.kind ? <mark key={index} title={segment.kind === 'name' ? '保留原名，在此插入参考图' : '完整文件名替换为参考图'}>{segment.text}</mark> : segment.text)}</pre></details>}
      <p className={styles.note}>确认后替换 {ui.replacementCount} 处文件名，在 {ui.insertionCount} 处介绍名称后插入 @ 引用，开头按人物、场景、道具和其他参考分组说明。可手动调整类型；普通叙述、仅声音角色及已有引用不改，附件顺序和模型限制保持。</p>
      <footer><span>已勾选 {ui.count} 项<small className={styles.hiddenCount}>{ui.hiddenSelectedCount > 0 ? `含搜索隐藏的 ${ui.hiddenSelectedCount} 项` : ''}</small></span><button type="button" onClick={ui.close}>取消</button><button type="button" disabled={ui.busy || !ui.total || !!ui.pendingCount || !!ui.conflict || !!ui.lengthError || disabled || !flow.canDisconnectReferences} onClick={ui.confirm}>{ui.busy ? '正在核验图片…' : '确认匹配并替换'}</button></footer>
      </>}
    </dialog>}
  </>
}
