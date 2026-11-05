import type { NodeView } from '../logic/types'
import type { CanvasActions } from '../logic/useNodeCard'
import { stopImageActionEvent, IMAGE_ACTIONS, IMAGE_PRESETS, IMAGE_EDIT_TOOLS } from '../logic/imageNodeActions'
import { useImageToolsMenu } from '../logic/useImageToolsMenu'
import ImageActionIcon from './ImageActionIcon'
import styles from '../styles/imageNodeActions.module.css'
interface Props { node: NodeView; actions: CanvasActions }
export default function ImageNodeActions({ node, actions }: Props) {
 const { setMenuEl, toggleMenu, onToggle, open } = useImageToolsMenu()
 return <div className={styles.toolbar} role="toolbar" aria-label="图片操作" onMouseDown={stopImageActionEvent} onDoubleClick={stopImageActionEvent} onKeyDown={stopImageActionEvent}>
  {IMAGE_ACTIONS.map(item=><button key={item.id} disabled={item.id!=='edit'&&!node.mediaItems[0]} onClick={()=>actions.onNodeImageAction(node.id,item.id)} title={!node.mediaItems[0]&&item.id!=='edit'?'请先上传或生成图片':`${item.label}：打开图片编辑任务`}><ImageActionIcon name={item.icon}/>{item.label}</button>)}
  <div className={styles.tools}><button aria-label="图片工具" aria-expanded={open} aria-haspopup="menu" onClick={toggleMenu}><ImageActionIcon name="tools"/>工具<span className={styles.chevron}>⌄</span></button><div ref={setMenuEl} popover="auto" onToggle={onToggle} className={styles.menu}><div className={styles.menuScroll}><span className={styles.groupLabel}>编辑</span>{IMAGE_EDIT_TOOLS.map(item=><button key={item.id} disabled title="此工具尚未开放"><ImageActionIcon name={item.id}/><span>{item.label}</span>{item.id==='grid'&&<span className={styles.submenuArrow}>›</span>}</button>)}<div className={styles.menuDivider}/><span className={styles.groupLabel}>预设</span>{IMAGE_PRESETS.map(item=><button key={item.id} disabled={!node.mediaItems[0]} onClick={()=>actions.onNodeImageAction(node.id,item.id)}><ImageActionIcon name={item.id}/><span>{item.label}</span></button>)}</div></div></div>
  <span className={styles.separator}/>
  <button className={styles.iconOnly} onClick={()=>actions.onNodeImageAction(node.id,'preview')} disabled={!node.mediaItems[0]} aria-label="全屏" title="全屏"><ImageActionIcon name="fullscreen"/></button>
  <button className={styles.iconOnly} onClick={()=>actions.onNodeImageAction(node.id,'download')} disabled={!node.mediaItems[0] || actions.downloadBusy?.(node.mediaItems[0]?.assetId)} aria-label="下载图片" title={actions.downloadBusy?.(node.mediaItems[0]?.assetId) ? '正在保存素材' : node.mediaItems[0] ? '另存为：选择文件名和保存位置' : '暂无可下载的图片'}><ImageActionIcon name="download"/></button>
 </div>
}
