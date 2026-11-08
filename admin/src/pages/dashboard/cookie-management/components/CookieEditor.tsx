import type { useCookiePool } from '../logic/useCookiePool'
import styles from '../styles/cookieManagement.module.css'

type Props = { ui: Omit<ReturnType<typeof useCookiePool>, 'setEditorEl'>; setEditorEl: (el: HTMLElement | null) => void }
export default function CookieEditor({ ui, setEditorEl }: Props) {
  return ui.editor && <section ref={setEditorEl} tabIndex={-1} className={styles.pairing} aria-label="Cookie 导入编辑">
    <h3>{ui.editor.mode === 'edit' ? `编辑 Cookie · ${ui.editor.name}` : ui.editor.mode === 'batch' ? '批量导入 Cookie' : '导入单个账号'}</h3>
    <p className={styles.hint}>支持 Cookie-Editor / Playwright JSON 和 Cookie 请求头文本。每账号最多 256 KiB，每批最多 20 个。内容只保存在服务器私有浏览器目录，关闭编辑后不在本机保存。</p>
    <fieldset disabled={ui.busy}>
      {ui.editor.mode === 'single' && <label>账号名称<input maxLength={40} autoComplete="off" value={ui.editor.name} onChange={e => ui.change('name', e.target.value)} /></label>}
      <label>选择 Cookie 文件<input type="file" accept=".json,.txt,application/json,text/plain" multiple={ui.editor.mode === 'batch'} onChange={e => ui.readFiles(e.target.files)} /></label>
      {ui.editor.files.length > 0 && <p className={styles.hint}>已选择 {ui.editor.files.length} 个账号：{ui.editor.files.map(f => f.name).join('、')}</p>}
      <label htmlFor="hosted-cookie-text">{ui.editor.mode === 'batch' ? '批量 JSON（每项包含 name 和 cookies）' : 'Cookie 内容'}</label><textarea id="hosted-cookie-text" rows={8} spellCheck={false} autoComplete="off" value={ui.editor.text} onChange={e => ui.change('text', e.target.value)} />
      {ui.editor.mode === 'edit' && <p className={styles.hint}>保存会替换此账号的登录状态、清空旧画布缓存；已用次数保留。有未结束任务时不能替换。</p>}
      <div className={styles.actions}><button onClick={ui.cancel}>取消</button><button className={styles.primary} onClick={ui.submit}>{ui.busy ? '正在保存…' : ui.editor.mode === 'edit' ? '保存 Cookie 并检查' : '导入并检查'}</button></div>
    </fieldset>
  </section>
}
