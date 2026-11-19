import type { ReferenceMatchUi } from '../logic/useReferenceMatch'
import styles from '../styles/referenceMatch.module.css'

interface Props { ui: ReferenceMatchUi }

export default function ReferenceMatchDetail({ ui }: Props) {
  const row = ui.activeRow, picking = ui.selectedRow
  if (picking) return <section className={styles.detail} aria-label="选择图片">
    <div className={styles.pickerHead}><button type="button" className={styles.secondary} onClick={ui.back}>返回核对</button><strong>为「{picking.name}」选择图片</strong><button type="button" className={styles.secondary} onClick={ui.openAssets}>从资产库选择</button></div>
    <div className={styles.pickerSearch}><input autoFocus type="search" aria-label="搜索可选图片" placeholder="搜索画布图片、文件名称或形象…" value={ui.pickerQuery} onChange={event => ui.searchPicker(event.target.value)} /><span>找到 {ui.pickerTotal} 张</span></div>
    <div className={styles.grid} data-scroll="true">
      {!ui.pickerTotal && <p className={styles.gridEmpty}>没有找到图片，可以更换搜索词或从资产库选择。</p>}
      {ui.pickerItems.map(candidate => <button type="button" className={styles.card} key={candidate.key} disabled={!!candidate.blocked} aria-label={`选用 ${candidate.label}`} title={candidate.label} onClick={() => ui.choose(picking.index, candidate)}>
        <span className={styles.thumb}><img src={candidate.thumb} alt="" loading="lazy" /></span>
        <strong>{candidate.title}</strong>
        <small>{candidate.subject ? `${candidate.subject}${candidate.look ? ` · ${candidate.look}` : ''}` : candidate.fileName}</small>
        <small>{candidate.blocked || candidate.source}</small>
      </button>)}
      {ui.pickerItems.length < ui.pickerTotal && <button type="button" className={styles.loadMore} onClick={ui.morePicker}>显示更多图片</button>}
    </div>
  </section>
  if (!row) return <section className={styles.detail} aria-label="条目详情"><p className={styles.gridEmpty}>从左侧选择一项进行核对。</p></section>
  return <section className={styles.detail} aria-label={`核对 ${row.name}`}>
    <div className={styles.detailHead}>
      <div className={styles.detailTitle}><span className={styles.kindTag}>{ui.kindLabel(row.kind)}</span><h3>{row.name || '未命名'}</h3></div>
      <label className={styles.use}><input type="checkbox" checked={row.enabled && !row.skipped} aria-label={`使用 ${row.name}`} onChange={event => ui.update(row.index, { enabled: event.target.checked })} />使用</label>
    </div>
    {(row.originalName || row.basis) && <p className={styles.source}>{row.originalName && <span>原文：{row.originalName}</span>}{row.basis && <span>造型依据：{row.basis}</span>}</p>}
    <p className={styles.reason} data-state={row.state} data-look={row.lookSource}>{row.reasonText}</p>
    {row.aiNote && <p className={styles.aiNote} data-empty={!row.aiPicked || undefined}>{row.aiNote}</p>}
    {row.candidates.length > 0 ? <div className={styles.cards} role="group" aria-label={row.lookGroup ? '选择形象' : '候选图片'} data-look={row.lookGroup || undefined}>
      {row.candidates.map(candidate => <button type="button" className={styles.card} key={candidate.key} aria-pressed={candidate.key === row.selected} aria-label={`选择 ${candidate.label}`} title={`${candidate.label}\n${candidate.fileName}${candidate.matchReason ? `\n${candidate.matchReason}` : ''}`} disabled={!!candidate.blocked} onClick={() => ui.pick(row.index, candidate.key)}>
        <span className={styles.thumb}><img src={candidate.thumb} alt="" loading="lazy" />{candidate.lookDefault && <em>默认</em>}{candidate.key === row.aiKey && <b className={styles.aiBadge}>AI</b>}{candidate.key === row.selected && <i aria-hidden="true">✓</i>}</span>
        <strong>{row.lookGroup ? candidate.lookLabel : candidate.title}</strong>
        <small>{row.lookGroup ? candidate.title : candidate.blocked || candidate.matchReason || candidate.source}</small>
      </button>)}
    </div> : <div className={styles.noCandidate}>没有找到对应图片。可点“选择其他图片…”指定任意画布图片或资产库图片，也可本条不引用。</div>}
    <div className={styles.rowActions}>
      <button type="button" className={styles.secondary} aria-label={`为 ${row.name} 选择图片`} disabled={!row.picker} title={row.picker ? '搜索全部画布图片，或从资产库选择' : '已有引用只能切换同一主体的形象；其他图片请先在正文中修正引用'} onClick={() => ui.openManual(row.index)}>选择其他图片…</button>
      <button type="button" className={styles.secondary} aria-label={`本条不引用图片 ${row.name}`} aria-pressed={!!row.skipped} onClick={() => ui.skip(row.index)}>本条不引用图片</button>
      {row.chosen?.sourceId && !ui.subjectDraft && <button type="button" className={styles.link} onClick={ui.editSubject}>标注主体/形象</button>}
      {row.chosen && <a className={styles.link} href={row.chosen.url} target="_blank" rel="noreferrer">查看原图</a>}
    </div>
    {ui.subjectDraft && <fieldset className={styles.subjectEdit}>
      <legend>标注「{row.chosen?.title}」，确认时一起保存到画布图片</legend>
      <label>主体<input list="reference-subject-options" aria-label="图片主体" value={ui.subjectDraft.name} maxLength={40} onChange={event => ui.changeSubjectDraft({ name: event.target.value })} /></label>
      <label>形象<input aria-label="图片形象" value={ui.subjectDraft.look} maxLength={40} placeholder="如：冬装" onChange={event => ui.changeSubjectDraft({ look: event.target.value })} /></label>
      <label className={styles.inlineCheck}><input type="checkbox" checked={ui.subjectDraft.isDefault} onChange={event => ui.changeSubjectDraft({ isDefault: event.target.checked })} />默认形象</label>
      <datalist id="reference-subject-options">{ui.subjectOptions.map(option => <option key={option} value={option} />)}</datalist>
      <span className={styles.subjectButtons}><button type="button" className={styles.secondary} onClick={ui.cancelSubjectDraft}>取消</button><button type="button" className={styles.primary} onClick={ui.applySubjectDraft}>应用</button></span>
    </fieldset>}
    <label className={styles.nameField}><span>对应名称</span><input aria-label={`对应名称 ${row.index + 1}`} value={row.name} maxLength={80} onChange={event => ui.update(row.index, { name: event.target.value })} /></label>
    {row.chosen && <p className={styles.writeAs}>写入正文：<code>{row.mappingName}=@{row.chosen.title}</code></p>}
    {row.facts.length > 0 && <ul className={styles.facts}>{row.facts.map(fact => <li key={fact}>{fact}</li>)}</ul>}
  </section>
}
