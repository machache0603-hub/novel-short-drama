import { useCanvasMenu, type CanvasMenuProps } from '../logic/useCanvasMenu'
import styles from '../styles/canvasMenu.module.css'

function CanvasIcon() { return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/><path d="M10 6h5a3 3 0 0 1 3 3v5M6 10v5a3 3 0 0 0 3 3h5"/></svg> }
function CheckIcon() { return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg> }
function PlusIcon() { return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg> }
function TrashIcon() { return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7M14 10v7"/></svg> }

export default function CanvasMenu(props: CanvasMenuProps) {
  const menu = useCanvasMenu(props)
  const { setRootEl, setTriggerEl, setDialogEl, focusSearch, focusName } = menu
  return <div ref={setRootEl} className={styles.root} data-align={props.align} onKeyDown={menu.onKeyDown} onPointerDown={menu.stop} onMouseDown={menu.stop} onBlur={menu.onBlur}>
    <button ref={setTriggerEl} type="button" className={styles.trigger} aria-label="切换工作流" aria-haspopup="dialog" aria-expanded={menu.opened} aria-controls={menu.opened ? menu.id : undefined} disabled={props.busy} onClick={() => void menu.toggle()} title={menu.title}><span className={styles.triggerMark}><CanvasIcon/></span><span>{menu.title}</span><svg className={styles.chevron} viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button>
    {menu.opened && <section id={menu.id} data-canvas-menu className={styles.menu} role="dialog" aria-label="画布菜单">
      <header><strong>我的画布<small>{props.items.length}</small></strong>{props.canManage && <button type="button" className={styles.primary} aria-label="＋ 新建画布" onClick={menu.create}><PlusIcon/>新建画布</button>}</header>
      <div className={styles.search}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg><input ref={focusSearch} type="search" aria-label="搜索画布" placeholder="搜索画布名称…" value={menu.query} onChange={e => menu.setQuery(e.target.value)}/></div>
      {menu.error && <p role="alert" className={styles.error}>{menu.error}</p>}
      <div className={styles.list} aria-label="画布列表">
        {menu.items.map(item => <div key={item.id} className={styles.row} data-current={item.id === props.currentId}>
          <button type="button" data-canvas-item className={styles.item} aria-current={item.id === props.currentId ? 'page' : undefined} onClick={() => menu.choose(item.id)} title={item.name}><span className={styles.itemMark}><CanvasIcon/></span><span className={styles.itemText}><span className={styles.itemName}>{item.name || '未命名画布'}</span><span className={styles.meta}>{item.nodeCount} 个任务</span></span>{item.id === props.currentId && <span className={styles.current}><CheckIcon/>当前</span>}</button>
          {props.canManage && <button type="button" className={styles.remove} aria-label={`删除画布「${item.name}」`} title="移入回收站" onClick={() => menu.askTrash(item)}><TrashIcon/></button>}
        </div>)}
        {!menu.items.length && <p className={styles.empty}>{menu.query ? '没有匹配的画布' : '还没有画布，开始新的创作吧'}</p>}
      </div>
      {props.canManage && <footer><button type="button" onClick={menu.recycle}><TrashIcon/>回收站</button><span>删除后可恢复</span></footer>}
    </section>}
    {menu.dialog && <dialog ref={setDialogEl} className={styles.dialog} aria-labelledby={`${menu.id}-title`} onCancel={menu.onCancel} onClick={menu.stop}>
      <header><h2 id={`${menu.id}-title`}>{menu.dialog.kind === 'create' ? '新建画布' : menu.dialog.kind === 'trash' ? '删除画布' : '画布回收站'}</h2><button type="button" aria-label="关闭画布对话框" disabled={!!menu.restoring} onClick={menu.closeDialog}>✕</button></header>
      {menu.dialog.kind === 'recycle' ? <>
        <p>恢复后，任务、提示词、连线和生成历史仍在原画布中。恢复不会提交生成。</p>
        <input className={styles.nameInput} type="search" aria-label="搜索回收站" placeholder="搜索已删除的画布…" value={menu.trashQuery} onChange={e => menu.setTrashQuery(e.target.value)}/>
        <div className={styles.trashList} aria-busy={menu.loading}>
          {menu.loading ? <p className={styles.empty}>正在读取回收站…</p> : menu.trash.map(item => <div className={styles.trashRow} key={item.id}><div><strong title={item.name}>{item.name || '未命名画布'}</strong><small>{item.nodeCount} 个任务 · 删除于 {new Date(item.trashedAt).toLocaleString('zh-CN', { hour12: false })}</small></div><button type="button" disabled={!!menu.restoring} onClick={() => void menu.restore(item)} aria-label={`恢复画布「${item.name}」`}>{menu.restoring === item.id ? '恢复中…' : '恢复'}</button></div>)}
          {!menu.loading && !menu.error && !menu.trash.length && <p className={styles.empty}>{menu.trashQuery ? '没有匹配的画布' : '回收站为空'}</p>}
        </div>
        {menu.error && <p className={styles.error} role="alert">{menu.error}<button type="button" disabled={!!menu.restoring} onClick={() => void menu.loadTrash()}>重新加载</button></p>}
      </> : <form onSubmit={menu.confirm}>
        {menu.dialog.kind === 'create' ? <label className={styles.nameLabel}>画布名称<input ref={focusName} className={styles.nameInput} value={menu.name} maxLength={80} onChange={e => menu.setName(e.target.value)} placeholder="未命名画布"/></label> : <><p>将画布 <strong>「{menu.dialog.item.name}」</strong> 移入回收站？</p><p>可随时恢复。资产库素材、已生成的图片和视频、使用记录均会保留。</p>{menu.dialog.item.id === props.currentId && <p>会先保存当前修改，再切换到其他画布。</p>}</>}
        {menu.error && <p className={styles.error} role="alert">{menu.error}</p>}
        <footer><button type="button" onClick={menu.closeDialog}>取消</button><button className={menu.dialog.kind === 'trash' ? styles.danger : styles.primary} type="submit" disabled={props.busy}>{menu.dialog.kind === 'trash' ? '移入回收站' : '创建画布'}</button></footer>
      </form>}
    </dialog>}
  </div>
}
