import Drawer from '../../../../components/Drawer'
import ui from '../../../../styles/ui.module.css'
import { levelOptions, placementOptions, type AnnouncementDraft } from '../logic/announcementForm'
import styles from '../styles/announcements.module.css'

interface Props {
  draft: AnnouncementDraft
  editing: boolean
  saving: boolean
  error: string
  onChange: <K extends keyof AnnouncementDraft>(key: K, value: AnnouncementDraft[K]) => void
  onTogglePlacement: (value: AnnouncementDraft['placements'][number], checked: boolean) => void
  onSave: () => void
  onClose: () => void
}

export default function AnnouncementEditor({ draft, editing, saving, error, onChange, onTogglePlacement, onSave, onClose }: Props) {
  return (
    <Drawer
      title={editing ? '编辑公告' : '新建公告'}
      titleId="announcement-editor-title"
      eyebrow="站内公告"
      description="保存后为草稿或保持原状态；发布、下线在列表中操作。"
      onDismiss={onClose}
      closeLabel="关闭公告编辑"
      busy={saving}
      size="xl"
      footer={<><button type="button" className={ui.btn} disabled={saving} onClick={onClose}>取消</button><button type="button" className={`${ui.btn} ${ui.primary}`} disabled={saving} onClick={onSave}>{saving ? '保存中…' : editing ? '保存修改' : '保存草稿'}</button></>}
    >
      <div className={styles.editor}>
        <fieldset className={ui.form} disabled={saving}>
          <label className={ui.field}>标题<input value={draft.title} maxLength={80} onChange={e => onChange('title', e.target.value)} placeholder="例如：11 月 20 日凌晨系统维护" /></label>
          <label className={ui.field}>正文<textarea value={draft.body} maxLength={2000} rows={6} onChange={e => onChange('body', e.target.value)} placeholder="说明影响范围、时间和用户需要做什么" /><small>{draft.body.length} / 2000 字，纯文本，换行会保留。</small></label>
          <fieldset className={styles.group}>
            <legend className={ui.legend}>级别</legend>
            <div className={styles.choices}>{levelOptions.map(option => <label key={option.value} className={ui.check}><input type="radio" name="announcement-level" checked={draft.level === option.value} onChange={() => onChange('level', option.value)} />{option.label}</label>)}</div>
          </fieldset>
          <fieldset className={styles.group}>
            <legend className={ui.legend}>投放位置</legend>
            <div className={styles.placements}>{placementOptions.map(option => <label key={option.value} className={styles.placement}><input type="checkbox" checked={draft.placements.includes(option.value)} onChange={e => onTogglePlacement(option.value, e.target.checked)} /><span><b>{option.label}</b><small>{option.hint}</small></span></label>)}</div>
          </fieldset>
          <fieldset className={styles.group}>
            <legend className={ui.legend}>投放对象</legend>
            <div className={styles.choices}>
              <label className={ui.check}><input type="radio" name="announcement-audience" checked={draft.audience === 'all'} onChange={() => onChange('audience', 'all')} />全部用户</label>
              <label className={ui.check}><input type="radio" name="announcement-audience" checked={draft.audience === 'users'} onChange={() => onChange('audience', 'users')} />指定用户</label>
            </div>
            {draft.audience === 'users' && <label className={ui.field}>用户 ID<textarea rows={2} value={draft.userIds} onChange={e => onChange('userIds', e.target.value)} placeholder="多个 ID 用逗号或空格分隔，最多 500 个" /></label>}
          </fieldset>
          <div className={ui.fieldGrid}>
            <label className={ui.field}>开始时间（留空为发布即生效）<input type="datetime-local" value={draft.startsAt} onChange={e => onChange('startsAt', e.target.value)} /></label>
            <label className={ui.field}>结束时间（留空为长期）<input type="datetime-local" value={draft.endsAt} onChange={e => onChange('endsAt', e.target.value)} /></label>
          </div>
          <label className={ui.check}><input type="checkbox" checked={draft.dismissible} onChange={e => onChange('dismissible', e.target.checked)} />允许用户关闭横幅</label>
          {error && <p className={ui.error} role="alert">{error}</p>}
        </fieldset>
        <aside className={styles.preview} aria-label="展示预览">
          <h3>展示预览</h3>
          <p className={ui.hint}>示意用户端的展示效果，最终样式以用户端实现为准。</p>
          {draft.placements.includes('banner') && <div className={styles.previewBanner} data-level={draft.level}><b>{draft.title || '公告标题'}</b>{draft.dismissible && <span aria-hidden="true">关闭</span>}</div>}
          {draft.placements.includes('popup') && <div className={styles.previewPopup} data-level={draft.level}><b>{draft.title || '公告标题'}</b><p>{draft.body || '公告正文会显示在这里。'}</p><span>我知道了</span></div>}
          {draft.placements.includes('inbox') && <div className={styles.previewInbox}><i data-level={draft.level} /><div><b>{draft.title || '公告标题'}</b><p>{draft.body || '公告正文会显示在这里。'}</p></div></div>}
          {!draft.placements.length && <p className={ui.muted}>选择投放位置后显示预览。</p>}
        </aside>
      </div>
    </Drawer>
  )
}
